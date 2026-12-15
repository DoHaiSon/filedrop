import { describe, it, expect, beforeEach } from 'vitest';
import { track, summary, onDiag, _resetDiag } from '../../src/diag.js';

function fakePc() {
  const handlers = {};
  return {
    iceConnectionState: 'new',
    addEventListener: (t, f) => { handlers[t] = f; },
    getConfiguration: () => ({ iceServers: [{ urls: 'stun:a' }, { urls: ['turn:b', 'turns:c'] }] }),
    getStats: async () => new Map([
      ['t', { id: 't', type: 'transport', selectedCandidatePairId: 'p' }],
      ['p', { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r' }],
      ['l', { id: 'l', type: 'local-candidate', candidateType: 'host', address: '192.168.1.2' }],
      ['r', { id: 'r', type: 'remote-candidate', candidateType: 'host', address: 'abc.local' }],
    ]),
    fire(t, e = {}) { handlers[t]?.(e); },
  };
}

describe('connection details', () => {
  beforeEach(() => _resetDiag());
  it('counts candidates, states and the path in use', async () => {
    const pc = fakePc();
    const a = track(pc, 'sender');
    expect(a.servers).toEqual({ stun: 1, turn: 1, turns: 1 });
    pc.fire('icecandidate', { candidate: { candidate: 'candidate:1 1 udp 1 x.local 5000 typ host' } });
    pc.fire('icecandidate', { candidate: { candidate: 'candidate:2 1 udp 1 1.2.3.4 5000 typ srflx' } });
    pc.iceConnectionState = 'checking'; pc.fire('iceconnectionstatechange');
    pc.iceConnectionState = 'connected'; pc.fire('iceconnectionstatechange');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(a.local.mdns).toBe(1);
    expect(a.local.srflx).toBe(1);
    expect(a.remote.mdns).toBe(1);
    expect(a.states).toEqual(['checking', 'connected']);
    expect(a.route).toBe('local');
    expect(summary()).toMatch(/path: local/);
  });
  it("counts the other device's addresses even when the connection never starts", async () => {
    const pc = fakePc();
    const added = [];
    pc.addIceCandidate = async (c) => { added.push(c); };
    pc.remoteDescription = { sdp: 'v=0\r\na=candidate:1 1 udp 1 9.9.9.9 4000 typ srflx\r\n' };
    const a = track(pc, 'receiver');
    pc.fire('signalingstatechange');
    await pc.addIceCandidate({ candidate: 'candidate:2 1 udp 1 abc.local 5000 typ host' });
    await pc.addIceCandidate({ candidate: 'candidate:2 1 udp 1 abc.local 5000 typ host' });
    expect(added.length).toBe(2);
    expect(a.remote).toMatchObject({ srflx: 1, mdns: 1, relay: 0 });
  });
  it('tells listeners about changes and keeps the last four attempts', () => {
    let calls = 0;
    onDiag(() => calls++);
    for (let i = 0; i < 6; i++) track(fakePc(), 'receiver');
    expect(summary().match(/#\d receiver/g)).toHaveLength(4);
    expect(calls).toBeGreaterThan(1);
  });
});
