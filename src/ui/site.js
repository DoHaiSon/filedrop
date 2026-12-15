// The page around the app: header, the Receive/Send chooser, the sections about the app, footer.
import { LANGUAGES, currentLang, setLang, onLangChange, t, bind } from '../i18n/index.js';
import { currentTheme, toggleTheme, onThemeChange } from '../theme.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { onSpeed, formatBps } from '../speed.js';
import { setFlow } from './flow.js';

let role = 'receiver';
const AUTHOR_NAME = 'Do Hai Son';
const AUTHOR_URL = 'https://dohaison.github.io/';
const REPO_URL = 'https://github.com/DoHaiSon/filedrop';
const DISCLAIMER_URL = REPO_URL + '/blob/master/DISCLAIMER.md';

// In-page links scroll without changing the address, because the address fragment
// is what selects the receiver or the sender.
function langSelect(id) {
  const sel = h('select', { id, class: 'lang', tattr: { 'aria-label': 'lang.label' } },
    LANGUAGES.map(([code, name]) => h('option', { value: code, text: name })));
  sel.value = currentLang();
  sel.addEventListener('change', () => setLang(sel.value, { save: true }));
  onLangChange((l) => { sel.value = l; });
  const chev = icon('chevron', 14);
  chev.classList.add('chev');
  return h('label', { class: 'langwrap' }, icon('globe', 18), sel, chev);
}

// Light/dark toggle: shows the sun in dark mode (tap for light) and the moon in light mode.
function themeToggle() {
  const btn = h('button', { class: 'theme-toggle', type: 'button' });
  const draw = (t) => {
    btn.replaceChildren(icon(t === 'dark' ? 'sun' : 'moon', 18));
    bind(btn, t === 'dark' ? 'theme.toLight' : 'theme.toDark', {}, 'aria-label');
    bind(btn, t === 'dark' ? 'theme.toLight' : 'theme.toDark', {}, 'title');
  };
  btn.addEventListener('click', toggleTheme);
  onThemeChange(draw);
  draw(currentTheme());
  return btn;
}

// Upload and download speed of the transfer under way. It sits in the header only while
// files are moving and slides away a few seconds after they stop (see src/speed.js).
function speedMeter() {
  const row = (dir) => {
    const val = h('span', { class: 'sp-val', text: '—' });
    const el = h('span', { class: 'sp sp-' + dir }, h('span', { class: 'sp-ico' }, icon(dir, 14)), val);
    return { el, val };
  };
  const down = row('down'), up = row('up');
  const box = h('span', { class: 'speed', role: 'status', tattr: { 'aria-label': 'speed.label', title: 'speed.live' } },
    h('span', { class: 'sp-dot', 'aria-hidden': 'true' }), h('span', { class: 'sp-rows' }, down.el, up.el));
  box.hidden = true;
  const show = (r, part, dirKey) => {
    r.val.textContent = formatBps(part.bps) ?? '—';
    r.el.dataset.src = part.src;
    r.el.title = t(dirKey);
  };
  let lastS = null, hideTimer = null;
  const render = (s) => {
    lastS = s;
    // Arrows drift across the background while files move: down when receiving, up when sending.
    if (s.dir) document.body.dataset.xfer = s.dir; else delete document.body.dataset.xfer;
    setFlow(s.dir, s.dir === 'up' ? s.up.bps : s.dir === 'down' ? s.down.bps : Math.max(s.up.bps || 0, s.down.bps || 0));
    show(down, s.down, 'speed.down');
    show(up, s.up, 'speed.up');
    if (s.active) {
      clearTimeout(hideTimer); hideTimer = null;
      if (box.hidden) { box.hidden = false; box.classList.remove('leaving'); }
    } else if (!box.hidden && !hideTimer) {
      box.classList.add('leaving');
      hideTimer = setTimeout(() => { box.hidden = true; box.classList.remove('leaving'); hideTimer = null; }, 250);
    }
  };
  onSpeed(render);
  onLangChange(() => lastS && render(lastS));
  return box;
}

