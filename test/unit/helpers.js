// In-memory channel pair with optional fault injection, for protocol tests.
export function channelPair({ maxMessageSize = 64 * 1024, faultAtoB, faultBtoA } = {}) {
  const mk = () => ({ msgs: [], closeCbs: [], msgCb: null, closed: false });
  const a = mk(), b = mk();
  const make = (self, other, fault) => ({
    bufferedAmount: 0,
    maxMessageSize,
    sent: 0,
    send(u8) {
      if (self.closed) throw new Error('closed');
      this.sent++;
      let out = new Uint8Array(u8); // copy, like a real channel
      if (fault) { out = fault(out); if (!out) return; }
      setTimeout(() => { if (other.closed) return; if (other.msgCb) other.msgCb(out.buffer); else other.msgs.push(out.buffer); }, 0);
    },
    onMessage(cb) { self.msgCb = cb; for (const m of self.msgs.splice(0)) cb(m); },
    onClose(cb) { self.closeCbs.push(cb); },
    drained: () => Promise.resolve(),
    close() {
      if (self.closed) return;
      self.closed = true; other.closed = true;
      setTimeout(() => { for (const f of [...self.closeCbs, ...other.closeCbs]) f(); }, 0);
    },
  });
  return [make(a, b, faultAtoB), make(b, a, faultBtoA)];
}

export function randomBlob(size, name = 'f.bin') {
  const u8 = new Uint8Array(size);
  for (let o = 0; o < size; o += 65536) crypto.getRandomValues(u8.subarray(o, Math.min(size, o + 65536)));
  return { file: new File([u8], name, { type: 'application/octet-stream' }), bytes: u8 };
}

export function memorySink() {
  const parts = [];
  let closed = false, aborted = false;
  return {
    sink: {
      write: async (u8) => { parts.push(new Uint8Array(u8)); },
      close: async () => { closed = true; return 'ok'; },
      abort: () => { aborted = true; },
    },
    bytes: () => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; },
    state: () => ({ closed, aborted }),
  };
}

// Fast byte comparison (deep equality on megabytes is very slow in test runners).
export function sameBytes(a, b) {
  return a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
}
