// Transfer protocol, independent of the browser and of PeerJS.
// A channel is { send(Uint8Array), bufferedAmount, maxMessageSize, onMessage(cb),
// onClose(cb), drained(): Promise, close() }.
import { sha256 as Sha256 } from '@noble/hashes/sha2.js';
import { enc, dec, toB64url, fromB64url, toHex } from './bytes.js';
import { deriveSession, sealFrame, openFrame, checkKeyHash } from './crypto.js';
import {
  T_HELLO, T_DATA, T_CTRL, CTRL_FILE, MAX_CHUNK,
  encodeHeader, decodeHeader, chunkSizeFor, chunkCount, chunkLength,
} from './framing.js';

const MAX_LANES_DEFAULT = 3;
export const DEFAULTS = {
  windowBytes: 16 * 1024 * 1024, // unacknowledged bytes in flight
  lanes: MAX_LANES_DEFAULT, // extra connections a sender may open over a relay
  resendMs: 5000, // probe with the oldest unacknowledged chunk when acks stall this long
  helloTimeoutMs: 20000,
  doneTimeoutMs: 120000,
  bufferHigh: 4 * 1024 * 1024, // pause when the data channel buffer is this full
  pingMs: 10000, // a small control message this often, so each side knows the other is there
  idleMs: 45000, // the other device counts as gone after this long without a word
};

export const MAX_FILES_PER_BATCH = 10000;
const READ_BLOCK = 4 * 1024 * 1024;
const RELAY_CHUNK = 64 * 1024;
export const BIG_FILE = 2 * 1024 * 1024 * 1024;

class Emitter {
  constructor() { this._h = {}; }
  on(ev, fn) { (this._h[ev] ||= []).push(fn); return this; }
  emit(ev, data) { for (const fn of this._h[ev] || []) { try { fn(data); } catch (e) { console.error(e); } } }
}

// Errors carry a code (translated by the UI) and an English message.
export function codedError(code, message, params) {
  const e = new Error(message);
  e.code = code;
  if (params) e.params = params;
  return e;
}

import { countBytes, beginTransfer } from './speed.js';

const now = () => Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function cleanName(name) {
  let s = String(name ?? '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').trim();
  s = s.replace(/^\.+/, '_');
  if (!s) s = 'file';
  if (s.length > 200) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot <= 16 ? s.slice(dot) : '';
    s = s.slice(0, 200 - ext.length) + ext;
  }
  return s;
}

// Extra lanes: over a slow relay that loses packets, one WebRTC connection waits for every
// lost packet and slows itself down each time. The sender then opens a few more connections
// to the same receiver and spreads the file chunks over all of them. A lane only ever
// carries chunks sealed with the session's keys, so a lane cannot inject anything.
export const MAX_LANES = 5; // extra connections besides the main one (a receiver accepts up to this many)
// Safari on iPhone and iPad (and Safari on a Mac) moves much less data per connection over a
// long, lossy relay path than Chrome does, so a transfer with an Apple device on either end
// opens more lanes.
const APPLE = /iPhone|iPad|iPod/;
const isAppleWebKit = (ua) => APPLE.test(ua) || (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua));
export function lanesFor(base, ownUa, peerName) {
  return isAppleWebKit(ownUa || '') || /iPhone|iPad|Safari/.test(peerName || '') ? Math.max(base, MAX_LANES) : base;
}
const laneOwners = new Map(); // token -> receiving session

export async function attachLane(token, ch) {
  const t0 = now();
  let s = laneOwners.get(token);
  while (!s && now() - t0 < 8000) { await sleep(200); s = laneOwners.get(token); }
  if (!s || s.closed || s.lanes.length >= MAX_LANES) { try { ch.close(); } catch { /* ignore */ } return false; }
  s.addLane(ch);
  return true;
}

const randomToken = () => toB64url(crypto.getRandomValues(new Uint8Array(16)));

