// Translations. English is built in; other languages load on demand.
// Text in the page is bound to its key, so switching language updates it in place
// without reloading (a reload would end the receiver session).
import en from './en.js';

export const LANGUAGES = [
  ['en', 'English'], ['vi', 'Tiếng Việt'], ['es', 'Español'], ['fr', 'Français'],
  ['de', 'Deutsch'], ['pt', 'Português'], ['ja', '日本語'], ['ko', '한국어'], ['zh', '简体中文'],
];
const loaders = {
  vi: () => import('./vi.js'), es: () => import('./es.js'), fr: () => import('./fr.js'),
  de: () => import('./de.js'), pt: () => import('./pt.js'), ja: () => import('./ja.js'),
  ko: () => import('./ko.js'), zh: () => import('./zh.js'),
};
const KEY = 'file-drop.lang';
let lang = 'en';
let dict = en;
const bound = new Map(); // element -> { key, params, attr }
const listeners = new Set();

export function currentLang() { return lang; }

export function detectLang(list = globalThis.navigator?.languages || [globalThis.navigator?.language || 'en']) {
  try {
    const saved = globalThis.localStorage?.getItem(KEY);
    if (saved && (saved === 'en' || loaders[saved])) return saved;
  } catch { /* storage may be blocked */ }
  for (const l of list) {
    const base = String(l || '').toLowerCase().split('-')[0];
    if (base === 'en' || loaders[base]) return base;
  }
  return 'en';
}

export async function setLang(next, { save = false } = {}) {
  if (next !== 'en' && !loaders[next]) next = 'en';
  dict = next === 'en' ? en : (await loaders[next]()).default;
  lang = next;
  if (save) { try { globalThis.localStorage?.setItem(KEY, next); } catch { /* ignore */ } }
  if (globalThis.document) {
    document.documentElement.lang = next;
    for (const [el, b] of bound) {
      if (!el.isConnected) { bound.delete(el); continue; }
      apply(el, b);
    }
  }
  for (const f of listeners) f(next);
}

export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function t(key, params = {}) {
  let s = dict[key] ?? en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => {
    const v = params[k];
    return v === undefined ? '' : String(typeof v === 'function' ? v() : v);
  });
}

function apply(el, { key, params, attr }) {
  const text = t(key, params);
  if (attr) el.setAttribute(attr, text);
  else el.textContent = text;
}

// Bind an element's text (or one attribute) to a key. Params may be functions,
// re-evaluated on each language change (for numbers and sizes).
export function bind(el, key, params = {}, attr = null) {
  attrOrText(el, { key, params, attr });
  return el;
}

const attrBound = new Map(); // element -> Map(attr -> binding)
function attrOrText(el, b) {
  if (b.attr) {
    if (!attrBound.has(el)) attrBound.set(el, new Map());
    attrBound.get(el).set(b.attr, b);
  } else {
    bound.set(el, b);
  }
  apply(el, b);
}

onLangChange(() => {
  for (const [el, m] of attrBound) {
    if (!el.isConnected) { attrBound.delete(el); continue; }
    for (const b of m.values()) apply(el, b);
  }
});

export function errorText(e) {
  if (e?.code && (en['err.' + e.code])) {
    const text = t('err.' + e.code, e.params || {});
    const why = String(e.params?.reason || '').split(':')[0];
    return why && en['err.why.' + why] ? text + ' ' + t('err.why.' + why) : text;
  }
  return e?.message || String(e);
}

// Plain text that is not a translation (a file or device name, or nothing).
export function setText(el, text) {
  bound.delete(el);
  el.textContent = text;
  return el;
}
