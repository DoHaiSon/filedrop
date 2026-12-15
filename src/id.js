// Session ids and the receiver link.
// The link carries the session id and a hash of the receiver's public key in the
// URL fragment (never sent to any server): #r=<sessionId>.<keyHash>
import { randomBytes, toB64url, fromB64url, toHex } from './bytes.js';

export const SESSION_BYTES = 16;
export const KEYHASH_BYTES = 16;

export function newSessionId() {
  return toB64url(randomBytes(SESSION_BYTES));
}

// PeerJS ids must start with a letter or digit, base64url may start with - or _,
// so the relay id is a fixed prefix plus hex.
export function receiverRelayId(sessionId) {
  return 'qfd' + toHex(fromB64url(sessionId));
}

export function senderRelayId() {
  return 'qfs' + toHex(randomBytes(12));
}

export function buildReceiverLink(baseUrl, sessionId, keyHash) {
  const u = new URL(baseUrl);
  u.hash = 'r=' + sessionId + '.' + toB64url(keyHash);
  return u.toString();
}

// Accepts a full link, or just the fragment. Returns null when it is not a receiver link.
export function parseReceiverLink(text) {
  if (!text) return null;
  const s = String(text).trim();
  const i = s.indexOf('#');
  const frag = i >= 0 ? s.slice(i + 1) : s;
  const m = /(?:^|&)r=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)(?:&|$)/.exec(frag);
  if (!m) return null;
  try {
    const sid = fromB64url(m[1]);
    const kh = fromB64url(m[2]);
    if (sid.length !== SESSION_BYTES || kh.length !== KEYHASH_BYTES) return null;
    return { sessionId: m[1], keyHash: kh };
  } catch {
    return null;
  }
}
