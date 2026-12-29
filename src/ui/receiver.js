import QRCode from 'qrcode';
import { newSessionId, buildReceiverLink } from '../id.js';
import { keyHash } from '../crypto.js';
import { ReceiverSession } from '../transfer.js';
import { net } from '../net.js';
import { routePill } from './route.js';
import { diagPanel } from './diag.js';
import { canStreamToDisk, openSink, triggerDownload, saveReceived, isIOS, cleanLeftovers } from '../storage.js';
import { deviceName, formatBytes, formatCode } from '../device.js';
import { bind, errorText, setText } from '../i18n/index.js';
import { h, progressBar, copyText } from './dom.js';
import { icon } from './icons.js';
import { setRole } from './site.js';
import { createZip } from '../zip.js';

const MAX_LISTED = 50;

function status(state, key) {
  return h('p', { class: 'status', 'data-state': state, role: 'status' }, h('span', { class: 'dot' }), h('span', { t: key }));
}
function setStatus(el, state, key) { el.dataset.state = state; bind(el.lastChild, key); }

export async function runReceiver(root) {
  setRole('receiver');
  const sessionId = newSessionId();
  const identity = await net.receiverKeys();
  const base = location.href.split('#')[0];
  const link = buildReceiverLink(base, sessionId, await keyHash(identity.pub));

  const qr = h('div', { class: 'qr', role: 'img', tattr: { 'aria-label': 'r.card.title' } });
  qr.innerHTML = await QRCode.toString(link, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#000000', light: '#ffffff' } }); // our own generated SVG
  const linkInput = h('input', { class: 'link', readonly: true, value: link, tattr: { 'aria-label': 'r.link.label' }, onfocus: (e) => e.target.select() });
  const copyLabel = h('span', { t: 'r.copy' });
  const copyBtn = h('button', { class: 'btn primary', type: 'button' }, icon('copy', 18), copyLabel);
  copyBtn.addEventListener('click', () => copyText(link, copyLabel));
  const stat = status('busy', 'r.status.connecting');

  cleanLeftovers();

  const senders = h('div', { class: 'senders' });
  const empty = h('div', { class: 'empty' }, icon('devices', 28), h('p', { t: 'r.empty' }));

  root.replaceChildren(
    h('section', { class: 'wrap workspace' },
      h('div', { class: 'card qrcard' },
        h('h2', { class: 'card-title' }, icon('qr', 20), h('span', { t: 'r.card.title' })),
        h('div', { class: 'qrbox' }, qr),
        stat,
        h('div', { class: 'linkrow' }, linkInput, copyBtn),
        h('p', { class: 'muted small', t: 'r.qrnote' }),
      ),
      h('div', { class: 'stack' },
        h('div', { class: 'card devices' }, h('h2', { class: 'card-title' }, icon('devices', 20), h('span', { t: 'r.devices' })), empty, senders),
      ),
    ),
    diagPanel(),
  );

  const dialogQueue = [];
  let dialogOpen = false;
  let active = 0;
  window.addEventListener('beforeunload', (e) => { if (active > 0) { e.preventDefault(); e.returnValue = ''; } });

  const showNext = () => {
    if (dialogOpen || !dialogQueue.length) return;
    dialogOpen = true;
    const { offer, session, card } = dialogQueue.shift();
    const dlg = h('dialog', { class: 'confirm' });
    const list = h('ul', { class: 'files' }, offer.files.slice(0, MAX_LISTED).map((f) => fileRow(f.name, formatBytes(f.size))));
    if (offer.files.length > MAX_LISTED) list.append(h('li', { class: 'more', t: ['dlg.more', { n: offer.files.length - MAX_LISTED }] }));
    const close = async (accept) => {
      dlg.close();
      dlg.remove();
      dialogOpen = false;
      if (session.closed) { showNext(); return; }
      if (accept) {
        card.expect(offer);
        await session.accept(offer.batch, openSink);
      } else {
        await session.reject(offer.batch);
        card.note('card.rejected');
      }
      showNext();
    };
    dlg.append(
      h('div', { class: 'dlg-head' }, h('span', { class: 'role-dot' }, icon('receive', 20)),
        h('h2', { t: ['dlg.title', { name: offer.peerName || '?' }] })),
      h('div', { class: 'codebox' }, h('span', { class: 'muted small', t: 'dlg.code' }), h('strong', { class: 'code', text: formatCode(offer.code) }),
        h('span', { class: 'muted small', t: 'dlg.codehint' })),
      h('p', { class: 'summary', t: ['dlg.summary', { n: offer.files.length, size: () => formatBytes(offer.total) }] }),
      list,
      ...(offer.big ? [h('p', { class: 'warn' }, icon('alert', 18), h('span', { t: 'dlg.big' }))] : []),
      ...(offer.big && !canStreamToDisk() ? [h('p', { class: 'warn' }, icon('alert', 18), h('span', { t: 'dlg.bigmem' }))] : []),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', t: 'dlg.decline', onclick: () => close(false) }),
        h('button', { class: 'btn primary', type: 'button', t: 'dlg.accept', onclick: () => close(true) }),
      ),
    );
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(dlg);
    dlg.showModal();
  };

  const sessions = new Set();
  // Cards by the sender's device tag: when the same browser scans again, its new
  // connection takes over the card it had, instead of showing as a second device.
  const byDevice = new Map();
  window.addEventListener('pagehide', () => { for (const s of sessions) s.leave(); });
  const onChannel = (channel) => {
    const session = new ReceiverSession(channel, { identity, name: deviceName() });
    sessions.add(session);
    let card = senderCard();
    card.session = session; card.busy = 0;
    empty.hidden = true;
    senders.prepend(card.el);
    const mine = () => card.session === session;
    session.on('ready', ({ code, peerName, peerDevice }) => {
      const old = peerDevice && byDevice.get(peerDevice);
      if (old && old !== card && old.busy === 0) {
        // Same browser as an earlier card that is idle or gone: reuse that card.
        const prev = old.session;
        card.el.remove();
        card = old;
        card.session = session; card.busy = 0;
        card.revive();
        senders.prepend(card.el);
        if (prev && prev !== session && !prev.closed) prev.leave();
      }
      if (peerDevice) byDevice.set(peerDevice, card);
      card.ready(peerName, code);
      channel.route?.().then((r) => r && mine() && card.route(r));
    });
    session.on('offer', (offer) => { dialogQueue.push({ offer, session, card }); showNext(); });
    session.on('fileStart', ({ file }) => { active++; card.busy++; card.start(file); });
    session.on('progress', ({ file, bytes }) => card.progress(file, bytes));
    session.on('fileDone', (d) => { active = Math.max(0, active - 1); card.busy = Math.max(0, card.busy - 1); card.done(d); });
    session.on('error', (e) => { if (mine()) card.note('card.error', { msg: () => errorText(e) }); });
    session.on('closed', () => { sessions.delete(session); if (mine()) card.closed(); });
    session.start().catch((e) => session.fail(e));
  };

  net.startReceiver(sessionId, {
    onChannel,
    onStatus: (s, e) => {
      if (s === 'online') setStatus(stat, 'ok', 'r.status.ready');
      else if (s === 'reconnecting') setStatus(stat, 'busy', 'r.status.reconnecting');
      else if (s === 'error') {
        if (e?.type === 'peer-unavailable') return;
        setStatus(stat, 'bad', e?.type === 'unavailable-id' ? 'r.status.taken' : 'r.status.error');
      }
    },
  });
}

