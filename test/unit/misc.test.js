import { describe, it, expect } from 'vitest';
import { createIdentity, keyHash } from '../../src/crypto.js';
import { SenderSession, ReceiverSession } from '../../src/transfer.js';
import { decodeHeader, T_HELLO } from '../../src/framing.js';
import { deviceName, formatBytes, formatCode } from '../../src/device.js';
import { relayOptions } from '../../src/peer.js';
import { channelPair } from './helpers.js';

describe('handshake robustness', () => {
  it('completes when the first hello is lost (listener attached late)', async () => {
    let dropped = 0;
    const [sCh, rCh] = channelPair({ faultAtoB: (u8) => (decodeHeader(u8).type === T_HELLO && dropped++ < 2 ? null : u8) });
    const rid = await createIdentity();
    const r = new ReceiverSession(rCh, { identity: rid, name: 'R' });
    const s = new SenderSession(sCh, { identity: await createIdentity(), expectedKeyHash: await keyHash(rid.pub), name: 'S' });
    const [a, b] = await Promise.all([s.start(), r.start()]);
    expect(dropped).toBe(3);
    expect(a).toBe(b);
  });
});

describe('device and formatting', () => {
  it('names devices in Vietnamese', () => {
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toBe('Safari · iPhone');
    expect(deviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')).toBe('Chrome · Android');
    expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('Edge · Windows');
  });
  it('formats sizes and codes', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(1536, 'vi')).toBe('1,50 KB');
    expect(formatBytes(1536, 'de')).toBe('1,50 KB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3.00 GB');
    expect(formatBytes(150 * 1024 ** 2)).toBe('150 MB');
    expect(formatCode('123456')).toBe('123 456');
  });
  it('reads the relay URL', () => {
    expect(relayOptions('wss://0.peerjs.com/')).toMatchObject({ host: '0.peerjs.com', port: 443, secure: true, path: '/', key: 'peerjs' });
    expect(relayOptions('ws://localhost:9000/myapp?key=abc')).toMatchObject({ host: 'localhost', port: 9000, secure: false, path: '/myapp', key: 'abc' });
  });
});

describe('TURN credentials from VITE_ICE_URL', () => {
  it('puts fetched servers first and falls back on failure', async () => {
    const { loadIceServers, iceServers } = await import('../../src/peer.js');
    const turn = { urls: 'turns:turn.example.com:443?transport=tcp', username: 'u', credential: 'c' };
    await loadIceServers('https://ice.example.com/c', { fetchImpl: async () => ({ ok: true, json: async () => [turn, { bad: 1 }] }) });
    expect(iceServers('')[0]).toEqual(turn);
    expect(iceServers('').some((s) => s.bad)).toBe(false);
    await loadIceServers('https://ice.example.com/c', { fetchImpl: async () => ({ ok: false, status: 401 }) });
    expect(iceServers('')[0].urls).not.toBe(turn.urls);
    await loadIceServers('https://ice.example.com/c', { fetchImpl: async () => ({ ok: true, json: async () => ({ iceServers: [turn] }) }) });
    expect(iceServers('')[0]).toEqual(turn);
    await loadIceServers('https://ice.example.com/c', { fetchImpl: async () => { throw new Error('offline'); } });
  });
});

describe('connection route', () => {
  const pc = (local, remote, viaTransport = true) => ({
    getStats: async () => new Map([
      ['T', viaTransport ? { id: 'T', type: 'transport', selectedCandidatePairId: 'P' } : { id: 'T', type: 'transport' }],
      ['P', { id: 'P', type: 'candidate-pair', nominated: true, state: 'succeeded', localCandidateId: 'L', remoteCandidateId: 'R' }],
      ['L', { id: 'L', type: 'local-candidate', candidateType: local }],
      ['R', { id: 'R', type: 'remote-candidate', candidateType: remote }],
    ]),
  });
  it('tells same network, direct and relayed paths apart', async () => {
    const { connectionRoute } = await import('../../src/peer.js');
    expect(await connectionRoute(pc('host', 'host'))).toBe('local');
    expect(await connectionRoute(pc('host', 'prflx', false))).toBe('local');
    expect(await connectionRoute(pc('srflx', 'srflx'))).toBe('direct');
    expect(await connectionRoute(pc('host', 'relay'))).toBe('relay');
    expect(await connectionRoute(null)).toBe(null);
  });
});
