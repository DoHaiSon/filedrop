// End-to-end encryption with WebCrypto.
// Each side has an ephemeral ECDH P-256 key. Both derive two AES-GCM-256 keys with
// HKDF (one per direction, so nonces never collide across directions) and a 6-digit
// code that both screens show. The receiver link carries a hash of the receiver's
// public key, so the sender detects a relay that swaps the receiver's key.
import { concat, enc, equalBytes } from './bytes.js';
import { encodeHeader, nonceFor, HEADER_BYTES } from './framing.js';
import { KEYHASH_BYTES } from './id.js';

const subtle = globalThis.crypto.subtle;
const PUB_BYTES = 65;

export async function sha256(data) {
  return new Uint8Array(await subtle.digest('SHA-256', data));
}

export async function createIdentity() {
  const keyPair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', keyPair.publicKey));
  return { keyPair, pub };
}

export async function keyHash(pub) {
  return (await sha256(pub)).subarray(0, KEYHASH_BYTES);
}

export async function checkKeyHash(pub, expected) {
  return equalBytes(await keyHash(pub), expected);
}

// role: 'receiver' or 'sender' (the local side).
export async function deriveSession(identity, peerPub, role, extractable = false) {
  if (!(peerPub instanceof Uint8Array) || peerPub.length !== PUB_BYTES || peerPub[0] !== 4) {
    throw new Error('bad public key');
  }
  const peerKey = await subtle.importKey('raw', peerPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: peerKey }, identity.keyPair.privateKey, 256);
  const rpub = role === 'receiver' ? identity.pub : peerPub;
  const spub = role === 'receiver' ? peerPub : identity.pub;
  const salt = await sha256(concat(rpub, spub));
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const mk = (label) =>
    subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('file-drop ' + label + ' v1') },
      ikm,
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['encrypt', 'decrypt'],
    );
  const s2r = await mk('s2r');
  const r2s = await mk('r2s');
  const codeHash = await sha256(concat(enc.encode('file-drop code v1'), rpub, spub));
  const num = new DataView(codeHash.buffer).getUint32(0) % 1000000;
  return {
    sendKey: role === 'sender' ? s2r : r2s,
    recvKey: role === 'sender' ? r2s : s2r,
    code: String(num).padStart(6, '0'),
  };
}

export async function sealFrame(key, type, file, chunk, counter, plaintext) {
  const header = encodeHeader(type, file, chunk);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv: nonceFor(file, counter), additionalData: header },
    key,
    plaintext,
  );
  return concat(header, new Uint8Array(ct));
}

// frame = decoded header (see framing.decodeHeader). Throws on a bad tag.
export async function openFrame(key, frame, counter) {
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: nonceFor(frame.file, counter), additionalData: frame.header.slice(0, HEADER_BYTES) },
    key,
    frame.body,
  );
  return new Uint8Array(pt);
}
