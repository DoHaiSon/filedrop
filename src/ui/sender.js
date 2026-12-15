import { parseReceiverLink } from '../id.js';
import { createIdentity } from '../crypto.js';
import { SenderSession } from '../transfer.js';
import { net } from '../net.js';
import { routeTag } from './route.js';
import { deviceName, formatBytes, formatCode } from '../device.js';
import { bind, errorText, setText, t } from '../i18n/index.js';
import { h, progressBar } from './dom.js';
import { icon } from './icons.js';
import { setRole } from './site.js';
import { diagPanel } from './diag.js';

export function runSender(root, target) {
  setRole('sender');
  if (target) { connect(root, target); return; }
  const input = h('input', { class: 'link', type: 'url', inputmode: 'url', autocomplete: 'off', tattr: { placeholder: 's.link.placeholder', 'aria-label': 's.link.placeholder' } });
  const err = h('p', { class: 'warn', hidden: true }, icon('alert', 18), h('span', { t: 's.badlink' }));
  const form = h('form', { class: 'linkrow' }, input, h('button', { class: 'btn primary', type: 'submit' }, h('span', { t: 's.connect' })));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const target = parseReceiverLink(input.value);
    if (!target) { err.hidden = false; return; }
    connect(root, target);
  });
  root.replaceChildren(h('section', { class: 'hero wrap' },
    h('div', { class: 'hero-text' }, h('h1', { t: 's.hero.title' }), h('p', { class: 'lead', t: 's.hero.text' })),
    h('div', { class: 'card' },
      h('h2', { class: 'card-title' }, icon('qr', 20), h('span', { t: 'r.link.label' })),
      form, err),
  ));
  input.focus();
}

async function connect(root, target) {
  const status = h('p', { class: 'status', 'data-state': 'busy', role: 'status' }, h('span', { class: 'dot' }), h('span', { t: 's.connecting' }));
  const codeBox = h('div', { class: 'codebox big', hidden: true });
  const conn = h('div', { class: 'card' }, h('h2', { class: 'card-title' }, icon('devices', 20), h('span', { t: 's.hero.title' })), status, codeBox);
  const work = h('div', { class: 'card', hidden: true });
  root.replaceChildren(h('section', { class: 'wrap sendgrid' }, conn, work), diagPanel());
  const setStatus = (state, key, params) => { status.dataset.state = state; bind(status.lastChild, key, params); };

  let session, channel;
  try {
    const identity = await createIdentity();
    ({ channel } = await net.connectSender(target.sessionId));
    session = new SenderSession(channel, { identity, expectedKeyHash: target.keyHash, name: deviceName() });
    const code = await session.start();
    session.on('closed', () => { setStatus('bad', 's.closed'); work.hidden = true; codeBox.hidden = true; });
    const peer = session.peerName;
    setStatus('ok', 's.connected', { name: () => peer || t('s.receiver') });
    codeBox.hidden = false;
    codeBox.replaceChildren(
      h('span', { class: 'muted small', t: 's.code' }),
      h('strong', { class: 'code', text: formatCode(code) }),
      h('span', { class: 'muted small', t: 's.codehint' }),
    );
    channel.route?.().then((r) => r && codeBox.after(routeTag(r)));
  } catch (e) {
    setStatus('bad', 'card.error', { msg: () => errorText(e) });
    if (e?.code === 'direct' || e?.code === 'connTimeout') conn.append(h('p', { class: 'muted small', t: 'err.network.hint' }));
    session?.close();
    conn.append(h('button', { class: 'btn primary', type: 'button', t: 's.retry', onclick: () => connect(root, target) }));
    return;
  }
  work.hidden = false;
  buildPicker(work, session);
}

function buildPicker(work, session) {
  let chosen = [];
  const fileInput = h('input', { type: 'file', multiple: true, id: 'pick', class: 'visually-hidden' });
  const drop = h('label', { class: 'drop', for: 'pick' },
    h('span', { class: 'drop-icon' }, icon('upload', 28)),
    h('span', { class: 'drop-main', t: 's.pick.btn' }),
    h('span', { class: 'muted small', t: 's.pick.drop' }));
  const list = h('ul', { class: 'files' });
  const sendLabel = h('span', { t: 's.send' });
  const send = h('button', { class: 'btn primary wide', type: 'button', disabled: true }, icon('send', 18), sendLabel);
  const status = h('p', { class: 'current' });
  const bar = progressBar();
  const amount = h('span', { class: 'amount' });
  const prog = h('div', { class: 'prog', hidden: true }, bar, amount);
  const history = h('ul', { class: 'files' });

  const setFiles = (files) => {
    chosen = [...files];
    const total = chosen.reduce((n, f) => n + f.size, 0);
    list.replaceChildren(...chosen.map((f) => h('li', {}, icon('file', 16), h('span', { class: 'name', text: f.name }), h('span', { class: 'size', text: formatBytes(f.size) }))));
    send.disabled = !chosen.length || session.sending;
    if (chosen.length) bind(sendLabel, 's.sendn', { n: chosen.length, size: () => formatBytes(total) });
    else bind(sendLabel, 's.send');
  };
  fileInput.addEventListener('change', () => setFiles(fileInput.files));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); setFiles(e.dataTransfer.files); });

  session.on('waiting', () => bind(status, 's.waiting'));
  session.on('accepted', () => { bind(status, 's.accepted'); prog.hidden = false; bar.set(0); setText(amount, ''); });
  session.on('rejected', () => bind(status, 's.rejected'));
  session.on('progress', ({ file, batchBytes, batchTotal }) => {
    bind(status, 's.progress', { name: file.name, done: () => formatBytes(batchBytes), total: () => formatBytes(batchTotal) });
    bar.set(batchTotal ? batchBytes / batchTotal : 1);
    bind(amount, 'card.progress', { done: () => formatBytes(batchBytes), total: () => formatBytes(batchTotal) });
  });
  session.on('fileDone', ({ file }) => {
    history.prepend(h('li', { class: 'ok' }, icon('check', 16), h('span', { class: 'name', text: file.name }), h('span', { class: 'size', t: 's.sent' })));
  });

  send.addEventListener('click', async () => {
    if (!chosen.length || session.sending) return;
    const files = chosen;
    setFiles([]);
    fileInput.value = '';
    send.disabled = true;
    window.onbeforeunload = (e) => { e.preventDefault(); e.returnValue = ''; };
    try {
      const res = await session.sendBatch(files);
      if (res.accepted) bind(status, 's.done', { n: files.length });
    } catch (e) {
      bind(status, 's.failed', { msg: () => errorText(e) });
    } finally {
      window.onbeforeunload = null;
      prog.hidden = true;
      send.disabled = !chosen.length;
    }
  });

  work.replaceChildren(h('h2', { class: 'card-title' }, icon('upload', 20), h('span', { t: 's.pick.title' })), fileInput, drop, list, send, status, prog, history);
}