function toTop(e) { e.preventDefault(); globalThis.scrollTo?.({ top: 0, behavior: 'smooth' }); }

const PAGES = [['how', 'how.html', 'nav.how'], ['about', 'about.html', 'nav.about']];

// page: 'home' (the app itself) or one of the info pages. Each is its own HTML file.
export function buildShell(page = 'home') {
  const home = page === 'home';
  const header = document.getElementById('site-header');
  header.replaceChildren(h('div', { class: 'wrap bar-inner' },
    h('a', { href: './', class: 'brand', 'aria-label': 'File Drop', onclick: home ? toTop : null }, h('span', { class: 'logo' }, icon('zap', 18)), h('span', { text: 'File Drop' })),
    h('nav', { class: 'mainnav' },
      PAGES.map(([id, href, key]) => h('a', { href, class: 'navlink' + (id === page ? ' active' : ''), 'aria-current': id === page ? 'page' : null, t: key }))),
    speedMeter(),
    themeToggle(),
    langSelect('lang-top'),
  ));

  const info = document.getElementById('info');
  if (info && !home) info.replaceChildren(infoPage(page));

  // Footer: one line with the name, author, licence and source, then the disclaimer.
  // One line: the brand, three links that look like buttons (so they read as
  // clickable), and an arrow that takes you back to the top.
  const footLink = (href, ic, label, rel) => h('a', { href, rel: rel ? rel + ' noopener' : 'noopener', target: '_blank', class: 'foot-link' }, icon(ic, 15), label);
  document.getElementById('site-footer').replaceChildren(h('div', { class: 'wrap foot' },
    h('div', { class: 'foot-line' },
      h('a', { href: './', class: 'brand small', onclick: home ? toTop : null }, h('span', { class: 'logo' }, icon('zap', 14)), h('span', { text: 'File Drop' })),
      h('nav', { class: 'foot-links' },
        footLink(AUTHOR_URL, 'copyright', h('span', { text: '2026 ' + AUTHOR_NAME }), 'author'),
        footLink(REPO_URL, 'github', h('span', { t: 'footer.source' })),
        footLink(DISCLAIMER_URL, 'scale', h('span', { t: 'footer.disclaimer' }))),
      h('a', {
        href: '#site-header', class: 'foot-top', tattr: { 'aria-label': 'footer.top', title: 'footer.top' },
        onclick: (e) => { e.preventDefault(); document.getElementById('site-header')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
      }, icon('up', 18)))));

  onLangChange(updateTitle);
}

// The pages about the app. How it works holds the steps, the features, security and
// the FAQ, About says what the project is and how to reach the author.
function infoPage(page) {
  const cta = h('p', { class: 'page-cta' }, h('a', { href: './', class: 'btn primary' }, icon('zap', 18), h('span', { t: 'page.cta' })));
  if (page === 'about') return h('section', { class: 'section' }, h('div', { class: 'wrap narrow about' },
    h('span', { class: 'bigicon' }, icon('zap', 32)),
    h('h1', { class: 'page-title', t: 'about.title' }),
    [1, 2, 3].map((i) => h('p', { class: 'about-text', t: `about.${i}` })),
    h('div', { class: 'card contact' },
      h('h2', { t: 'about.contact.t' }),
      h('p', { t: 'about.contact.d' }),
      h('p', { class: 'contact-links' },
        h('a', { href: AUTHOR_URL, rel: 'author noopener', target: '_blank', class: 'btn primary' }, icon('globe', 18), h('span', { t: 'about.contact.btn' })),
        h('a', { href: REPO_URL, rel: 'noopener', target: '_blank', class: 'btn' }, icon('github', 18), h('span', { t: 'about.source.btn' })))),
    cta));
  return h('div', {},
    h('section', { class: 'section' }, h('div', { class: 'wrap' },
      h('h1', { class: 'page-title', t: 'how.title' }),
      h('ol', { class: 'steps' }, [1, 2, 3].map((i) => h('li', { class: 'step' },
        h('span', { class: 'num', text: String(i) }),
        h('h3', { t: `how.${i}.t` }), h('p', { t: `how.${i}.d` })))))),
    h('section', { class: 'section alt' }, h('div', { class: 'wrap' },
      h('h2', { t: 'feat.title' }),
      h('div', { class: 'features' }, [['direct', 'zap'], ['enc', 'lock'], ['size', 'infinity'], ['multi', 'users'], ['private', 'noaccount'], ['any', 'devices']]
        .map(([k, ic]) => h('div', { class: 'feature' }, h('span', { class: 'ficon' }, icon(ic, 22)), h('h3', { t: `feat.${k}.t` }), h('p', { t: `feat.${k}.d` })))))),
    h('section', { class: 'section', id: 'security' }, h('div', { class: 'wrap two' },
      h('div', {}, h('span', { class: 'bigicon' }, icon('shield', 32)), h('h2', { t: 'sec.title' })),
      h('ul', { class: 'checks' }, [1, 2, 3, 4, 5].map((i) => h('li', {}, icon('check', 18), h('span', { t: `sec.${i}` })))))),
    h('section', { class: 'section alt', id: 'faq' }, h('div', { class: 'wrap narrow' },
      h('h2', { t: 'faq.title' }),
      [1, 2, 3, 4, 5, 6].map((i) => h('details', { class: 'qa' }, h('summary', { t: `faq.${i}.q` }), h('p', { t: `faq.${i}.a` }))),
      cta)));
}

function updateTitle() {
  document.title = 'File Drop';
  const m = document.querySelector('meta[name="description"]');
  if (m) m.setAttribute('content', t('meta.description'));
}

const TOUR_KEY = 'file-drop.tour-3';
const DEMO = typeof location !== 'undefined' && (new URLSearchParams(location.search).has('demo') || import.meta.env.VITE_FLOW_PREVIEW === '1' || import.meta.env.VITE_DEMO === '1');
// The ?demo page always shows the guide, so a recording starts the way a first visit does.
let tourClosed = false; // pressed Got it on this page (the demo forgets it on reload)
function tourDone() { if (tourClosed) return true; if (DEMO) return false; try { return globalThis.localStorage?.getItem(TOUR_KEY) === '1'; } catch { return true; } }
function markTourDone() { tourClosed = true; try { globalThis.localStorage?.setItem(TOUR_KEY, '1'); } catch { /* ignore */ } }

// The page switches modes in place (no reload, no change of address); main.js says how.
let chooseMode = () => {};
export function onModeChoose(fn) { chooseMode = fn; }

function modeTile(kind, active) {
  const recv = kind === 'receiver';
  return h('button', {
    type: 'button',
    class: 'mode ' + (recv ? 'mode-recv' : 'mode-send') + (active ? ' active' : ''),
    'aria-pressed': active ? 'true' : 'false',
    onclick: () => { if (!active) chooseMode(kind); },
  },
  h('span', { class: 'mode-icon' }, icon(recv ? 'receive' : 'send', 26)),
  h('span', { class: 'mode-text' },
    h('strong', { class: 'mode-title', t: recv ? 'nav.receive' : 'nav.send' }),
    h('span', { class: 'mode-desc', t: recv ? 'mode.receive.d' : 'mode.send.d' })),
  active ? h('span', { class: 'mode-here' }, icon('check', 14), h('span', { t: 'mode.here' })) : null,
  // Switching modes never stops a transfer: the other mode keeps running, and its tile
  // shows that it is still busy so the way back is obvious.
  h('span', { class: 'mode-busy', 'aria-hidden': active ? 'true' : null }, h('span', { class: 'mode-busy-dot' }), h('span', { t: recv ? 'mode.busy.recv' : 'mode.busy.send' })));
}

// A first-visit guide: a pointer moves between the two choices and "taps" each one,
// with a short note under them. Only Got it closes it, and then it never shows again
// in this browser.
function tour(bar) {
  const close = () => { markTourDone(); bar.classList.remove('touring'); guide.remove(); bubble.remove(); };
  const guide = h('div', { class: 'tour-pointer', 'aria-hidden': 'true' }, h('span', { class: 'ripple' }), icon('pointer', 30));
  const bubble = h('div', { class: 'tour', role: 'note' },
    h('strong', { t: 'tour.title' }),
    h('p', { t: 'tour.text' }),
    h('button', { class: 'btn primary small-btn', type: 'button', t: 'tour.ok', onclick: close }));
  bar.classList.add('touring');
  bar.querySelector('.modes').append(guide);
  bar.querySelector('.wrap').append(bubble);
  animateGuide(guide);
}

// The pointer is driven by the Web Animations API, so it moves on every device,
// including ones set to reduce motion (the stylesheet stops CSS animations there).
function animateGuide(guide) {
  if (typeof guide.animate !== 'function') return;
  const loop = { duration: 4200, iterations: Infinity, easing: 'linear' };
  const ease = 'cubic-bezier(.45,0,.25,1)';
  guide.animate([
    { left: '45%', top: '115%', opacity: 0, easing: ease, offset: 0 },
    { left: '24%', top: '52%', opacity: 1, easing: ease, offset: 0.16 },
    { left: '24%', top: '52%', opacity: 1, easing: ease, offset: 0.42 },
    { left: '74%', top: '52%', opacity: 1, easing: ease, offset: 0.58 },
    { left: '74%', top: '52%', opacity: 1, easing: ease, offset: 0.86 },
    { left: '45%', top: '115%', opacity: 0, offset: 1 },
  ], loop);
  const press = [
    { transform: 'translate(0,0) scale(1)', offset: 0 },
    { transform: 'translate(0,0) scale(1)', offset: 0.22 },
    { transform: 'translate(2px,3px) scale(.82)', offset: 0.27 },
    { transform: 'translate(0,0) scale(1)', offset: 0.33 },
    { transform: 'translate(0,0) scale(1)', offset: 0.64 },
    { transform: 'translate(2px,3px) scale(.82)', offset: 0.69 },
    { transform: 'translate(0,0) scale(1)', offset: 0.75 },
    { transform: 'translate(0,0) scale(1)', offset: 1 },
  ];
  guide.querySelector('.icon')?.animate(press, loop);
  guide.querySelector('.ripple')?.animate([
    { opacity: 0, transform: 'scale(.3)', offset: 0 },
    { opacity: 0, transform: 'scale(.3)', offset: 0.26 },
    { opacity: 0.8, transform: 'scale(.4)', offset: 0.27 },
    { opacity: 0, transform: 'scale(2)', offset: 0.4 },
    { opacity: 0, transform: 'scale(.3)', offset: 0.68 },
    { opacity: 0.8, transform: 'scale(.4)', offset: 0.69 },
    { opacity: 0, transform: 'scale(2)', offset: 0.82 },
    { opacity: 0, transform: 'scale(.3)', offset: 1 },
  ], loop);
}

// The Receive/Send chooser at the top of every screen: which side this device is on.
export function setRole(next) {
  role = next;
  document.documentElement.dataset.role = next;
  const bar = document.getElementById('role');
  bar.className = 'modebar';
  // The top of the app: the title and four facts, then the Receive/Send choice right
  // under it, then the mode's own workspace in <main>.
  bar.replaceChildren(h('div', { class: 'wrap intro' },
    h('h1', { class: 'intro-title', t: 'r.hero.title' }),
    h('ul', { class: 'chips' }, [['lock', 'chip.e2e'], ['noaccount', 'chip.noacc'], ['infinity', 'chip.nolimit'], ['users', 'chip.multi']]
      .map(([ic, k]) => h('li', { class: 'chip' }, icon(ic, 16), h('span', { t: k })))),
    h('nav', { class: 'modes', tattr: { 'aria-label': 'mode.label' } }, modeTile('receiver', next === 'receiver'), modeTile('sender', next === 'sender'))));
  if (!tourDone()) tour(bar);
  updateTitle();
}
