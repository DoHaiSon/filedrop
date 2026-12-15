// Network speed shown in the header. Nothing extra is downloaded or uploaded to measure it:
// - during a transfer: the real bytes going out (upload) and coming in (download) per second;
// - while connected but idle: WebRTC's own estimate of the outgoing bandwidth;
// - otherwise: download speed from how fast this page's own files arrived (Resource Timing),
//   or the browser's estimate (navigator.connection.downlink) where it has one.
const listeners = new Set();
const bytes = { up: 0, down: 0 };
const last = { up: 0, down: 0 };
const live = { up: 0, down: 0 };      // bits per second, smoothed
const lastSeen = { up: 0, down: 0 };  // time the last bytes moved
const est = { up: null, down: null }; // bits per second, or null
const estimators = new Set();
let timer = null;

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
  const pick = (d) => (now - lastSeen[d] < 2500 && live[d] > 0 ? { bps: live[d], src: 'live' } : est[d] ? { bps: est[d], src: 'est' } : { bps: null, src: 'none' });
  return { up: pick('up'), down: pick('down') };
}

function pageDownload() {
  try {
    const entries = performance.getEntriesByType?.('resource') || [];
    let best = null;
    for (const e of entries) {
      const ms = e.responseEnd - e.responseStart;
      if (e.transferSize > 20000 && ms > 5) {
        const bps = (e.transferSize * 8) / (ms / 1000);
        if (!best || e.transferSize > best.size) best = { size: e.transferSize, bps };
      }
    }
    if (best) return best.bps;
  } catch { /* no Resource Timing */ }
  const c = globalThis.navigator?.connection;
  return c?.downlink ? c.downlink * 1e6 : null;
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
    if (est.down == null || tick % 10 === 1) est.down = pageDownload() ?? est.down;
    for (const fn of estimators) {
      Promise.resolve().then(fn).then((r) => { if (r?.up) est.up = r.up; if (r?.down) est.down = r.down; }).catch(() => {});
    }
  }
  const s = snapshot();
  for (const cb of listeners) cb(s);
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
export function _reset() { clearInterval(timer); timer = null; tick = 0; for (const d of ['up', 'down']) { bytes[d] = last[d] = live[d] = lastSeen[d] = 0; est[d] = null; } estimators.clear(); listeners.clear(); }
export function _step() { step(); }
