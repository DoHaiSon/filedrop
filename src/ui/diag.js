// "Connection details": what each device tried while connecting, with a Copy button,
// so someone whose devices can't connect can see why (or send the text to whoever helps them).
import { onDiag, summary } from '../diag.js';
import { bind, t } from '../i18n/index.js';
import { h } from './dom.js';
import { icon } from './icons.js';

const KINDS = [['host', 'LAN'], ['mdns', 'mDNS'], ['srflx', 'STUN'], ['prflx', 'peer'], ['relay', 'TURN']];

function chips(counts) {
  return h('span', { class: 'diag-chips' }, ...KINDS.map(([k, label]) =>
    h('span', { class: 'dchip' + (counts[k] ? ' on' : '') }, label, h('b', { text: String(counts[k] || 0) }))));
}

export function diagPanel() {
  const body = h('div', { class: 'diag-body' });
  const copy = h('button', { class: 'btn small', type: 'button' }, icon('copy', 15), h('span', { t: 'diag.copy' }));
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(summary()); bind(copy.lastChild, 'diag.copied'); }
    catch { bind(copy.lastChild, 'r.copyfail'); }
    setTimeout(() => bind(copy.lastChild, 'diag.copy'), 2000);
  });
  const el = h('details', { class: 'diag wrap' },
    h('summary', {}, icon('wifi', 16), h('span', { t: 'diag.title' })),
    h('p', { class: 'muted small', t: 'diag.hint' }), body, h('div', { class: 'diag-actions' }, copy));
  const row = (key, ...value) => h('div', { class: 'diag-row' }, h('span', { class: 'muted', t: key }), h('span', {}, ...value));
  let seen = false;
  let off = null;
  off = onDiag((list) => {
    if (el.isConnected) seen = true;
    else if (seen) { off?.(); return; }
    if (!list.length) { body.replaceChildren(h('p', { class: 'muted small', t: 'diag.empty' })); return; }
    body.replaceChildren(...list.map((a) => h('div', { class: 'diag-attempt' },
      row('diag.servers', `STUN ${a.servers.stun} · TURN ${a.servers.turn + a.servers.turns}`),
      row('diag.local', chips(a.local)),
      row('diag.remote', chips(a.remote)),
      row('diag.states', h('code', { text: a.states.join(' → ') || '…' })),
      row('diag.path', a.route ? h('span', { t: `route.${a.route}` }) : h('span', { text: '—' })))));
  });
  return el;
}
