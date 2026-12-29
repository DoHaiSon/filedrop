import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enhanceIce, isRelayCandidate } from '../../src/ice-tuning.js';

function fakePc() {
  const listeners = new Map();
  const added = [];
  const pc = {
    remoteDescription: null,
    iceConnectionState: 'new',
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async addIceCandidate(c) {
      if (!pc.remoteDescription) throw new Error('InvalidStateError');
      added.push(c);
    },
    fire(type, evt = {}) {
      for (const fn of listeners.get(type) || []) fn(evt);
    },
    added,
  };
  return pc;
}

const HOST = { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 50000 typ host' };
const SRFLX = { candidate: 'candidate:2 1 udp 1686052607 203.0.113.10 50001 typ srflx' };
const RELAY = { candidate: 'candidate:3 1 udp 41885439 198.51.100.5 3478 typ relay' };

describe('ice-tuning', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('detects relay candidates', () => {
    expect(isRelayCandidate(RELAY)).toBe(true);
    expect(isRelayCandidate(RELAY.candidate)).toBe(true);
    expect(isRelayCandidate(HOST)).toBe(false);
    expect(isRelayCandidate(SRFLX)).toBe(false);
    expect(isRelayCandidate(null)).toBe(false);
  });

  it('queues early remote candidates until remoteDescription is set', async () => {
    const pc = fakePc();
    enhanceIce(pc, { relayDelayMs: 1800 });

    await pc.addIceCandidate(HOST);
    await pc.addIceCandidate(SRFLX);
    expect(pc.added).toEqual([]);

    pc.remoteDescription = { type: 'offer', sdp: 'v=0' };
    pc.fire('signalingstatechange');
    expect(pc.added).toEqual([HOST, SRFLX]);
  });

  it('forwards direct candidates immediately and holds relay candidates until timeout', async () => {
    const pc = fakePc();
    const sent = [];
    pc.remoteDescription = { type: 'answer', sdp: 'v=0' };
    enhanceIce(pc, { relayDelayMs: 1800 });
    pc.onicecandidate = (evt) => sent.push(evt.candidate);

    pc.fire('icecandidate', { candidate: HOST });
    pc.fire('icecandidate', { candidate: RELAY });
    await pc.addIceCandidate(SRFLX);
    await pc.addIceCandidate(RELAY);

    expect(sent).toEqual([HOST]);
    expect(pc.added).toEqual([SRFLX]);

    vi.advanceTimersByTime(1799);
    expect(sent).toEqual([HOST]);
    expect(pc.added).toEqual([SRFLX]);

    vi.advanceTimersByTime(1);
    expect(sent).toEqual([HOST, RELAY]);
    expect(pc.added).toEqual([SRFLX, RELAY]);
  });

  it('drops held relay candidates when direct connection succeeds within window', async () => {
    const pc = fakePc();
    const sent = [];
    pc.remoteDescription = { type: 'answer', sdp: 'v=0' };
    enhanceIce(pc, { relayDelayMs: 1800 });
    pc.onicecandidate = (evt) => sent.push(evt.candidate);

    pc.fire('icecandidate', { candidate: HOST });
    pc.fire('icecandidate', { candidate: RELAY });
    await pc.addIceCandidate(RELAY);

    pc.iceConnectionState = 'connected';
    pc.fire('iceconnectionstatechange');
    vi.advanceTimersByTime(5000);

    expect(sent).toEqual([HOST]);
    expect(pc.added).toEqual([]);
  });

  it('flushes held relay candidates immediately when gathering ends with no direct candidates', () => {
    const pc = fakePc();
    const sent = [];
    pc.remoteDescription = { type: 'answer', sdp: 'v=0' };
    enhanceIce(pc, { relayDelayMs: 1800 });
    pc.onicecandidate = (evt) => sent.push(evt.candidate);

    pc.fire('icecandidate', { candidate: RELAY });
    expect(sent).toEqual([]);

    pc.fire('icecandidate', { candidate: null });
    expect(sent).toEqual([RELAY, null]);
  });
});
