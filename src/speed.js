// Transfer speed shown in the header while files are moving.
// Only the real bytes of a transfer are counted: the page sends and downloads nothing
// extra to measure the network. The meter stays up for as long as a transfer is under way,
// even when a slow relay delivers data in bursts, and hides once the last file is done.
const listeners = new Set();
const bytes = { up: 0, down: 0 };
const last = { up: 0, down: 0 };
const live = { up: 0, down: 0 };      // bits per second, smoothed
const lastSeen = { up: 0, down: 0 };  // time the last bytes moved
const IDLE_MS = 3000;
let timer = null;
let busy = 0; // transfers under way on this page
const busyDir = { up: 0, down: 0 };

// Call when a transfer starts: 'up' when sending, 'down' when receiving.
// Returns a function to call (once) when it ends.
export function beginTransfer(dir = 'down') {
  busy++;
  busyDir[dir]++;
  start();
  emit();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    busy = Math.max(0, busy - 1);
    busyDir[dir] = Math.max(0, busyDir[dir] - 1);
    emit();
  };
}

export function countBytes(dir, n) {
  bytes[dir] += n;
  lastSeen[dir] = Date.now();
  // Handshakes and keep-alive pings also pass through here. They are counted,
  // but only a file transfer shows the meter.
  if (busy > 0) start();
}

export function onSpeed(cb) {
  listeners.add(cb);
  cb(snapshot());
  return () => listeners.delete(cb);
}

export function snapshot() {
  const pick = (d) => (busy > 0 ? { bps: live[d], src: 'live' } : { bps: null, src: 'none' });
  // Which way files are moving, for the background animation.
  const dir = busyDir.up && busyDir.down ? 'both' : busyDir.up ? 'up' : busyDir.down ? 'down' : null;
  return { active: busy > 0, dir, up: pick('up'), down: pick('down') };
}

function emit() {
  const s = snapshot();
  for (const cb of listeners) cb(s);
}

function step() {
  for (const d of ['up', 'down']) {
    const bps = (bytes[d] - last[d]) * 8;
    last[d] = bytes[d];
    live[d] = live[d] ? live[d] * 0.5 + bps * 0.5 : bps;
    if (Date.now() - lastSeen[d] > IDLE_MS) live[d] = 0;
  }
  emit();
  // Stop ticking once the transfer is over: an idle page does no work for the meter.
  if (!snapshot().active) { clearInterval(timer); timer = null; }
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
  return Math.max(0, Math.round(bps / 1e3)) + ' kb/s';
}

// For tests.
export function _reset() { clearInterval(timer); timer = null; for (const d of ['up', 'down']) { bytes[d] = last[d] = live[d] = lastSeen[d] = 0; } busy = 0; busyDir.up = busyDir.down = 0; listeners.clear(); }
export function _step() { step(); }
