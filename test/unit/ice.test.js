import { describe, it, expect } from 'vitest';
import { staticTurn, pickServers, relayReport, isRelay, hasRelay, stunOnlyServers, STUN } from '../../src/ice.js';

describe('relay providers', () => {
  it('builds a fixed-credential TURN server from the build variables', () => {
    expect(staticTurn({})).toEqual([]);
    expect(staticTurn({ VITE_TURN_HOST: 'free.expressturn.com:3478', VITE_TURN_USERNAME: 'u' })).toEqual([]);
    const [s] = staticTurn({ VITE_TURN_HOST: 'turn:free.expressturn.com:3478?transport=udp', VITE_TURN_USERNAME: 'u', VITE_TURN_PASSWORD: 'p' });
    expect(s).toEqual({ urls: ['turn:free.expressturn.com:3478?transport=udp', 'turn:free.expressturn.com:3478?transport=tcp'], username: 'u', credential: 'p' });
    expect(staticTurn({ VITE_TURN_HOST: 'turns:relay.example.com:443', VITE_TURN_USERNAME: 'u', VITE_TURN_PASSWORD: 'p' })[0].urls).toEqual(['turns:relay.example.com:443?transport=tcp']);
    expect(staticTurn({ VITE_TURN_HOST: 'bad host/x', VITE_TURN_USERNAME: 'u', VITE_TURN_PASSWORD: 'p' })).toEqual([]);
  });

  it('keeps only the relays that answered and reports each provider', async () => {
    const stun = { urls: 'stun:stun.cloudflare.com:3478' };
    const cf = { urls: ['turns:turn.cloudflare.com:443?transport=tcp'], username: 'a', credential: 'b' };
    const ex = { urls: ['turn:free.expressturn.com:3478'], username: 'c', credential: 'd' };
    const probe = async (s) => (s === cf ? { ok: true, ms: 120 } : { ok: false, ms: 2500 });
    const r = await pickServers([{ name: 'Cloudflare', servers: [stun, cf] }, { name: 'free.expressturn.com', servers: [ex] }], { probe });
    expect(r.servers).toEqual([stun, cf]);
    expect(r.relayOk).toBe(true);
    expect(relayReport()).toEqual([{ name: 'Cloudflare', ok: true, ms: 120 }, { name: 'free.expressturn.com', ok: false, ms: null }]);
    expect(isRelay(stun)).toBe(false);
  });

  it('keeps every relay when they cannot be checked', async () => {
    const ex = { urls: ['turn:free.expressturn.com:3478'], username: 'c', credential: 'd' };
    const r = await pickServers([{ name: 'x', servers: [ex] }], { probe: async () => null });
    expect(r).toEqual({ servers: [ex], relayOk: false });
    expect(relayReport()).toEqual([{ name: 'x', ok: null, ms: null }]);
  });

  it('strips TURN entries cleanly for phase-1 direct-first negotiation', () => {
    const mixed = [
      { urls: ['stun:stun.cloudflare.com:3478', 'turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'p' },
      { urls: 'turns:turn.example.com:443?transport=tcp', username: 'a', credential: 'b' },
      { urls: 'stun:stun.l.google.com:19302' },
    ];
    expect(hasRelay(mixed)).toBe(true);
    expect(hasRelay([{ urls: 'stun:stun.l.google.com:19302' }])).toBe(false);
    expect(stunOnlyServers(mixed)).toEqual([
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { urls: ['stun:stun.l.google.com:19302'] },
    ]);
    expect(stunOnlyServers([{ urls: 'turns:only-turn.example.com:443', username: 'u', credential: 'p' }])).toEqual([STUN]);
  });

  it('drops the PeerJS relay once one of ours works', async () => {
    const { loadIceServers, iceServers } = await import('../../src/peer.js');
    const env = { VITE_TURN_HOST: 'free.expressturn.com:3478', VITE_TURN_USERNAME: 'u', VITE_TURN_PASSWORD: 'p' };
    await loadIceServers('', { env, probe: async () => ({ ok: true, ms: 80 }) });
    const list = iceServers('');
    expect(list[0].urls[0]).toBe('turn:free.expressturn.com:3478?transport=udp');
    expect(list.some((s) => String(s.urls).includes('peerjs'))).toBe(false);
    await loadIceServers('', { env, probe: async () => ({ ok: false, ms: 2500 }) });
    expect(iceServers('').some((s) => String(s.urls).includes('peerjs'))).toBe(true);
    await loadIceServers('', { env: {} });
  });
});