function fileRow(name, size, cls = '') {
  return h('li', { class: cls }, icon('file', 16), h('span', { class: 'name', text: name }), h('span', { class: 'size', text: size }));
}

function senderCard() {
  const title = h('h3', { t: 'card.connecting' });
  const code = h('span', { class: 'badge codebadge', hidden: true });
  const current = h('p', { class: 'current' });
  const bar = progressBar();
  const amount = h('span', { class: 'amount' });
  const prog = h('div', { class: 'prog', hidden: true }, bar, amount);
  const files = h('ul', { class: 'files' });
  const dlAllLabel = h('span', { t: 'card.downloadAll' });
  const dlAll = h('button', { type: 'button', class: 'btn dl-all', hidden: true }, icon('download', 16), dlAllLabel);
  const notes = h('p', { class: 'muted small', hidden: true });
  const received = [];
  let cachedZip = null;
  dlAll.addEventListener('click', async () => {
    if (!received.length) return;
    if (cachedZip && cachedZip.count === received.length) {
      await saveReceived(cachedZip.result);
      return;
    }
    dlAll.disabled = true;
    bind(dlAllLabel, 'card.zipping');
    try {
      const { result } = await createZip(received.map((r) => ({ path: r.name, blob: r.blob })), { name: 'filedrop-files.zip' });
      cachedZip?.result?.dispose?.();
      cachedZip = { count: received.length, result };
      await saveReceived(result);
    } catch (e) {
      notes.hidden = false;
      bind(notes, 'card.error', { msg: () => errorText(e) });
    } finally {
      bind(dlAllLabel, 'card.downloadAll');
      dlAll.disabled = false;
    }
  });
  const el = h('article', { class: 'sender' },
    h('div', { class: 'sender-head' }, h('span', { class: 'avatar' }, icon('devices', 18)), title, code),
    current, prog, files, dlAll, notes);
  const route = h('div', { class: 'sender-route' });
  return {
    el,
    ready(name, c) {
      if (name) setText(title, name); else bind(title, 'card.unknown');
      code.hidden = false;
      code.replaceChildren(icon('shield', 14), h('span', { class: 'visually-hidden', t: 'card.code' }), h('strong', { class: 'code', text: formatCode(c) }));
      bind(code, 'card.code', {}, 'title');
    },
    route(r) { route.replaceChildren(routePill(r)); if (!route.isConnected) el.querySelector('.sender-head').after(route); },
    expect(offer) { bind(current, 'card.accepted', { n: offer.files.length }); },
    start(file) { bind(current, 'card.receiving', { name: file.name }); prog.hidden = false; bar.set(0); setText(amount, ''); },
    progress(file, bytes) {
      bind(current, 'card.receiving', { name: file.name });
      bar.set(file.size ? bytes / file.size : 1);
      bind(amount, 'card.progress', { done: () => formatBytes(bytes), total: () => formatBytes(file.size) });
    },
    done({ file, ok, reason, result }) {
      prog.hidden = true;
      setText(current, '');
      let li;
      if (ok && result?.kind === 'memory') {
        const save = h('button', { type: 'button', class: 'dl' }, icon('download', 16), h('span', { t: 'card.downloaded' }));
        save.addEventListener('click', () => saveReceived(result));
        li = h('li', { class: 'ok' }, icon('check', 16), h('span', { class: 'name', text: result.name }), save);
        received.push({ name: result.name, blob: result.blob });
        if (cachedZip) {
          cachedZip.result?.dispose?.();
          cachedZip = null;
        }
        dlAll.hidden = received.length < 2;
        // iPhone and iPad wait for a tap, because Safari there would open the file over this page.
        if (!isIOS()) triggerDownload(result.url, result.name);
      } else if (ok) {
        li = h('li', { class: 'ok' }, icon('check', 16), h('span', { class: 'name', text: result?.name || file.name }), h('span', { class: 'size', t: 'card.saved' }));
      } else {
        li = h('li', { class: 'bad' }, icon('x', 16), h('span', { class: 'name', text: file.name }), h('span', { class: 'size', t: reason === 'sha256' ? 'card.badhash' : 'card.failed' }));
      }
      files.prepend(li);
    },
    note(key, params) { notes.hidden = false; bind(notes, key, params); },
    revive() {
      el.classList.remove('gone');
      el.querySelectorAll('.gonebadge').forEach((b) => b.remove());
      notes.hidden = true;
      title.replaceChildren(); bind(title, 'card.connecting');
    },
    closed() {
      if (el.classList.contains('gone')) return;
      el.classList.add('gone');
      prog.hidden = true;
      setText(current, '');
      code.after(h('span', { class: 'badge gonebadge' }, icon('unplug', 14), h('span', { t: 'card.gone' })));
      route.replaceChildren();
    },
  };
}
