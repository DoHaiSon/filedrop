// Motion behind the page while files move: down on the receiving side, up on the sending
// side, both ways when a device does both. It is drawn on a canvas, frame by frame, so it
// moves on every device, and it follows the real transfer rate: slow while data trickles
// in, at its fastest from 10 Mb/s up. Flat strokes in the direction's colour (receiving
// blue, sending orange), no gradients. "Down" is the bottom of the screen as held, so the
// canvas is resized whenever the window turns between portrait and landscape.
//
// Several looks are kept side by side so they can be compared on a preview page:
//   dots    the page's own dot grid flows, and the dots stretch into dashes as it speeds up
//   chevron the earlier arrow pattern, with extra chevrons trailing each arrow as it speeds up
//   arrows  the earlier arrow pattern as it was
//   streaks long streaks, more and longer with speed
const FAST = 10e6; // bits per second at which everything reaches its top value
const QUIET = 0.35; // share of the top speed when the system asks for less motion
export const STYLES = ['dots', 'chevron', 'arrows', 'streaks'];
let style = 'streaks'; // the live look until a new one is chosen on the preview page

// px per second at level 0 and at level 1, per look.
const RANGE = { dots: [14, 320], chevron: [14, 280], arrows: [10, 150], streaks: [24, 900] };

let canvas = null;
let ctx = null;
let dir = null;
let level = 0; // 0..1, eased toward target
let target = 0;
let raf = 0;
let lastT = 0;
let off = 0; // how far the pattern has moved, in px
let colors = { down: '#0060df', up: '#e35d0b' };
let colorAt = 0;
let streaks = [];
let w = 0, hgt = 0, dpr = 1;
let noCanvas = false; // set once if this browser can't draw on a canvas
let forceQuiet = null; // the preview page can try the reduced-motion look

// 0..1 from a bit rate: square root, so a slow link already moves visibly.
export function levelFor(bps) {
  if (!(bps > 0)) return 0;
  return Math.sqrt(Math.min(1, bps / FAST));
}

// Speed in px per second for a rate, for tests and for the drawing below.
export function speedFor(bps, quiet = false, look = style) {
  const [lo, hi] = RANGE[look] || RANGE.dots;
  const v = lo + (hi - lo) * levelFor(bps);
  return quiet ? v * QUIET : v;
}

export function setFlowStyle(s) { if (STYLES.includes(s) && s !== style) { style = s; streaks = []; off = 0; } }
export function flowStyle() { return style; }
export function setFlowQuiet(q) { forceQuiet = q; }

const reduced = () => forceQuiet ?? !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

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
  // jsdom (tests) and very old browsers have no 2D canvas: nothing is drawn there.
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

const mod = (a, n) => ((a % n) + n) % n;
// For "both", alternate columns go each way; otherwise every column goes the one way.
const colUp = (i) => dir === 'up' || (dir === 'both' && i % 2 === 1);