// Shared base: handshake, control messages, ordered processing of incoming frames.
class Session extends Emitter {
  constructor(channel, role, identity, name, opts) {
    super();
    this.ch = channel;
    this.role = role;
    this.identity = identity;
    this.name = String(name || '').slice(0, 64);
    this.opts = { ...DEFAULTS, ...opts };
    this.keys = null;
    // Frames can arrive while this side is still working out the keys (the other side
    // finished first and sent at once). They wait here instead of being dropped.
    this._keysReady = new Promise((r) => { this._setKeysReady = r; });
    this.peerName = '';
    this.closed = false;
    this.sendSeq = 0;
    this.recvSeq = 0;
    this._queue = Promise.resolve();
    this._helloWaiter = null;
    this.lanes = [];
    // The header's speed meter counts this device's own traffic (not a simulated peer's).
    this._meter = this.opts.meter !== false;
    if (this._meter) {
      const send = channel.send.bind(channel);
      this.ch = Object.create(channel, { send: { value: (u8) => { countBytes('up', u8.byteLength); return send(u8); } } });
    }
    this.lastHeard = now();
    channel.onMessage((data) => {
      this.lastHeard = now();
      const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (this._meter) countBytes('down', u8.byteLength);
      this._queue = this._queue.then(() => this._incoming(u8)).catch((e) => this.fail(e));
    });
    channel.onClose(() => this._closed('peer'));
  }

  get code() { return this.keys?.code; }

  async _handshake() {
    const hello = { v: 1, role: this.role, pub: toB64url(this.identity.pub), name: this.name };
    if (this.opts.deviceTag) hello.dev = String(this.opts.deviceTag).slice(0, 64);
    const peerHello = new Promise((resolve, reject) => {
      this._helloWaiter = resolve;
      setTimeout(() => reject(codedError('timeout', 'No response from the other device')), this.opts.helloTimeoutMs);
    });
    this._helloFrame = new Uint8Array([...encodeHeader(T_HELLO, 0, 0), ...enc.encode(JSON.stringify(hello))]);
    // The other side may attach its listener a moment after the channel opens, so
    // repeat our hello until theirs arrives (duplicates are ignored).
    const sendHello = () => { try { this.ch.send(this._helloFrame); } catch { /* closing */ } };
    sendHello();
    const timer = setInterval(sendHello, 700);
    let ph;
    try { ph = await peerHello; } finally { clearInterval(timer); }
    if (ph.v !== 1 || ph.role === this.role || typeof ph.pub !== 'string') throw codedError('handshake', 'Invalid handshake');
    const peerPub = fromB64url(ph.pub);
    const peerDevice = typeof ph.dev === 'string' ? ph.dev.slice(0, 64) : '';
    return { peerPub, peerName: String(ph.name || '').slice(0, 64), peerDevice };
  }

  async _incoming(u8) {
    if (this.closed) return;
    const f = decodeHeader(u8);
    if (f.type === T_HELLO) {
      if (!this._helloWaiter) {
        // Peer is still repeating its hello: it has not seen ours yet.
        if (this._helloFrame && (this._helloEchoes = (this._helloEchoes || 0) + 1) <= 20) this.ch.send(this._helloFrame);
        return;
      }
      const w = this._helloWaiter;
      this._helloWaiter = null;
      let msg;
      try { msg = JSON.parse(dec.decode(f.body)); } catch { throw codedError('handshake', 'Invalid handshake'); }
      w(msg);
      return;
    }
    if (!this.keys) {
      await Promise.race([this._keysReady, new Promise((r) => setTimeout(r, this.opts.helloTimeoutMs || 20000))]);
      if (!this.keys || this.closed) return;
    }
    if (f.type === T_CTRL) {
      if (f.file !== CTRL_FILE || f.chunk <= this.recvSeq) return; // replay or garbage
      const pt = await openFrame(this.keys.recvKey, f, f.chunk);
      this.recvSeq = f.chunk;
      const m = JSON.parse(dec.decode(pt));
      if (m.t === 'ping') return;
      if (m.t === 'bye') { this.close(); return; }
      await this.onCtrl(m);
    } else if (f.type === T_DATA) {
      await this.onData(f);
    }
  }

  // Control frames are sealed and sent one at a time, so they leave in sequence order.
  // The other side drops a control frame whose number is not higher than the last one,
  // so two messages sealed side by side (an ack and a done) must never swap places.
  sendCtrl(obj) {
    const run = async () => {
      if (this.closed) return;
      const seq = ++this.sendSeq;
      const frame = await sealFrame(this.keys.sendKey, T_CTRL, CTRL_FILE, seq, seq, enc.encode(JSON.stringify(obj)));
      if (!this.closed) this.ch.send(frame);
    };
    const p = (this._ctrlChain || Promise.resolve()).then(run);
    this._ctrlChain = p.catch(() => {});
    return p;
  }

