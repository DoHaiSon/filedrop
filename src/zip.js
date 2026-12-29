// Zero-dependency streaming ZIP builder (STORE method 0, UTF-8, data descriptors).
// Writes directly into openSink() so archives stream to OPFS on supporting browsers
// instead of holding an entire archive in memory.
import { openSink } from './storage.js';

const CHUNK = 256 * 1024;
const encoder = new TextEncoder();

// Standard IEEE 802.3 CRC-32 lookup table.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

export function crc32Update(crc, u8) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Normalizes archive entry paths: forward slashes only, no leading slash, no ".." segments.
export function sanitizeZipPath(raw) {
  const parts = String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..');
  return parts.join('/') || 'file';
}

// Ensures every entry inside the archive has a unique path.
export function dedupePaths(entries) {
  const used = new Set();
  return entries.map((entry) => {
    const clean = sanitizeZipPath(entry.path);
    if (!used.has(clean)) {
      used.add(clean);
      return { ...entry, path: clean };
    }
    const slash = clean.lastIndexOf('/');
    const dir = slash >= 0 ? clean.slice(0, slash + 1) : '';
    const base = slash >= 0 ? clean.slice(slash + 1) : clean;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    let n = 2;
    let candidate = `${dir}${stem} (${n})${ext}`;
    while (used.has(candidate)) {
      n++;
      candidate = `${dir}${stem} (${n})${ext}`;
    }
    used.add(candidate);
    return { ...entry, path: candidate };
  });
}

function dosDateTime(date = new Date()) {
  const y = Math.max(1980, date.getFullYear());
  const d = ((y - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const t = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { date: d & 0xffff, time: t & 0xffff };
}

function makeZipFile(blob, name, dispose) {
  let file;
  if (typeof File === 'function') {
    file = new File([blob], name, { type: 'application/zip', lastModified: Date.now() });
  } else {
    file = blob;
    try {
      Object.defineProperty(file, 'name', { value: name, configurable: true });
      Object.defineProperty(file, 'lastModified', { value: Date.now(), configurable: true });
    } catch { /* ignore */ }
  }
  if (typeof dispose === 'function') {
    try {
      Object.defineProperty(file, 'dispose', { value: dispose, configurable: true });
    } catch { /* ignore */ }
  }
  return file;
}

function u16(view, off, val) { view.setUint16(off, val & 0xffff, true); }
function u32(view, off, val) { view.setUint32(off, val >>> 0, true); }

function readChunkBytes(blob, start, end) {
  const slice = blob.slice(start, end);
  if (typeof slice.arrayBuffer === 'function') {
    return slice.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsArrayBuffer(slice);
  });
}

export async function createZip(entries, { name = 'files.zip', sink = openSink } = {}) {
  const cleanName = String(name || 'files.zip').replace(/[\\/]/g, '_');
  const unique = dedupePaths(entries);
  const w = await sink({ name: cleanName, type: 'application/zip' });
  const central = [];
  let offset = 0;
  const now = dosDateTime();

  try {
    for (const item of unique) {
      const nameBytes = encoder.encode(item.path);
      const blob = item.blob;
      const size = blob.size >>> 0;
      const localOffset = offset >>> 0;

      // Local file header (30 bytes + filename).
      // Flags 0x0808: bit 3 = data descriptor follows, bit 11 = UTF-8 filename.
      const lfh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lfh.buffer);
      u32(lv, 0, 0x04034b50);
      u16(lv, 4, 20);
      u16(lv, 6, 0x0808);
      u16(lv, 8, 0);
      u16(lv, 10, now.time);
      u16(lv, 12, now.date);
      u32(lv, 14, 0);
      u32(lv, 18, 0);
      u32(lv, 22, 0);
      u16(lv, 26, nameBytes.length);
      u16(lv, 28, 0);
      lfh.set(nameBytes, 30);
      await w.write(lfh);
      offset += lfh.length;

      // Stream file contents in 256 KB chunks and compute CRC-32 on the fly.
      let crc = 0;
      for (let pos = 0; pos < blob.size; pos += CHUNK) {
        const u8 = await readChunkBytes(blob, pos, Math.min(pos + CHUNK, blob.size));
        crc = crc32Update(crc, u8);
        await w.write(u8);
        offset += u8.length;
      }

      // Data descriptor (16 bytes).
      const dd = new Uint8Array(16);
      const dv = new DataView(dd.buffer);
      u32(dv, 0, 0x08074b50);
      u32(dv, 4, crc);
      u32(dv, 8, size);
      u32(dv, 12, size);
      await w.write(dd);
      offset += dd.length;

      central.push({ nameBytes, crc, size, localOffset });
    }

    const cdStart = offset >>> 0;
    let cdSize = 0;
    for (const c of central) {
      // Central directory file header (46 bytes + filename).
      const cfh = new Uint8Array(46 + c.nameBytes.length);
      const cv = new DataView(cfh.buffer);
      u32(cv, 0, 0x02014b50);
      u16(cv, 4, 20);
      u16(cv, 6, 20);
      u16(cv, 8, 0x0808);
      u16(cv, 10, 0);
      u16(cv, 12, now.time);
      u16(cv, 14, now.date);
      u32(cv, 16, c.crc);
      u32(cv, 20, c.size);
      u32(cv, 24, c.size);
      u16(cv, 28, c.nameBytes.length);
      u16(cv, 30, 0);
      u16(cv, 32, 0);
      u16(cv, 34, 0);
      u16(cv, 36, 0);
      u32(cv, 38, 0);
      u32(cv, 42, c.localOffset);
      cfh.set(c.nameBytes, 46);
      await w.write(cfh);
      cdSize += cfh.length;
    }

    // End of central directory record (22 bytes).
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    u32(ev, 0, 0x06054b50);
    u16(ev, 4, 0);
    u16(ev, 6, 0);
    u16(ev, 8, central.length);
    u16(ev, 10, central.length);
    u32(ev, 12, cdSize);
    u32(ev, 16, cdStart);
    u16(ev, 20, 0);
    await w.write(eocd);

    const result = await w.close();
    return { result, file: makeZipFile(result.blob, cleanName, result.dispose) };
  } catch (e) {
    w.abort?.();
    throw e;
  }
}

function readFileEntry(entry) {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readDirBatch(reader) {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function walkEntry(entry, prefix, out) {
  if (entry.isFile) {
    const file = await readFileEntry(entry);
    out.push({ path: prefix ? `${prefix}/${entry.name}` : entry.name, blob: file });
    return;
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    let batch;
    do {
      batch = await readDirBatch(reader);
      for (const child of batch) await walkEntry(child, nextPrefix, out);
    } while (batch.length > 0);
  }
}

// Separates dropped folders (recursively expanded) from regular dropped files.
export async function readDroppedEntries(dataTransfer) {
  const items = dataTransfer?.items;
  if (!items || !items.length || typeof items[0]?.webkitGetAsEntry !== 'function') {
    return { files: [...(dataTransfer?.files || [])], folders: [] };
  }
  const files = [];
  const folders = [];
  const entries = [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry();
    if (entry) entries.push(entry);
  }
  for (const entry of entries) {
    if (entry.isDirectory) {
      const list = [];
      await walkEntry(entry, '', list);
      if (list.length) folders.push({ name: entry.name || 'folder', entries: list });
    } else if (entry.isFile) {
      files.push(await readFileEntry(entry));
    }
  }
  return { files, folders };
}
