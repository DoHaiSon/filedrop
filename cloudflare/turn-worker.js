// File Drop: TURN credentials from Cloudflare, for the page's VITE_ICE_URL / ICE_URL.
//
// Cloudflare's TURN passwords are short-lived and are made with a secret API token, so the
// static site can't hold them. This Worker keeps the token and hands each visitor of the
// site a fresh set of ICE servers (STUN + TURN) that expires after a day.
//
// Settings (Worker > Settings > Variables and Secrets):
//   TURN_KEY_ID         text    the TURN key's ID (Realtime > TURN Server)
//   TURN_KEY_API_TOKEN  secret  the TURN key's API token (shown once, when the key is made)
//   ALLOWED_ORIGINS     text    optional, comma-separated; default https://dohaison.github.io
//
// Only pages from ALLOWED_ORIGINS get credentials, so other websites can't use your quota
// through a visitor's browser. (A script outside a browser can still fake the origin; the
// credentials expire after TTL seconds and Cloudflare's dashboard shows the usage.)

const TTL = 86400; // seconds

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || 'https://dohaison.github.io').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': ok ? origin : allowed[0] || '',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });
    if (!ok) return new Response('Forbidden', { status: 403, headers: cors });
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return new Response('TURN key not configured', { status: 500, headers: cors });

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
    return new Response(JSON.stringify({ iceServers: clean }), {
      headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  },
};