  async waitBuffer() {
    while (!this.closed && this.ch.bufferedAmount > this.opts.bufferHigh) await this.ch.drained();
  }

  // A lane carries file chunks only. Anything else on it is ignored.
  addLane(ch) {
    if (this.closed) { try { ch.close(); } catch { /* ignore */ } return; }
    let lane = ch;
    if (this._meter) {
      const send = ch.send.bind(ch);
      lane = Object.create(ch, { send: { value: (u8) => { countBytes('up', u8.byteLength); return send(u8); } } });
    }
    ch.onMessage((data) => {
      this.lastHeard = now();
      const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (this._meter) countBytes('down', u8.byteLength);
      let f;
      try { f = decodeHeader(u8); } catch { return; }
      if (f.type !== T_DATA || !this.keys) return;
      this._queue = this._queue.then(() => (this.closed ? null : this.onData(f))).catch((e) => this.fail(e));
    });
    ch.onClose(() => this._dropLane(lane));
    this.lanes.push(lane);
    this.emit('lanes', { count: this.lanes.length });
  }

  // A lane that closed or failed: stop using it and send again what it still held.
  _dropLane(lane) {
    if (!this.lanes.includes(lane)) return;
    this.lanes = this.lanes.filter((x) => x !== lane);
    try { lane.close(); } catch { /* ignore */ }
    const st = this.active;
    if (st?.via) for (const [c, via] of st.via) if (via === lane && c >= st.acked) st.nack.add(c);
    this._signal?.();
  }

  // Bytes waiting to leave on every connection together.
  get buffered() { return this.lanes.reduce((n, l) => n + (l.bufferedAmount || 0), this.ch.bufferedAmount); }

  // The connection with the least waiting, once it has room.
  async _pick() {
    for (;;) {
      if (this.closed) return this.ch;
      let best = this.ch;
      for (const l of this.lanes) if (l.bufferedAmount < best.bufferedAmount) best = l;
      if (best.bufferedAmount <= this.opts.bufferHigh) return best;
      await best.drained();
    }
  }

  fail(err) {
    if (this.closed) return;
    this.emit('error', err);
    this.close();
  }

  // Once both sides have keys: ping the other side now and then, and treat it as gone
  // when nothing at all has come from it for a while (a phone that locked its screen or
  // lost its network closes nothing, so its data channel can look open for minutes).
  _startHeartbeat() {
    if (this._beat || !this.opts.pingMs) return;
    this.lastHeard = now();
    this._beat = setInterval(() => {
      if (this.closed) return;
      if (now() - this.lastHeard > this.opts.idleMs) { this.close(); return; }
      this.sendCtrl({ t: 'ping' }).catch(() => {});
    }, this.opts.pingMs);
    this._beat.unref?.();
  }

  // Tells the other side we are leaving, so its screen updates at once, then closes.
  // Used when the tab closes: the goodbye is sent if the browser lets it go in time.
  leave() {
    if (this.closed) return;
    if (this.keys) this.sendCtrl({ t: 'bye' }).catch(() => {}).finally(() => this.close());
    else this.close();
    setTimeout(() => this.close(), 300);
  }

  close() {
    if (this.closed) return;
    try { this.ch.close(); } catch { /* ignore */ }
    for (const l of this.lanes) { try { l.close(); } catch { /* ignore */ } }
    this._closed('local');
  }

  _closed(by) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this._beat);
    if (this.laneToken) laneOwners.delete(this.laneToken);
    for (const l of this.lanes) { try { l.close(); } catch { /* ignore */ } }
    this.onClosed?.();
    this.emit('closed', { by });
  }
}

// ---------------------------------------------------------------- sender
export class SenderSession extends Session {
  constructor(channel, { identity, expectedKeyHash, name, opts }) {
    super(channel, 'sender', identity, name, opts);
    this.expectedKeyHash = expectedKeyHash;
    this.nextFile = 0;
    this.nextBatch = 1;
    this.active = null;
    this.batchWaiters = new Map();
    this._wake = null;
    this.resends = 0;
    this.stats = { chunks: 0, readMs: 0, sealMs: 0, waitMs: 0 };
  }

