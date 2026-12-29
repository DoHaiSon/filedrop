import { loadIceServers } from './peer.js';
import { DEMO, useDemoNet } from './net.js';
import './ui/style.css';
import { parseReceiverLink } from './id.js';
import { detectLang, setLang, errorText, bind, t } from './i18n/index.js';
import { snapshot } from './speed.js';
import { buildShell, setRole, onModeChoose } from './ui/site.js';
import { runReceiver } from './ui/receiver.js';
import { runSender } from './ui/sender.js';
import { h } from './ui/dom.js';
import { sharedDeviceId } from './device.js';
import { cleanLeftovers } from './storage.js';

// Save this browser's device id as soon as the page opens, before any tab connects.
sharedDeviceId();
cleanLeftovers();

const root = document.getElementById('app');

// One page for both modes. Each mode is built the first time it is shown and then kept,
// so switching back and forth keeps the QR code, connected devices and transfers running.
const views = { receiver: null, sender: null };
let senderTarget = null;

function view(mode) {
  if (!views[mode]) {
    const el = h('div', { class: 'view', 'data-view': mode });
    root.append(el);
    views[mode] = el;
    const run = mode === 'receiver' ? runReceiver(el) : Promise.resolve(runSender(el, senderTarget));
    Promise.resolve(run).catch((e) => {
      el.replaceChildren(h('div', { class: 'wrap' }, h('p', { class: 'warn', t: ['err.start', { msg: () => errorText(e) }] })));
    });
  }
  return views[mode];
}

function show(mode) {
  const el = view(mode);
  for (const v of Object.values(views)) if (v) v.hidden = v !== el;
  setRole(mode);
}

// A receiver link (from the QR code) opens the sender, connected to that receiver. The
// fragment is then removed, so the address stays the plain page address.
function takeLink() {
  const target = parseReceiverLink(location.hash);
  const legacySend = location.hash === '#send';
  if (target || legacySend) history.replaceState(null, '', location.pathname + location.search);
  if (target) {
    // A new link replaces any earlier sender view. If that view is still sending, ask
    // first: never drop a transfer without the person saying so.
    const sending = ['up', 'both'].includes(snapshot().dir);
    if (views.sender && sending && !confirm(t('confirm.newlink'))) return 'sender';
    views.sender?.dispatchEvent(new Event('fd-close'));
    views.sender?.remove();
    views.sender = null;
    senderTarget = target;
  }
  return target || legacySend ? 'sender' : null;
}

async function start() {
  // The relay check runs in the background: the page draws straight away, and
  // connections use the checked relays once it is done (see src/peer.js).
  if (import.meta.env.VITE_FLOW_PREVIEW === '1') import('./preview/flow-panel.js').then((m) => m.mountFlowPanel());
  if (!DEMO) loadIceServers();
  await Promise.all([setLang(detectLang()), DEMO ? useDemoNet() : null]);
  root.querySelector('.loading')?.remove(); // the placeholder shown until the script runs
  buildShell();
  onModeChoose((mode) => { show(mode); scrollTo({ top: 0, behavior: 'smooth' }); });
  if (!globalThis.crypto?.subtle || (!DEMO && !globalThis.RTCPeerConnection)) {
    setRole('receiver');
    // Every way of sending (same network, direct, relay) runs over WebRTC, and the files are
    // always encrypted, so without either one nothing can be sent. Say which one is missing.
    const why = !globalThis.RTCPeerConnection ? 'err.noWebrtc' : 'err.noSecure';
    root.replaceChildren(h('div', { class: 'wrap' }, bind(h('p', { class: 'warn' }), why)));
    return;
  }
  // A link pasted into the address bar while the page is open.
  window.addEventListener('hashchange', () => { const m = takeLink(); if (m) show(m); });
  show(takeLink() || 'receiver');
}

start();
