// "Connection details": what each device tried while connecting, with a Copy button,
// so someone whose devices can't connect can see why (or send the text to whoever helps them).
import { onDiag, summary, xferText, pairText } from '../diag.js';
import { relayReport, staticTurn } from '../ice.js';
import { bind, t } from '../i18n/index.js';
import { h } from './dom.js';
import { icon } from './icons.js';

const KINDS = [['host', 'LAN'], ['mdns', 'mDNS'], ['srflx', 'STUN'], ['prflx', 'peer'], ['relay', 'TURN']];

function chips(counts) {
  return h('span', { class: 'diag-chips' }, ...KINDS.map(([k, label]) =>
    h('span', { class: 'dchip' + (counts[k] ? ' on' : '') }, label, h('b', { text: String(counts[k] || 0) }))));
}

function configuredRelays(env = import.meta.env || {}) {
  const names = [];
  if (env.VITE_ICE_URL) names.push('Cloudflare');
  const fixed = staticTurn(env);
  if (fixed.length) names.push(fixed[0].urls[0].replace(/^turns?:/, '').replace(/[:?].*$/, ''));
  return names;
}

export function diagPanel() {
  const body = h('div', { class: 'diag-body' });
  const copy = h('button', { class: 'btn small', type: 'button' }, icon('copy', 16), h('span', { t: 'diag.copy' }));
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(summary()); bind(copy.lastChild, 'diag.copied'); }
    catch { bind(copy.lastChild, 'r.copyfail'); }
    setTimeout(() => bind(copy.lastChild, 'diag.copy'), 2000);
  });
  // Styled like the other cards: a heading with its blue icon, a chevron that turns.
  const el = h('details', { class: 'card diag' },
    h('summary', { class: 'card-title' }, icon('wifi', 20), h('span', { t: 'diag.title' }), h('span', { class: 'diag-chev' }, icon('chevron', 18))),
    body, h('div', { class: 'diag-actions' }, copy));
  // Which of our own relays this browser could reach when the page opened.
  const relays = () => {
    let list = relayReport();
    // Before the first connection nothing has been checked yet: list what the site has.
    if (!list.length) list = configuredRelays().map((name) => ({ name, ok: null }));
    if (!list.length) return h('span', { t: 'diag.relays.none' });
    return h('span', { class: 'diag-chips' }, ...list.map((r) => h('span', { class: 'dchip' + (r.ok ? ' on' : '') },
      r.name, ' ', h('span', { t: r.ok ? 'diag.relays.ok' : r.ok === false ? 'diag.relays.fail' : 'diag.relays.unknown' }),
      r.ok ? h('b', { text: `${r.ms} ms` }) : null)));
  };
  const row = (key, ...value) => h('div', { class: 'diag-row' }, h('span', { class: 'muted', t: key }), h('span', {}, ...value));
  let seen = false;
  let off = null;
  off = onDiag((list) => {
    if (el.isConnected) seen = true;
    else if (seen) { off?.(); return; }
    if (!list.length) { body.replaceChildren(row('diag.relays', relays()), h('p', { class: 'muted small', t: 'diag.empty' })); return; }
    body.replaceChildren(row('diag.relays', relays()), ...list.map((a) => h('div', { class: 'diag-attempt' },
      row('diag.servers', `STUN ${a.servers.stun} · TURN ${a.servers.turn + a.servers.turns}`),
      row('diag.local', chips(a.local)),
      row('diag.remote', chips(a.remote)),
      row('diag.states', h('code', { text: a.states.join(' → ') || '…' })),
      row('diag.path', a.route ? h('span', {}, h('span', { t: `route.${a.route}` }), a.proto ? h('code', { text: ` ${a.proto.toUpperCase()}` }) : null, a.rtt != null ? h('code', { text: ` ${a.rtt} ms` }) : null) : h('span', { text: '—' })),
      a.pairs?.length ? row('diag.pairs', h('div', { class: 'diag-pairs' }, ...a.pairs.map((p) => h('code', { class: `pair ${p.nominated ? 'on' : p.state === 'failed' ? 'bad' : ''}`, text: pairText(p) })))) : null,
      a.xfer ? row('diag.sending', h('code', { text: xferText(a.xfer) })) : null)));
  });
  // The page's padding sits outside the box, so its edges line up with the cards above.
  return h('div', { class: 'wrap diag-wrap' }, el);
}