  async start() {
    const { peerPub, peerName } = await this._handshake();
    if (!(await checkKeyHash(peerPub, this.expectedKeyHash))) {
      throw codedError('keyMismatch', "The receiver's key does not match the QR code");
    }
    this.keys = await deriveSession(this.identity, peerPub, 'sender', this.opts.extractableKeys);
    this._setKeysReady();
    this._startHeartbeat();
    this.peerName = peerName;
    this.emit('ready', { code: this.keys.code, peerName });
    return this.keys.code;
  }

  _signal() { const w = this._wake; this._wake = null; w?.(); }
  _waitSignal(ms) {
    return new Promise((r) => { this._wake = r; setTimeout(r, ms); });
  }

  async onCtrl(m) {
    if (m.t === 'accept' || m.t === 'reject') {
      this.batchWaiters.get(m.batch)?.(m.t === 'accept');
    } else if (m.t === 'ack' && this.active && m.i === this.active.i) {
      const upto = Math.min(m.upto | 0, this.active.n);
      if (upto > this.active.acked) { this.active.acked = upto; this.active.onAck?.(); }
      this._signal();
    } else if (m.t === 'nack' && this.active && m.i === this.active.i && Array.isArray(m.chunks)) {
      for (const c of m.chunks.slice(0, 256)) if (Number.isInteger(c)) this.active.nack.add(c);
      this._signal();
    } else if (m.t === 'done' && this.active && m.i === this.active.i) {
      this.active.done?.(m);
    }
  }

  onData() { /* the receiver never sends file data */ }

  // Over a relay: ask for extra connections once per session (see MAX_LANES).
  _openLanes() {
    if (this._lanesAsked || !this.ch.openLane || !this.opts.lanes) return;
    this._lanesAsked = true;
    const token = randomToken();
    this.sendCtrl({ t: 'lanes', token }).then(() => {
      const n = lanesFor(this.opts.lanes, globalThis.navigator?.userAgent, this.peerName);
      for (let k = 0; k < Math.min(MAX_LANES, n); k++) {
        this.ch.openLane(token).then((ch) => this.addLane(ch)).catch(() => {});
      }
    }).catch(() => {});
  }

  onClosed() { this._signal(); for (const w of this.batchWaiters.values()) w(false); this.active?.done?.({ ok: false, reason: 'closed' }); }

  // files: array of File/Blob with name. Resolves { accepted, files: [...] } or throws.
  async sendBatch(files) {
    if (!this.keys) throw new Error('not ready');
    if (this.sending) throw codedError('busy', 'Already sending');
    this.sending = true;
    let endMeter = null;
    try {
      let cs = chunkSizeFor(this.ch.maxMessageSize);
      // Over a relay the round trip is long and the link slow, so a 256 KB chunk takes
      // seconds to arrive whole and progress moves in jumps. Smaller chunks there make the
      // first bytes show sooner and the progress smooth, at no cost in speed.
      const route = this.ch.route ? await Promise.race([this.ch.route(), sleep(300).then(() => null)]).catch(() => null) : null;
      if (route === 'relay') { cs = Math.min(cs, RELAY_CHUNK); this._openLanes(); }
      const batch = this.nextBatch++;
      const list = files.map((f) => ({ i: this.nextFile++, name: cleanName(f.name), size: f.size, type: String(f.type || '').slice(0, 100), cs }));
      const total = list.reduce((n, f) => n + f.size, 0);
      const answer = new Promise((r) => this.batchWaiters.set(batch, r));
      await this.sendCtrl({ t: 'offer', batch, files: list });
      this.emit('waiting', { batch, files: list });
      const ok = await answer;
      this.batchWaiters.delete(batch);
      if (this.closed) throw codedError('closed', 'Connection closed');
      if (!ok) { this.emit('rejected', { batch }); return { accepted: false, files: list }; }
      this._acceptedAt = now();
      this.stats.firstMs = null;
      this.emit('accepted', { batch });
      if (this._meter) endMeter = beginTransfer('up');
      let base = 0;
      for (let k = 0; k < files.length; k++) {
        await this._sendFile(files[k], list[k], base, total);
        base += list[k].size;
        this.emit('fileDone', { batch, file: list[k] });
      }
      this.emit('batchDone', { batch, files: list, total });
      return { accepted: true, files: list };
    } finally {
      this.sending = false;
      endMeter?.();
    }
  }

