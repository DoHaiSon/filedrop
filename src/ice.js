// Which STUN/TURN servers the page hands to WebRTC.
//
// WebRTC itself tries paths in this order: same network (host), then direct over the
// internet (STUN), then through a relay (TURN). So the order is already right; this file
// only decides WHICH relays to offer. A build can name up to two relay providers:
//   - a Cloudflare Worker that hands out short-lived TURN credentials (repo variable ICE_URL)
//   - a TURN server with a fixed username and password, such as ExpressTURN
//     (repo variables TURN_HOST, TURN_USERNAME and the secret TURN_PASSWORD)
// At start the page checks each relay from this browser (can it get a relay address?)
// and offers only the ones that answered. If none was set or none could be checked,
// PeerJS's free public relay stays in as the last resort.

export const STUN = { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] };
export const PEERJS_TURN = { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' };

export const isRelay = (s) => [].concat(s?.urls || []).some((u) => /^turns?:/i.test(u));

export const hasRelay = (servers = []) => servers.some(isRelay);

// Returns STUN-only ICE server entries for phase-1 direct-first negotiation.
export function stunOnlyServers(servers = []) {
  const out = [];
  for (const s of servers) {
    const urls = [].concat(s?.urls || []).filter((u) => /^stun:/i.test(String(u)));
    if (urls.length) out.push({ urls });
  }
  return out.length ? out : [STUN];
}

// A TURN server with fixed credentials, from the build's variables. TURN_HOST is
// "host:port" (a turn: prefix or ?transport is ignored); both UDP and TCP are offered.
export function staticTurn(env = import.meta.env || {}) {
  const raw = String(env.VITE_TURN_HOST || '').trim();
  const username = String(env.VITE_TURN_USERNAME || '').trim();
  const credential = String(env.VITE_TURN_PASSWORD || '');
  if (!raw || !username || !credential) return [];
  const tls = /^turns:/i.test(raw);
  const host = raw.replace(/^turns?:\/*/i, '').replace(/[?#].*$/, '');
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return [];
  const urls = tls ? [`turns:${host}?transport=tcp`] : [`turn:${host}?transport=udp`, `turn:${host}?transport=tcp`];
  return [{ urls, username, credential }];
}

// Can this browser get a relay address from this server? Resolves to
// { ok, ms } or null when WebRTC isn't available to check (tests, old browsers).
export async function probeRelay(server, { timeoutMs = 2500, RTC = globalThis.RTCPeerConnection } = {}) {
  if (typeof RTC !== 'function') return null;
  const t0 = performance.now();
  let pc;
  try { pc = new RTC({ iceServers: [server], iceTransportPolicy: 'relay' }); } catch { return { ok: false, ms: 0 }; }
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { pc.close(); } catch { /* already closed */ }
      resolve({ ok, ms: Math.round(performance.now() - t0) });
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    pc.onicecandidate = (e) => {
      if (e.candidate && / typ relay /.test(e.candidate.candidate || '')) finish(true);
      else if (!e.candidate) finish(false);
    };
    try {
      pc.createDataChannel('probe');
      pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => finish(false));
    } catch { finish(false); }
  });
}

// The relay check, for the "Connection details" panel: [{ name, ok, ms }].
let report = [];
export const relayReport = () => report.slice();

// Given the configured providers, keep the relays that answered. `providers` is a list
// of { name, servers }. Returns { servers, relayOk }.
export async function pickServers(providers, { probe = probeRelay } = {}) {
  const checks = await Promise.all(providers.map(async (p) => {
    const relays = p.servers.filter(isRelay);
    const results = await Promise.all(relays.map((s) => probe(s)));
    return { p, relays, results };
  }));
  report = [];
  const servers = [];
  let relayOk = false;
  for (const { p, relays, results } of checks) {
    const known = results.filter(Boolean);
    const ok = known.some((r) => r.ok);
    if (relays.length) report.push({ name: p.name, ok: known.length ? ok : null, ms: ok ? Math.min(...known.filter((r) => r.ok).map((r) => r.ms)) : null });
    p.servers.forEach((s, i) => {
      if (!isRelay(s)) { servers.push(s); return; }
      const r = results[relays.indexOf(s)];
      if (!r || r.ok) servers.push(s); // unchecked relays stay in
      if (r?.ok) relayOk = true;
    });
  }
  return { servers, relayOk };
}
