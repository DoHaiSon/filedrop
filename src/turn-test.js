// TURN relay test: checks a relay server from this browser before it goes on the site.
// Two connections inside this page are forced through the relay (iceTransportPolicy
// "relay"), then the page measures how long connecting takes, the round trip and the
// throughput. The username and password typed here go only to that TURN server; the page
// keeps and sends them nowhere else. English only: this is a tool for the site's owner.
import './ui/style.css';
import { detectLang, setLang } from './i18n/index.js';
import { buildShell } from './ui/site.js';
import { h } from './ui/dom.js';
import { loadIceServers } from './peer.js';
import { staticTurn, isRelay } from './ice.js';

const MB = 1024 * 1024;

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

// One full test of one RTCIceServer. Calls log(text) as it goes and resolves to a result.
export async function runRelayTest(server, { bytes = 8 * MB, log = () => {}, timeoutMs = 15000 } = {}) {
  const cfg = { iceServers: [server], iceTransportPolicy: 'relay' };
  const a = new RTCPeerConnection(cfg);
  const b = new RTCPeerConnection(cfg);
  const res = { relay: false, connectMs: null, rttMs: null, mbps: null, error: null };
  const close = () => { try { a.close(); } catch {} try { b.close(); } catch {} };
  try {
    let gotRelay = false;
    a.onicecandidate = (e) => { if (e.candidate) { if (/ typ relay /.test(e.candidate.candidate)) gotRelay = true; b.addIceCandidate(e.candidate).catch(() => {}); } };
    b.onicecandidate = (e) => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => {}); };
    const t0 = performance.now();
    const ch = a.createDataChannel('test', { ordered: true });
    ch.binaryType = 'arraybuffer';
    const incoming = new Promise((resolve) => { b.ondatachannel = (e) => resolve(e.channel); });
    const open = new Promise((resolve, reject) => {
      ch.onopen = resolve;
      setTimeout(() => reject(new Error(gotRelay ? 'Got a relay address, but the two sides could not connect through it' : 'No relay address: the server did not answer, or the username/password is wrong')), timeoutMs);
    });
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);
    log('Connecting through the relay…');
    await open;
    res.relay = true;
    res.connectMs = Math.round(performance.now() - t0);
    log(`Connected through the relay in ${res.connectMs} ms`);
    const rx = await incoming;
    rx.binaryType = 'arraybuffer';

    // Round trip: 10 small messages echoed back.
    let pending = null;
    rx.onmessage = (e) => { if (typeof e.data === 'string') rx.send(e.data); };
    ch.onmessage = (e) => { if (typeof e.data === 'string' && pending) pending(); };
    const rtts = [];
    for (let i = 0; i < 10; i++) {
      const s = performance.now();
      await Promise.race([new Promise((r) => { pending = r; ch.send('ping' + i); }), wait(3000)]);
      rtts.push(performance.now() - s);
    }
    rtts.sort((x, y) => x - y);
    res.rttMs = Math.round(rtts[5]);
    log(`Round trip through the relay: ${res.rttMs} ms`);

    // Throughput: send `bytes` from one side, time until the other side has it all.
    let got = 0;
    const chunk = new Uint8Array(64 * 1024);
    crypto.getRandomValues(chunk.subarray(0, 65536));
    const all = new Promise((resolve) => { rx.onmessage = (e) => { if (typeof e.data !== 'string') { got += e.data.byteLength; if (got >= bytes) resolve(); } }; });
    ch.bufferedAmountLowThreshold = 1 * MB;
    const s = performance.now();
    const deadline = s + 30000;
    for (let sent = 0; sent < bytes && performance.now() < deadline;) {
      if (ch.bufferedAmount > 4 * MB) { await new Promise((r) => { ch.onbufferedamountlow = r; setTimeout(r, 500); }); continue; }
      ch.send(chunk);
      sent += chunk.byteLength;
    }
    await Promise.race([all, wait(Math.max(0, deadline - performance.now()))]);
    const secs = (performance.now() - s) / 1000;
    res.mbps = Math.round((got * 8) / secs / 1e5) / 10;
    log(`Moved ${(got / MB).toFixed(1)} MB in ${secs.toFixed(1)} s: ${res.mbps} Mb/s`);
  } catch (e) {
    res.error = e.message;
    log(e.message);
  } finally { close(); }
  return res;
}

function field(label, attrs) {
  const input = h('input', { class: 'link', ...attrs });
  return [h('label', { class: 'tt-label' }, h('span', { text: label }), input), input];
}