  async _sendFile(file, meta, base, total) {
    const { i, cs, size } = meta;
    const n = chunkCount(size, cs);
    const windowChunks = Math.max(1, Math.floor(this.opts.windowBytes / cs));
    const st = { i, n, acked: 0, nack: new Set(), done: null, via: new Map() };
    const doneP = new Promise((r) => { st.done = r; });
    st.onAck = () => {
      for (const c of sentBytes.keys()) if (c < st.acked) { sentBytes.delete(c); st.via.delete(c); }
      this.emit('progress', { file: meta, bytes: Math.min(size, st.acked * cs), batchBytes: base + Math.min(size, st.acked * cs), batchTotal: total });
    };
    this.active = st;
    const hasher = Sha256.create();
    // Chunks sent but not yet acknowledged. A resend uses these same bytes, because
    // reading a phone's photo twice does not always give identical bytes, and the file
    // hash covers what was sent the first time.
    const sentBytes = new Map();
    // The file is read in blocks, and the next block is read while the current one is
    // sent: one small read per chunk is slow on phones. The first blocks are small so the
    // first bytes leave at once (a 4 MB read of a phone photo can take a second or more),
    // then they grow to READ_BLOCK.
    const align = (b) => Math.max(cs, Math.floor(b / cs) * cs);
    const RAMP = [align(256 * 1024), align(1024 * 1024)];
    const blockLen = (k) => RAMP[k] ?? align(READ_BLOCK);
    const readBlock = (start, k) => {
      const t0 = now();
      const end = Math.min(size, start + blockLen(k));
      const p = file.slice(start, end).arrayBuffer().then((b) => { this.stats.readMs += now() - t0; return new Uint8Array(b); });
      p.catch(() => {});
      return { start, end, k, p };
    };
    let cur = null;
    let ahead = null;
    const chunkData = async (c) => {
      const start = c * cs;
      if (!cur || start < cur.start || start >= cur.end) {
        if (ahead && start >= ahead.start && start < ahead.end) cur = ahead;
        else {
          // Not in order (only after a reset): walk the block sizes to find the block.
          let s0 = 0, k = 0;
          while (start >= s0 + blockLen(k)) { s0 += blockLen(k); k++; }
          cur = readBlock(s0, k);
        }
        ahead = null;
        // Read the next block only once this one is in, so the two reads don't compete.
        const mine = cur;
        mine.p.then(() => { if (cur === mine && !ahead && mine.end < size) ahead = readBlock(mine.end, mine.k + 1); }, () => {});
      }
      const data = await cur.p;
      const off = start - cur.start;
      return data.subarray(off, off + chunkLength(size, cs, c));
    };
    const send = async (c, fresh) => {
      let data = sentBytes.get(c);
      if (fresh) {
        data = await chunkData(c);
        hasher.update(data);
        sentBytes.set(c, data);
      } else if (!data) return; // already acknowledged meanwhile
      const t0 = now();
      const frame = await sealFrame(this.keys.sendKey, T_DATA, i, c, c + 1, data);
      const t1 = now();
      const out = await this._pick();
      this.stats.sealMs += t1 - t0;
      this.stats.waitMs += now() - t1;
      this.stats.chunks++;
      if (this.closed) return;
      if (this.stats.firstMs == null && this._acceptedAt) this.stats.firstMs = Math.round(now() - this._acceptedAt);
      try { out.send(frame); st.via.set(c, out); } catch (e) { if (out === this.ch) throw e; st.nack.add(c); this._dropLane(out); }
    };
    let next = 0;
    let lastAcked = 0;
    let lastMove = now();
    const began = now();
    let lastReport = 0;
    const report = (force) => {
      if (!this.ch.report || (!force && now() - lastReport < 2000)) return;
      lastReport = now();
      const secs = Math.max(0.001, (now() - began) / 1000);
      this.ch.report({ ...this.stats, cs, lanes: this.lanes.length, resends: this.resends, mbps: Math.round((Math.min(size, st.acked * cs) * 8) / secs / 1e5) / 10 });
    };
    while (st.acked < n) {
      report(false);
      if (this.closed) throw codedError('closed', 'Connection closed');
      if (st.nack.size) {
        const list = [...st.nack].sort((a, b) => a - b);
        st.nack.clear();
        for (const c of list) if (c >= st.acked && c < next) { await send(c, false); this.resends++; }
      }
      let sent = false;
      while (next < n && next - st.acked < windowChunks && !st.nack.size) {
        await send(next, true);
        next++;
        sent = true;
      }
      if (st.acked >= n) break;
      if (st.acked !== lastAcked) { lastAcked = st.acked; lastMove = now(); }
      else if (now() - lastMove > this.opts.resendMs && this.buffered < cs) {
        // The data channel is reliable, so a slow network is not a lost chunk. Resending
        // the whole window here would only pile duplicates onto a slow relay. Send the
        // oldest chunk again: the receiver answers it with an acknowledgement, which
        // recovers from an acknowledgement that went missing.
        await send(st.acked, false);
        this.resends++;
        lastMove = now();
      }
      if (!sent && !st.nack.size && st.acked < n) await this._waitSignal(Math.min(500, this.opts.resendMs));
    }
    cur = ahead = null;
    report(true);
    const sha = toHex(hasher.digest());
    await this.sendCtrl({ t: 'end', i, sha256: sha });
    const res = await Promise.race([doneP, sleep(this.opts.doneTimeoutMs).then(() => ({ ok: false, reason: 'timeout' }))]);
    this.active = null;
    if (!res.ok) throw codedError(res.reason === 'closed' ? 'closed' : 'fileFailed', `Receiver reported a problem with ${meta.name} (${res.reason || 'unknown'})`, { name: meta.name, reason: res.reason || 'unknown' });
    st.onAck();
  }
}

