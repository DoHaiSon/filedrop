// Moving arrows behind the page while files move: down on the receiving side, up on the
// sending side, both ways when a device does both. They are drawn on a canvas, frame by
// frame, and the transfer rate shows in three ways at once: how fast they move, how long
// their tails are and how many there are. A trickle is a few short, slow arrows; 10 Mb/s
// and up is a dense stream of long, fast streaks. Flat strokes, no gradients. "Down" is the bottom of the screen as held, so the canvas is resized
// whenever the window turns between portrait and landscape.
const FAST = 10e6; // bits per second at which everything reaches its top value
const SLOW_PX = 24; // px per second while a transfer waits for data
const FAST_PX = 900; // px per second at FAST and above
const QUIET = 0.35; // share of the top speed when the system asks for less motion

let canvas = null;
let ctx = null;
let dir = null;
let level = 0; // 0..1, eased toward target
let target = 0;
let raf = 0;
let lastT = 0;
let colors = { down: '#2563eb', up: '#ea580c' }; // receive blue, send orange
let colorAt = 0;
let streaks = [];
let w = 0, hgt = 0, dpr = 1;
let noCanvas = false; // set once if this browser can't draw on a canvas

// 0..1 from a bit rate: square root, so a slow link already moves visibly.
export function levelFor(bps) {
  if (!(bps > 0)) return 0;
  return Math.sqrt(Math.min(1, bps / FAST));
}

// Speed in px per second for a level, for tests and for the drawing below.
export function speedFor(bps, quiet = false) {
  const v = SLOW_PX + (FAST_PX - SLOW_PX) * levelFor(bps);
  return quiet ? v * QUIET : v;
}

const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function size() {
  if (!canvas) return;
  dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  w = globalThis.innerWidth || 0;
  hgt = globalThis.innerHeight || 0;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hgt * dpr);
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function ensureCanvas() {
  if (canvas || noCanvas || typeof document === 'undefined') return !!canvas;
  // jsdom (tests) and very old browsers have no 2D canvas: no arrows there.
  if (globalThis.navigator?.userAgent?.includes('jsdom')) { noCanvas = true; return false; }
  canvas = document.createElement('canvas');
  canvas.className = 'flow-layer';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  ctx = canvas.getContext('2d');
  if (!ctx) { canvas.remove(); canvas = null; noCanvas = true; return false; }
  size();
  globalThis.addEventListener?.('resize', size);
  globalThis.addEventListener?.('orientationchange', () => setTimeout(size, 200));
  return true;
}

function newStreak(y) {
  const up = dir === 'up' || (dir === 'both' && Math.random() < 0.5);
  return { x: 12 + Math.random() * Math.max(1, w - 24), y: y ?? Math.random() * hgt, up, jitter: 0.75 + Math.random() * 0.5 };
}

function wanted() {
  // Fewer arrows on a small phone screen, more on a wide one.
  const base = Math.max(6, Math.round((w * hgt) / 60000));
  return Math.round(base * (0.5 + 1.5 * level));
}

function frame(t) {
  const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
  lastT = t;
  level += (target - level) * Math.min(1, dt * 2.5); // speeds up and slows down smoothly
  if (t - colorAt > 1000) { // follows the theme: receiving arrows blue, sending orange
    colorAt = t;
    const cs = getComputedStyle(document.documentElement);
    colors = { down: cs.getPropertyValue('--recv').trim() || colors.down, up: cs.getPropertyValue('--send').trim() || colors.up };
  }
  const quiet = reduced();
  const v = (SLOW_PX + (FAST_PX - SLOW_PX) * level) * (quiet ? QUIET : 1);
  const tail = 10 + level * (quiet ? 40 : 140); // long tails read as speed
  const n = wanted();
  while (streaks.length < n) streaks.push(newStreak());
  if (streaks.length > n) streaks.length = n;

  ctx.clearRect(0, 0, w, hgt);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.16 + level * 0.1;
  ctx.lineWidth = 2.5;
  for (const s of streaks) {
    const step = v * s.jitter * dt;
    s.y += s.up ? -step : step;
    const len = tail * s.jitter;
    if (s.up ? s.y < -len - 12 : s.y > hgt + len + 12) Object.assign(s, newStreak(s.up ? hgt + 12 : -12));
  }
  for (const up of [false, true]) { // one path per colour
    ctx.strokeStyle = up ? colors.up : colors.down;
    ctx.beginPath();
    for (const s of streaks) {
      if (s.up !== up) continue;
      const len = tail * s.jitter;
      const d = up ? -1 : 1; // the head points the way it moves
      ctx.moveTo(s.x, s.y - d * len);
      ctx.lineTo(s.x, s.y);
      ctx.moveTo(s.x - 7, s.y - d * 7);
      ctx.lineTo(s.x, s.y);
      ctx.lineTo(s.x + 7, s.y - d * 7);
    }
    ctx.stroke();
  }
  raf = requestAnimationFrame(frame);
}

// d: 'up', 'down', 'both' or null. bps: the rate of the moving data.
export function setFlow(d, bps) {
  if (typeof requestAnimationFrame !== 'function') return;
  if (!d) {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastT = 0;
    dir = null;
    streaks = [];
    target = level = 0;
    canvas?.classList.remove('on');
    if (ctx) ctx.clearRect(0, 0, w, hgt);
    return;
  }
  if (!ensureCanvas()) return;
  if (d !== dir) { dir = d; streaks = []; }
  target = levelFor(bps);
  canvas.classList.add('on');
  if (!raf) raf = requestAnimationFrame(frame);
}