function resultLine(name, r) {
  if (r.error) return h('p', { class: 'warn', text: `${name}: not usable. ${r.error}` });
  return h('p', { class: 'ok', text: `${name}: works. Connected in ${r.connectMs} ms, round trip ${r.rttMs} ms, about ${r.mbps} Mb/s.` });
}

async function main() {
  await setLang(detectLang());
  buildShell('turn-test');
  const out = h('div', { class: 'tt-log' });
  const log = (text) => out.append(h('p', { class: 'muted small', text }));
  const busy = (btns, on) => btns.forEach((b) => { b.disabled = on; });

  // A: the relays this build of the site is set up with.
  const siteBtn = h('button', { class: 'btn primary', type: 'button', text: "Test this site's relays" });
  // B: any TURN server.
  const [hostL, host] = field('Server (host:port)', { placeholder: 'free.expressturn.com:3478', autocomplete: 'off', spellcheck: 'false' });
  const proto = h('select', { class: 'link' }, ...[['udp', 'UDP'], ['tcp', 'TCP'], ['tls', 'TLS (turns:)']].map(([v, t]) => h('option', { value: v, text: t })));
  const [userL, user] = field('Username', { autocomplete: 'off', spellcheck: 'false' });
  const [passL, pass] = field('Password', { type: 'password', autocomplete: 'off' });
  const oneBtn = h('button', { class: 'btn primary', type: 'button', text: 'Test this server' });
  const btns = [siteBtn, oneBtn];

  siteBtn.addEventListener('click', async () => {
    busy(btns, true); out.replaceChildren();
    const list = [];
    const env = import.meta.env || {};
    if (env.VITE_ICE_URL) {
      log('Asking the Cloudflare Worker for TURN credentials…');
      const servers = (await loadIceServers(env.VITE_ICE_URL, { env: {}, probe: async () => null })).filter(isRelay);
      if (servers.length) servers.forEach((s) => list.push(['Cloudflare ' + [].concat(s.urls)[0].split('?')[0], s]));
      else log('The Cloudflare Worker gave no TURN server (not reachable, wrong origin, or over the monthly cap).');
    }
    for (const s of staticTurn(env)) for (const u of s.urls) list.push([u, { ...s, urls: [u] }]);
    if (!list.length) log('This build has no relay of its own yet: set ICE_URL, or TURN_HOST, TURN_USERNAME and TURN_PASSWORD, and deploy again.');
    const results = [];
    for (const [name, s] of list) { log(`Testing ${name}…`); results.push(resultLine(name, await runRelayTest(s, { log }))); }
    out.append(...results);
    busy(btns, false);
  });

  oneBtn.addEventListener('click', async () => {
    const hp = host.value.trim().replace(/^turns?:\/*/i, '').replace(/[?#].*$/, '');
    if (!/^[a-z0-9.-]+:\d{1,5}$/i.test(hp) || !user.value || !pass.value) { out.replaceChildren(h('p', { class: 'warn', text: 'Fill in the server as host:port, the username and the password.' })); return; }
    busy(btns, true); out.replaceChildren();
    const url = proto.value === 'tls' ? `turns:${hp}?transport=tcp` : `turn:${hp}?transport=${proto.value}`;
    log(`Testing ${url}…`);
    const r = await runRelayTest({ urls: url, username: user.value, credential: pass.value }, { log });
    out.append(resultLine(url, r));
    busy(btns, false);
  });

  document.getElementById('tool').replaceChildren(
    h('section', { class: 'tt' },
      h('h1', { text: 'Relay (TURN) test' }),
      h('p', { class: 'muted', text: 'Checks a relay server from this browser and network. Run it on the network you care about, for example the university Wi-Fi. The data goes from this page to the relay and back, so the speed is roughly the slower of your upload and download through that relay.' }),
      h('div', { class: 'card' }, h('h2', { class: 'card-title', text: 'Relays this site uses' }),
        h('p', { class: 'muted small', text: 'Tests each relay set up for this site: the Cloudflare Worker and the fixed TURN server, if they are set.' }), siteBtn),
      h('div', { class: 'card' }, h('h2', { class: 'card-title', text: 'Any TURN server' }),
        h('p', { class: 'muted small', text: 'The username and password go only to that server. This page keeps and sends them nowhere else.' }),
        hostL, h('label', { class: 'tt-label' }, h('span', { text: 'Transport' }), proto), userL, passL, oneBtn),
      h('div', { class: 'card' }, h('h2', { class: 'card-title', text: 'Result' }), out)));
}

if (typeof window !== 'undefined' && document.getElementById('tool')) main();