// ---------------------------------------------------------------- receiver
export class ReceiverSession extends Session {
  constructor(channel, { identity, name, opts }) {
    super(channel, 'receiver', identity, name, opts);
    this.offers = new Map(); // batch -> files
    this.files = new Map(); // file index -> state, for accepted files
    this.maxIndex = -1;
    this._ackTimer = new Set();
  }

  async start() {
    const { peerPub, peerName, peerDevice } = await this._handshake();
    this.keys = await deriveSession(this.identity, peerPub, 'receiver', this.opts.extractableKeys);
    this._setKeysReady();
    this._startHeartbeat();
    this.peerName = peerName;
    this.peerDevice = peerDevice;
    this.emit('ready', { code: this.keys.code, peerName, peerDevice });
    return this.keys.code;
  }

  async onCtrl(m) {
    if (m.t === 'offer') return this._offer(m);
    if (m.t === 'lanes' && typeof m.token === 'string' && m.token.length <= 64 && !this.laneToken) {
      this.laneToken = m.token;
      laneOwners.set(m.token, this);
      return;
    }
    if (m.t === 'end') {
      const st = this.files.get(m.i);
      if (!st || typeof m.sha256 !== 'string') return;
      st.expectedSha = m.sha256;
      this._maybeFinish(st);
    }
  }

  _offer(m) {
    if (!Number.isInteger(m.batch) || !Array.isArray(m.files) || m.files.length === 0 || m.files.length > MAX_FILES_PER_BATCH) {
      throw codedError('badOffer', 'Invalid offer');
    }
    const files = [];
    for (const f of m.files) {
      const ok = Number.isInteger(f.i) && f.i > this.maxIndex && Number.isSafeInteger(f.size) && f.size >= 0 &&
        Number.isInteger(f.cs) && f.cs >= 1024 && f.cs <= MAX_CHUNK;
      if (!ok) throw codedError('badOffer', 'Invalid offer');
      this.maxIndex = f.i;
      files.push({ i: f.i, name: cleanName(f.name), size: f.size, type: String(f.type || '').slice(0, 100), cs: f.cs });
    }
    this.offers.set(m.batch, files);
    const total = files.reduce((n, f) => n + f.size, 0);
    this.emit('offer', { batch: m.batch, files, total, big: files.some((f) => f.size > BIG_FILE), code: this.code, peerName: this.peerName });
  }

  // openSink(meta) -> Promise<{ write(u8): Promise, close(): Promise<any>, abort(): void }>
  async accept(batch, openSink) {
    const files = this.offers.get(batch);
    if (!files) return;
    this.offers.delete(batch);
    for (const meta of files) {
      this.files.set(meta.i, {
        meta, n: chunkCount(meta.size, meta.cs), expected: 0, written: 0, pending: new Map(),
        hasher: Sha256.create(), sinkP: null, sink: null, chain: Promise.resolve(), nacked: new Map(),
        expectedSha: null, finished: false, openSink, started: false,
        endMeter: this._meter ? beginTransfer('down') : null,
      });
    }
    await this.sendCtrl({ t: 'accept', batch });
  }

