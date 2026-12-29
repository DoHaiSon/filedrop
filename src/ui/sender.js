import { parseReceiverLink } from '../id.js';
import { createIdentity } from '../crypto.js';
import { SenderSession } from '../transfer.js';
import { net } from '../net.js';
import { routeTag } from './route.js';
import { deviceName, deviceTag, formatBytes, formatCode } from '../device.js';
import { bind, errorText, setText, t } from '../i18n/index.js';
import { h, progressBar } from './dom.js';
import { icon } from './icons.js';
import { setRole } from './site.js';
import { diagPanel } from './diag.js';
import { createZip, readDroppedEntries } from '../zip.js';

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
  root.replaceChildren(h('section', { class: 'wrap sendgrid' },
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
    const tag = await deviceTag(target.keyHash).catch(() => '');
    session = new SenderSession(channel, { identity, expectedKeyHash: target.keyHash, name: deviceName(), opts: { deviceTag: tag } });
    const code = await session.start();
    window.addEventListener('pagehide', () => session.leave());
    root.addEventListener('fd-close', () => session.leave(), { once: true });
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
  // Batches waiting their turn: more files can be picked while a batch is on its way.
  const queue = [];
  let running = false;
  let zipping = false;
  const fileInput = h('input', { type: 'file', multiple: true, id: 'pick', class: 'visually-hidden' });
  const dirInput = h('input', { type: 'file', id: 'pick-dir', class: 'visually-hidden', webkitdirectory: '', directory: '', multiple: true });
  const drop = h('label', { class: 'drop', for: 'pick' },
    h('span', { class: 'drop-icon' }, icon('upload', 28)),
    h('span', { class: 'drop-main', t: 's.pick.btn' }),
    h('span', { class: 'muted small', t: 's.pick.drop' }));
  const folderBtn = h('label', { class: 'btn folder-btn', for: 'pick-dir' },
    icon('folder', 18),
    h('span', { t: 's.pick.folder' }));
  const list = h('ul', { class: 'files' });
  const sendLabel = h('span', { t: 's.send' });
  const send = h('button', { class: 'btn primary wide', type: 'button', disabled: true }, icon('send', 18), sendLabel);
  const status = h('p', { class: 'current' });
  const bar = progressBar();
  const amount = h('span', { class: 'amount' });
  const prog = h('div', { class: 'prog', hidden: true }, bar, amount);
  const upnextList = h('ul', { class: 'files queue' });
  const upnext = h('div', { class: 'upnext', hidden: true }, h('p', { class: 'muted small', t: 's.upnext' }), upnextList);
  const history = h('ul', { class: 'files' });
  const sizeOf = (files) => files.reduce((n, f) => n + f.size, 0);

  const renderButton = () => {
    send.disabled = !chosen.length || zipping;
    const params = { n: chosen.length, size: () => formatBytes(sizeOf(chosen)) };
    if (!chosen.length) bind(sendLabel, 's.send');
    else bind(sendLabel, running ? 's.queuen' : 's.sendn', params);
  };
  const renderQueue = () => {
    upnext.hidden = !queue.length;
    upnextList.replaceChildren(...queue.map((files) => h('li', {}, icon('clock', 16),
      h('span', { class: 'name', text: files.length === 1 ? files[0].name : t('s.queued', { n: files.length }) }),
      h('span', { class: 'size', text: formatBytes(sizeOf(files)) }))));
  };
  const keyOf = (f) => `${f.name}|${f.size}|${f.lastModified}`;
  const setFiles = (files) => {
    chosen = [...files];
    list.replaceChildren(...chosen.map((f, i) => h('li', {}, icon('file', 16), h('span', { class: 'name', text: f.name }), h('span', { class: 'size', text: formatBytes(f.size) }),
      h('button', { type: 'button', class: 'iconbtn remove', tattr: { 'aria-label': 's.remove', title: 's.remove' },
        onclick: () => { f.dispose?.(); setFiles(chosen.filter((_, j) => j !== i)); } }, icon('x', 14)))));
    renderButton();
  };
  // Each pick adds to the list, so on a phone you can open the picker again for more photos or files.
  const addFiles = (files) => {
    const seen = new Set(chosen.map(keyOf));
    setFiles([...chosen, ...[...files].filter((f) => !seen.has(keyOf(f)) && seen.add(keyOf(f)))]);
  };
  const zipAndAddFolder = async (folderName, entries) => {
    if (!entries.length) return;
    zipping = true;
    renderButton();
    if (!running) bind(status, 's.zipping', { name: folderName });
    try {
      const zip = await createZip(entries, { name: `${folderName}.zip` });
      addFiles([zip.file]);
      if (!running) setText(status, '');
    } catch (e) {
      bind(status, 's.failed', { msg: () => errorText(e) });
    } finally {
      zipping = false;
      renderButton();
    }
  };
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  dirInput.addEventListener('change', async () => {
    const picked = [...(dirInput.files || [])];
    dirInput.value = '';
    if (!picked.length) return;
    const groups = new Map();
    for (const f of picked) {
      const rel = String(f.webkitRelativePath || f.name || 'file').replace(/\\/g, '/');
      const top = rel.includes('/') ? rel.split('/')[0] : 'folder';
      if (!groups.has(top)) groups.set(top, []);
      groups.get(top).push({ path: rel, blob: f });
    }
    for (const [folderName, entries] of groups) {
      await zipAndAddFolder(folderName, entries);
    }
  });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const { files, folders } = await readDroppedEntries(e.dataTransfer);
    if (files.length) addFiles(files);
    for (const folder of folders) {
      await zipAndAddFolder(folder.name, folder.entries);
    }
  });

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
  session.on('closed', () => {
    for (const batch of queue) for (const f of batch) f.dispose?.();
    queue.length = 0;
    renderQueue();
  });

  const pump = async () => {
    if (running) return;
    running = true;
    renderButton();
    window.onbeforeunload = (e) => { e.preventDefault(); e.returnValue = ''; };
    while (queue.length && !session.closed) {
      const files = queue.shift();
      renderQueue();
      try {
        const res = await session.sendBatch(files);
        if (res.accepted) bind(status, 's.done', { n: files.length });
      } catch (e) {
        bind(status, 's.failed', { msg: () => errorText(e) });
      } finally {
        for (const f of files) f.dispose?.();
        prog.hidden = true;
      }
    }
    window.onbeforeunload = null;
    running = false;
    renderButton();
  };

  send.addEventListener('click', () => {
    if (!chosen.length || zipping) return;
    queue.push(chosen);
    setFiles([]);
    fileInput.value = '';
    renderQueue();
    pump();
  });

  work.replaceChildren(h('h2', { class: 'card-title' }, icon('upload', 20), h('span', { t: 's.pick.title' })), fileInput, dirInput, drop, folderBtn, list, send, status, prog, upnext, history);
}
