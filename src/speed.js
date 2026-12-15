// Network speed shown in the header.
// - During a transfer: the real bytes going out (upload) and coming in (download) per second.
// - Download otherwise: a short test that downloads part of speedtest.bin, a file of random
//   bytes served next to the page (same site, nothing third-party), for at most 2.5 s.
//   It runs once after the page loads and again when the meter is tapped.
// - Upload otherwise: WebRTC's own estimate of the outgoing bandwidth while connected to the
//   other device. A static site has nowhere to upload to, so before that it shows "—".
const listeners = new Set();
const bytes = { up: 0, down: 0 };
const last = { up: 0, down: 0 };
const live = { up: 0, down: 0 };      // bits per second, smoothed
const lastSeen = { up: 0, down: 0 };  // time the last bytes moved
const est = { up: null, down: null }; // bits per second, or null
const estSrc = { up: 'est', down: 'test' };
const estimators = new Set();
let timer = null;
let measuring = false;

export function countBytes(dir, n) {
  bytes[dir] += n;
  lastSeen[dir] = Date.now();
  start();
}

// A connection can offer estimate() -> Promise<{ up?: bps }>; it is asked every 2 s.
export function addEstimator(fn) {
  estimators.add(fn);
  start();
  return () => estimators.delete(fn);
}

export function onSpeed(cb) {
  listeners.add(cb);
  cb(snapshot());
  start();
  return () => listeners.delete(cb);
}

export function snapshot() {
  const now = Date.now();
  const pick = (d) => {
    if (now - lastSeen[d] < 2500 && live[d] > 0) return { bps: live[d], src: 'live' };
    if (d === 'down' && measuring) return { bps: est.down, src: 'measuring' };
    if (est[d]) return { bps: est[d], src: estSrc[d] };
    return { bps: null, src: 'none' };
  };
  return { up: pick('up'), down: pick('down') };
}

function emit() {
  const s = snapshot();
  for (const cb of listeners) cb(s);
}

const TEST_FILE = 'speedtest.bin';
const TEST_MS = 2500;

// Download test. Skipped while a transfer is running (the live figure is shown then).
// The last result is kept for this tab for 10 minutes, so moving between the site's
// pages doesn't download the test file again. Tapping the meter always measures.
const CACHE_KEY = 'file-drop.down';
const CACHE_MS = 10 * 60 * 1000;
function cached() {
  try {
    const v = JSON.parse(globalThis.sessionStorage?.getItem(CACHE_KEY) || 'null');
    return v && Date.now() - v.at < CACHE_MS && v.bps > 0 ? v.bps : null;
  } catch { return null; }
}

export async function measureDownload(force = false, { url = TEST_FILE, fetchImpl = globalThis.fetch } = {}) {
  if (!force) {
    const c = cached();
    if (c) { est.down = c; emit(); return c; }
  }
  if (measuring || typeof fetchImpl !== 'function') return null;
  if (Date.now() - lastSeen.down < 2500) return null;
  if (!force && globalThis.navigator?.connection?.saveData) return null;
  measuring = true;
  emit();
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  let got = 0, t0 = 0, t1 = 0;
  try {
    const target = typeof document !== 'undefined' ? new URL(url, document.baseURI) : new URL(url, 'http://localhost/');
    target.searchParams.set('t', String(Date.now()));
    const res = await fetchImpl(target.href, { cache: 'no-store', signal: ctrl?.signal });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const reader = res.body.getReader();
    const stop = setTimeout(() => ctrl?.abort(), TEST_MS + 1500);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const now = performance.now();
        if (!t0) { t0 = now; continue; } // time from the first chunk, so the wait for the first byte doesn't count
        got += value.byteLength;
        t1 = now;
        if (now - t0 > TEST_MS) { ctrl?.abort(); break; }
      }
    } finally { clearTimeout(stop); }
  } catch { /* aborted or failed: use what arrived */ }
  measuring = false;
  const secs = (t1 - t0) / 1000;
  if (got > 64 * 1024 && secs > 0.05) {
    est.down = (got * 8) / secs;
    try { globalThis.sessionStorage?.setItem(CACHE_KEY, JSON.stringify({ bps: est.down, at: Date.now() })); } catch { /* ignore */ }
  }
  emit();
  return est.down;
}

let tick = 0;
function step() {
  for (const d of ['up', 'down']) {
    const n = bytes[d] - last[d];
    last[d] = bytes[d];
    const bps = n * 8;
    live[d] = live[d] ? live[d] * 0.5 + bps * 0.5 : bps;
    if (Date.now() - lastSeen[d] > 2500) live[d] = 0;
  }
  if (tick++ % 2 === 0) {
    for (const fn of estimators) {
      Promise.resolve().then(fn).then((r) => { if (r?.up) est.up = r.up; }).catch(() => {});
    }
  }
  emit();
}

function start() {
  if (timer || typeof setInterval !== 'function') return;
  timer = setInterval(step, 1000);
  step();
}

export function formatBps(bps) {
  if (bps == null) return null;
  const mb = bps / 1e6;
  if (mb >= 100) return Math.round(mb) + ' Mb/s';
  if (mb >= 1) return mb.toFixed(1) + ' Mb/s';
  return Math.max(1, Math.round(bps / 1e3)) + ' kb/s';
}

// For tests.
export function _reset() { clearInterval(timer); timer = null; tick = 0; measuring = false; for (const d of ['up', 'down']) { bytes[d] = last[d] = live[d] = lastSeen[d] = 0; est[d] = null; } estimators.clear(); listeners.clear(); try { globalThis.sessionStorage?.removeItem(CACHE_KEY); } catch { /* ignore */ } }
export function _step() { step(); }
