import './ui/style.css';
import { parseReceiverLink } from './id.js';
import { detectLang, setLang, errorText, bind } from './i18n/index.js';
import { buildShell, setRole } from './ui/site.js';
import { runReceiver } from './ui/receiver.js';
import { runSender } from './ui/sender.js';
import { h } from './ui/dom.js';

const PREVIEW = import.meta.env.MODE === 'preview';
const root = document.getElementById('app');

// Only these fragments choose a screen; anything else is left alone.
const isRoute = (hash) => hash === '' || hash === '#' || hash === '#send' || !!parseReceiverLink(hash);

async function route() {
  const hash = location.hash;
  if (hash === '#send') return runSender(root, null);
  const target = parseReceiverLink(hash);
  if (target) return runSender(root, target);
  return runReceiver(root).catch((e) => {
    root.replaceChildren(h('div', { class: 'wrap' }, h('p', { class: 'warn', t: ['err.start', { msg: () => errorText(e) }] })));
  });
}

async function start() {
  await setLang(detectLang());
  buildShell();
  // Every role switch starts fresh: a new receiver page means a new QR and new keys.
  // The preview re-renders instead, because the claude.ai frame may not allow reload.
  window.addEventListener('hashchange', () => {
    if (!isRoute(location.hash)) return;
    if (PREVIEW) { scrollTo(0, 0); route(); } else location.reload();
  });
  if (!globalThis.crypto?.subtle || (!PREVIEW && !globalThis.RTCPeerConnection)) {
    setRole('receiver');
    root.replaceChildren(h('div', { class: 'wrap' }, bind(h('p', { class: 'warn' }), 'err.unsupported')));
    return;
  }
  route();
}

start();
