import { bind, t } from '../i18n/index.js';

// Tiny DOM helper. Text always goes in as textContent, never as markup.
// `t: key` or `t: [key, params]` binds the text to a translation so it follows language changes;
// `tattr: { placeholder: key }` does the same for attributes.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 't') bind(el, ...(Array.isArray(v) ? v : [v]));
    else if (k === 'tattr') for (const [a, kv] of Object.entries(v)) bind(el, ...(Array.isArray(kv) ? [kv[0], kv[1] || {}] : [kv, {}]), a);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function progressBar() {
  const fill = h('div', { class: 'fill' });
  const bar = h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
  bar.set = (ratio) => {
    const p = Math.max(0, Math.min(1, ratio || 0)) * 100;
    fill.style.width = p.toFixed(1) + '%';
    bar.setAttribute('aria-valuenow', p.toFixed(0));
  };
  return bar;
}

// Copy text and say so on the button for two seconds.
export async function copyText(text, label) {
  let key = 'r.copied';
  try { await navigator.clipboard.writeText(text); } catch { key = 'r.copyfail'; }
  bind(label, key);
  clearTimeout(label._timer);
  label._timer = setTimeout(() => bind(label, 'r.copy'), 2000);
}

export { t };
