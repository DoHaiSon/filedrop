// The arrows in the background while files move. They are moved from script, frame by
// frame, so they move on every device (a CSS animation stops when the system asks for
// less motion), and their speed follows the real transfer rate: slow when the data
// trickles in, fastest from 10 Mb/s up.
const TILE = 96; // px, the size of one arrow tile (see body::after in style.css)
const MIN = 10; // px per second while a transfer is waiting for data
const MAX = 150; // px per second at FAST and above
const FAST = 10e6; // bits per second

let target = 0;
let speed = 0;
let offset = 0;
let raf = 0;
let lastT = 0;

export function speedFor(bps) {
  if (!(bps > 0)) return MIN;
  return MIN + (MAX - MIN) * Math.sqrt(Math.min(1, bps / FAST));
}

function frame(t) {
  const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
  lastT = t;
  speed += (target - speed) * Math.min(1, dt * 3); // ease toward the new rate
  offset = (offset + speed * dt) % TILE;
  document.body.style.setProperty('--flow-y', offset.toFixed(1) + 'px');
  raf = requestAnimationFrame(frame);
}

// dir: 'up', 'down', 'both' or null. bps: the rate of the moving data.
export function setFlow(dir, bps) {
  if (typeof requestAnimationFrame !== 'function') return;
  if (!dir) {
    cancelAnimationFrame(raf);
    raf = 0;
    lastT = 0;
    speed = 0;
    return;
  }
  target = speedFor(bps);
  if (!raf) { speed = target; raf = requestAnimationFrame(frame); }
}
