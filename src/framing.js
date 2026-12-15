// Wire format. Every message is: 9-byte header | payload.
// header = type (u8) | file index (u32 BE) | chunk index or sequence (u32 BE)
// The header is the AES-GCM additional data, so a chunk cannot be moved to another
// file or position without the tag failing.
export const T_HELLO = 0; // plaintext JSON, only before keys exist
export const T_DATA = 2; // encrypted file chunk
export const T_CTRL = 3; // encrypted JSON control message
export const HEADER_BYTES = 9;
export const TAG_BYTES = 16;
export const OVERHEAD = HEADER_BYTES + TAG_BYTES;
export const CTRL_FILE = 0xffffffff;
export const MAX_CHUNK = 256 * 1024;

export function encodeHeader(type, file, chunk) {
  const h = new Uint8Array(HEADER_BYTES);
  const v = new DataView(h.buffer);
  v.setUint8(0, type);
  v.setUint32(1, file >>> 0);
  v.setUint32(5, chunk >>> 0);
  return h;
}

export function decodeHeader(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.byteLength < HEADER_BYTES) throw new Error('short frame');
  const v = new DataView(u8.buffer, u8.byteOffset, HEADER_BYTES);
  return {
    type: v.getUint8(0),
    file: v.getUint32(1),
    chunk: v.getUint32(5),
    header: u8.subarray(0, HEADER_BYTES),
    body: u8.subarray(HEADER_BYTES),
  };
}

// Nonce = 4-byte file index | 8-byte counter. Counter 0 is reserved for metadata,
// chunk i uses i + 1, control messages use file 0xffffffff and their sequence number.
export function nonceFor(file, counter) {
  const n = new Uint8Array(12);
  const v = new DataView(n.buffer);
  v.setUint32(0, file >>> 0);
  v.setUint32(4, Math.floor(counter / 0x100000000));
  v.setUint32(8, counter >>> 0);
  return n;
}

// Largest plaintext chunk that fits one SCTP message once header and tag are added.
export function chunkSizeFor(maxMessageSize) {
  let m = Number(maxMessageSize);
  if (!Number.isFinite(m) || m <= 0) m = MAX_CHUNK + OVERHEAD; // unknown or unlimited
  const size = Math.min(MAX_CHUNK, m - OVERHEAD);
  if (size < 1024) throw new Error('maxMessageSize too small');
  return size;
}

export function chunkCount(size, chunkSize) {
  return Math.ceil(size / chunkSize);
}

export function chunkLength(size, chunkSize, index) {
  const n = chunkCount(size, chunkSize);
  if (index < 0 || index >= n) return -1;
  return index === n - 1 ? size - index * chunkSize : chunkSize;
}
