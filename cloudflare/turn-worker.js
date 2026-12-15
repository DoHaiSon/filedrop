// File Drop: TURN credentials from Cloudflare, for the page's VITE_ICE_URL / ICE_URL.
//
// Cloudflare's TURN passwords are short-lived and are made with a secret API token, so the
// static site can't hold them. This Worker keeps the token and hands each visitor of the
// site a fresh set of ICE servers (STUN + TURN) that expires after two hours.
//
// Monthly cap: Cloudflare gives 1,000 GB of TURN traffic a month free, then charges per GB
// and has no spending limit of its own. Before handing out TURN, this Worker asks
// Cloudflare's analytics how many bytes the account's TURN servers sent this month (UTC).
// At CAP_GB or more, or if it can't find out, it hands out no TURN at all, so File Drop
// falls back to same-network and direct connections until the month changes. Analytics
// can lag a little and keys already handed out stay valid up to TTL, hence a cap below
// 1,000 GB.
//
// Settings (Worker > Settings > Variables and Secrets):
//   TURN_KEY_ID         text    the TURN key's ID (Realtime > TURN Server)
//   TURN_KEY_API_TOKEN  secret  the TURN key's API token (shown once, when the key is made)
//   ACCOUNT_ID          text    your Cloudflare account ID (Account home > Account details)
//   ANALYTICS_TOKEN     secret  an API token with the permission Account > Account Analytics > Read
//   CAP_GB              text    optional; default 800
//   ALLOWED_ORIGINS     text    optional, comma-separated; default https://dohaison.github.io
//
// Only pages from ALLOWED_ORIGINS get credentials, so other websites can't use your quota
// through a visitor's browser. (A script outside a browser can still fake the origin; the
// credentials expire after TTL seconds and Cloudflare's dashboard shows the usage.)

const TTL = 7200; // seconds a handed-out TURN key works
const CHECK_EVERY = 5 * 60 * 1000; // how often to ask analytics again, per Worker instance
const GB = 1e9;

let usage = { at: 0, bytes: null };

// Bytes the account's TURN servers sent since the 1st of this month (UTC), or null.
export async function monthEgress(env, fetchFn = fetch, now = new Date()) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const to = now.toISOString().slice(0, 10);
  const query = `query($a: String!, $from: Date!, $to: Date!) { viewer { accounts(filter: { accountTag: $a }) {
    callsTurnUsageAdaptiveGroups(filter: { date_geq: $from, date_leq: $to }, limit: 1) { sum { egressBytes } } } } }`;
  try {
    const res = await fetchFn('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.ANALYTICS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { a: env.ACCOUNT_ID, from, to } }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    if (body.errors?.length) return null;
    const groups = body.data?.viewer?.accounts?.[0]?.callsTurnUsageAdaptiveGroups;
    if (!Array.isArray(groups)) return null;
    return groups.reduce((n, g) => n + Number(g.sum?.egressBytes || 0), 0);
  } catch {
    return null;
  }
}

async function underCap(env, fetchFn) {
  if (!env.ACCOUNT_ID || !env.ANALYTICS_TOKEN) return { ok: false, why: 'analytics not configured' };
  if (Date.now() - usage.at > CHECK_EVERY || usage.bytes === null) usage = { at: Date.now(), bytes: await monthEgress(env, fetchFn) };
  if (usage.bytes === null) return { ok: false, why: 'usage unknown' };
  const cap = Number(env.CAP_GB || 800) * GB;
  return { ok: usage.bytes < cap, why: `${(usage.bytes / GB).toFixed(1)} of ${cap / GB} GB used this month` };
}
export function _resetUsage() { usage = { at: 0, bytes: null }; }

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || 'https://dohaison.github.io').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': ok ? origin : allowed[0] || '',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
      'Access-Control-Expose-Headers': 'X-TURN-Status',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });
    if (!ok) return new Response('Forbidden', { status: 403, headers: cors });
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return new Response('TURN key not configured', { status: 500, headers: cors });
    const json = (body, extra = {}) => new Response(JSON.stringify(body), {
      headers: { ...cors, ...extra, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });

    const cap = await underCap(env, fetch);
    if (!cap.ok) return json({ iceServers: [] }, { 'X-TURN-Status': 'off: ' + cap.why });

    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL }),
    });
    if (!res.ok) return new Response('Cloudflare TURN error ' + res.status, { status: 502, headers: cors });
    const { iceServers = [] } = await res.json();
    // Leave out port 53 addresses: browsers block or stall on them.
    const clean = [].concat(iceServers).map((s) => ({
      ...s,
      urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)),
    })).filter((s) => s.urls.length);
    return json({ iceServers: clean }, { 'X-TURN-Status': 'on: ' + cap.why });
  },
};
