import { describe, it, expect, beforeEach } from 'vitest';
import worker, { monthEgress, _resetUsage } from '../../cloudflare/turn-worker.js';

const ORIGIN = 'https://dohaison.github.io';
const env = { TURN_KEY_ID: 'k', TURN_KEY_API_TOKEN: 't', ACCOUNT_ID: 'a', ANALYTICS_TOKEN: 'x', CAP_GB: '800' };
const ice = { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp'], username: 'u', credential: 'c' }] };
const usageBody = (bytes) => ({ data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: [{ sum: { egressBytes: bytes } }] }] } } });

function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return handler(url, init); };
  return calls;
}
const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
const req = () => new Request('https://w.example/', { headers: { Origin: ORIGIN } });

describe('TURN worker monthly cap', () => {
  beforeEach(() => _resetUsage());

  it('hands out TURN below the cap', async () => {
    const calls = stubFetch((url) => ok(url.includes('graphql') ? usageBody(12e9) : ice));
    const res = await worker.fetch(req(), env);
    const body = await res.json();
    expect(body.iceServers[0].urls).toHaveLength(2);
    expect(res.headers.get('X-TURN-Status')).toMatch(/^on: 12\.0 of 800 GB/);
    expect(JSON.parse(calls[1].init.body).ttl).toBe(7200);
  });

  it('hands out nothing at the cap, without asking for a TURN key', async () => {
    const calls = stubFetch((url) => ok(url.includes('graphql') ? usageBody(800e9) : ice));
    const res = await worker.fetch(req(), env);
    expect((await res.json()).iceServers).toEqual([]);
    expect(res.headers.get('X-TURN-Status')).toMatch(/^off/);
    expect(calls.some((c) => c.url.includes('rtc.live'))).toBe(false);
  });

  it('hands out nothing when usage is unknown or analytics is not set up', async () => {
    stubFetch((url) => (url.includes('graphql') ? ok({ errors: [{ message: 'no' }] }) : ok(ice)));
    expect((await (await worker.fetch(req(), env)).json()).iceServers).toEqual([]);
    _resetUsage();
    expect((await (await worker.fetch(req(), { ...env, ANALYTICS_TOKEN: '' })).json()).iceServers).toEqual([]);
  });

  it('asks analytics for this month in UTC', async () => {
    const calls = stubFetch(() => ok(usageBody(5)));
    expect(await monthEgress(env, globalThis.fetch, new Date('2026-12-15T09:00:00Z'))).toBe(5);
    expect(JSON.parse(calls[0].init.body).variables).toEqual({ a: 'a', from: '2026-12-01', to: '2026-12-15' });
  });

  it('refuses other websites', async () => {
    stubFetch(() => ok(ice));
    const res = await worker.fetch(new Request('https://w.example/', { headers: { Origin: 'https://evil.example' } }), env);
    expect(res.status).toBe(403);
  });
});
