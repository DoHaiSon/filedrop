// Where received files go.
// 1. By default: chunks are kept in memory and saved as a normal download when complete,
//    so they land in the Downloads folder. Works in every browser; huge files need RAM.
// 2. Optional, Chrome and Edge on computers: the user picks a folder with the button on the
//    receive page and files stream straight to disk. (Chrome refuses Desktop, Downloads and
//    other system folders themselves, so this is never forced on anyone.)
let dirHandle = null;

// Only on computers: phones and tablets always save to their Downloads.
export function canUseFolder() {
  const nav = globalThis.navigator || {};
  const mobile = nav.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '');
  return !mobile && typeof globalThis.showDirectoryPicker === 'function';
}

export function folderName() {
  return dirHandle?.name || '';
}

export function isSafari() {
  const ua = globalThis.navigator?.userAgent || '';
  return /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua);
}

// Runs from the folder button's click. Returns true when a folder is ready.
export async function ensureFolder() {
  if (dirHandle) return true;
  if (!canUseFolder()) return false;
  try {
    dirHandle = await globalThis.showDirectoryPicker({ id: 'file-drop', mode: 'readwrite' });
    return true;
  } catch {
    return false; // cancelled or blocked (for example inside an iframe)
  }
}

async function uniqueName(dir, name) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let k = 0; k < 1000; k++) {
    const candidate = k === 0 ? name : `${stem} (${k})${ext}`;
    try {
      await dir.getFileHandle(candidate);
    } catch {
      return candidate; // does not exist yet
    }
  }
  return `${stem} (${Date.now()})${ext}`;
}

async function folderSink(meta) {
  const name = await uniqueName(dirHandle, meta.name);
  const fh = await dirHandle.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  return {
    write: (u8) => w.write(u8),
    close: async () => { await w.close(); return { kind: 'folder', name, folder: dirHandle.name }; },
    abort: () => { w.abort().catch(() => {}).finally(() => dirHandle.removeEntry(name).catch(() => {})); },
  };
}

function memorySink(meta) {
  let parts = [];
  return {
    write: async (u8) => { parts.push(u8); },
    close: async () => {
      const blob = new Blob(parts, { type: meta.type || 'application/octet-stream' });
      parts = null;
      return { kind: 'memory', name: meta.name, url: URL.createObjectURL(blob), size: blob.size };
    },
    abort: () => { parts = null; },
  };
}

export function openSink(meta) {
  return dirHandle ? folderSink(meta) : memorySink(meta);
}

export function triggerDownload(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