// The page's dot grid (22 px, see body::before) flows. At rest each dot sits on a page dot.
// With speed it stretches into a dash, so a fast transfer reads as lines rushing past.
function drawDots(quiet) {
  const S = 22;
  const len = quiet ? 1 + level * 6 : 1 + level * 15; // dash length behind the dot
  ctx.lineWidth = 2.6;
  ctx.globalAlpha = 0.3 + level * 0.12;
  for (const up of [false, true]) {
    ctx.strokeStyle = up ? colors.up : colors.down;
    ctx.beginPath();
    for (let i = 0, x = S / 2; x < w + S; i++, x += S) {
      if (colUp(i) !== up) continue;
      const shift = mod(up ? -off : off, S);
      for (let y = S / 2 - S + shift; y < hgt + S; y += S) {
        ctx.moveTo(x, up ? y + len : y - len);
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
}

// One chevron with its tip at (x, y), pointing down (d = 1) or up (d = -1).
function chev(x, y, d, s = 8) {
  ctx.moveTo(x - s, y - d * s);
  ctx.lineTo(x, y);
  ctx.lineTo(x + s, y - d * s);
}

// The earlier pattern: two chevrons per 96 px tile. With trail, more chevrons follow each
// one as the rate climbs, like a fast-forward sign.
function drawTile(trail, quiet) {
  const T = 96;
  const tips = [[26, 38], [70, 86]];
  ctx.lineWidth = 2.5;
  const echoes = trail ? [1, Math.min(1, level * 2), Math.max(0, level * 2 - 1)] : [1];
  const gap = 9;
  for (const up of [false, true]) {
    ctx.strokeStyle = up ? colors.up : colors.down;
    const d = up ? -1 : 1;
    echoes.forEach((a, k) => {
      if (a <= 0.02) return;
      ctx.globalAlpha = (trail ? 0.26 : 0.16) * (quiet ? 0.8 : 1) * (k ? a * 0.6 : 1);
      ctx.beginPath();
      let i = 0;
      for (let tx = 0; tx < w + T; tx += T, i++) {
        if (colUp(i) !== up) continue;
        const shift = mod(up ? -off : off, T);
        for (let ty = -T + shift; ty < hgt + T; ty += T) {
          for (const [cx, cy] of tips) {
            const y = up ? ty + (T - cy) : ty + cy;
            chev(tx + cx, y - d * k * gap, d);
          }
        }
      }
      ctx.stroke();
    });
  }
}

function newStreak(y) {
  const up = dir === 'up' || (dir === 'both' && Math.random() < 0.5);
  return { x: 12 + Math.random() * Math.max(1, w - 24), y: y ?? Math.random() * hgt, up, jitter: 0.75 + Math.random() * 0.5 };
}

function drawStreaks(v, dt, quiet) {
  const tail = 10 + level * (quiet ? 40 : 140);
  const n = Math.round(Math.max(6, Math.round((w * hgt) / 60000)) * (0.5 + 1.5 * level));
  while (streaks.length < n) streaks.push(newStreak());
  if (streaks.length > n) streaks.length = n;
  ctx.globalAlpha = 0.16 + level * 0.1;
  ctx.lineWidth = 2.5;
  for (const s of streaks) {
    const step = v * s.jitter * dt;
    s.y += s.up ? -step : step;
    const len = tail * s.jitter;
    if (s.up ? s.y < -len - 12 : s.y > hgt + len + 12) Object.assign(s, newStreak(s.up ? hgt + 12 : -12));
  }
  for (const up of [false, true]) {
    ctx.strokeStyle = up ? colors.up : colors.down;
    ctx.beginPath();
    for (const s of streaks) {
      if (s.up !== up) continue;
      const len = tail * s.jitter;
      const d = up ? -1 : 1;
      ctx.moveTo(s.x, s.y - d * len);
      ctx.lineTo(s.x, s.y);
      chev(s.x, s.y, d, 7);
    }
    ctx.stroke();
  }
}

function frame(t) {
  const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
  lastT = t;
  level += (target - level) * Math.min(1, dt * 2.5); // speeds up and slows down smoothly
  if (t - colorAt > 1000) { // follows the theme
    colorAt = t;
    const cs = getComputedStyle(document.documentElement);
    colors = { down: cs.getPropertyValue('--recv').trim() || colors.down, up: cs.getPropertyValue('--send').trim() || colors.up };
  }
  const quiet = reduced();
  const [lo, hi] = RANGE[style];
  const v = (lo + (hi - lo) * level) * (quiet ? QUIET : 1);
  off = (off + v * dt) % (22 * 96 * 10);
  ctx.clearRect(0, 0, w, hgt);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (style === 'dots') drawDots(quiet);
  else if (style === 'chevron') drawTile(true, quiet);
  else if (style === 'arrows') drawTile(false, quiet);
  else drawStreaks(v, dt, quiet);
  ctx.globalAlpha = 1;
  raf = requestAnimationFrame(frame);
}

// The preview page drives the motion by hand. While it does, the real transfers don't.
let manual = false;
export function setFlowManual(on) { manual = on; }

// d: 'up', 'down', 'both' or null. bps: the rate of the moving data.
export function setFlow(d, bps, from = 'page') {
  if (typeof requestAnimationFrame !== 'function') return;
  if (manual && from !== 'preview') return;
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