  async reject(batch) {
    if (!this.offers.delete(batch)) return;
    await this.sendCtrl({ t: 'reject', batch });
  }

  _sink(st) {
    if (!st.sinkP) {
      st.sinkP = Promise.resolve(st.openSink(st.meta)).then((s) => { st.sink = s; return s; });
      if (!st.started) { st.started = true; this.emit('fileStart', { file: st.meta }); }
    }
    return st.sinkP;
  }

  async onData(f) {
    const st = this.files.get(f.file);
    if (!st || st.finished) return;
    const c = f.chunk;
    const windowChunks = Math.max(1, Math.floor(this.opts.windowBytes / st.meta.cs));
    if (c < st.expected) { if (st.written >= c + 1) this._scheduleAck(st); return; }
    if (c >= st.n || st.pending.has(c) || c >= st.expected + 2 * windowChunks) return;
    let pt;
    try {
      pt = await openFrame(this.keys.recvKey, f, c + 1);
    } catch {
      this._nack(st, [c], true);
      return;
    }
    if (pt.length !== chunkLength(st.meta.size, st.meta.cs, c)) { this._nack(st, [c], true); return; }
    if (st.finished || c < st.expected || st.pending.has(c)) return;
    st.pending.set(c, pt);
    // With extra lanes, chunks arrive out of order as a matter of course: every channel
    // is reliable, and a lane that dies is resent by the sender, so a gap is no loss.
    if (c > st.expected && !this.lanes.length) {
      const missing = [];
      for (let k = st.expected; k < c && missing.length < 64; k++) if (!st.pending.has(k)) missing.push(k);
      this._nack(st, missing, false);
    }
    this._sink(st);
    while (st.pending.has(st.expected)) {
      const data = st.pending.get(st.expected);
      st.pending.delete(st.expected);
      st.nacked.delete(st.expected);
      st.hasher.update(data);
      st.expected++;
      st.chain = st.chain.then(async () => {
        const sink = await this._sink(st);
        await sink.write(data);
        st.written++;
        this.emit('progress', { file: st.meta, bytes: Math.min(st.meta.size, st.written * st.meta.cs) });
        this._scheduleAck(st);
        this._maybeFinish(st);
      }).catch((e) => this._finish(st, false, 'write: ' + (e?.message || e)));
    }
  }

  _nack(st, chunks, force) {
    const t = now();
    const list = chunks.filter((c) => force || !st.nacked.has(c) || t - st.nacked.get(c) > 1000);
    if (!list.length) return;
    for (const c of list) st.nacked.set(c, t);
    this.sendCtrl({ t: 'nack', i: st.meta.i, chunks: list }).catch(() => {});
  }

  _scheduleAck(st) {
    if (this._ackTimer.has(st)) return;
    this._ackTimer.add(st);
    setTimeout(() => {
      this._ackTimer.delete(st);
      this.sendCtrl({ t: 'ack', i: st.meta.i, upto: st.written }).catch(() => {});
    }, 0);
  }

  _maybeFinish(st) {
    if (st.finished || st.finishing || st.expectedSha === null || st.written < st.n) return;
    st.finishing = true;
    st.chain = st.chain.then(() => {
      const ok = toHex(st.hasher.digest()) === st.expectedSha;
      return this._finish(st, ok, ok ? '' : 'sha256');
    });
  }

  async _finish(st, ok, reason) {
    if (st.finished) return;
    st.finished = true;
    let result = null;
    try {
      const sink = await this._sink(st);
      if (ok) result = await sink.close();
      else sink.abort?.();
    } catch (e) {
      ok = false;
      reason = 'save: ' + (e?.message || e);
    }
    this.files.delete(st.meta.i);
    st.endMeter?.();
    if (!ok) console.warn(`File Drop: ${st.meta.name} failed (${reason})`);
    this.emit('fileDone', { file: st.meta, ok, reason, result });
    await this.sendCtrl({ t: 'done', i: st.meta.i, ok, reason });
  }

  onClosed() {
    for (const st of this.files.values()) {
      st.endMeter?.();
      if (!st.finished && st.started) {
        st.sinkP?.then((s) => s.abort?.()).catch(() => {});
        this.emit('fileDone', { file: st.meta, ok: false, reason: 'closed' });
      }
    }
    this.files.clear();
  }
}
