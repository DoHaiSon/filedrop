import { currentLang } from './i18n/index.js';

// A short, language-neutral name for this device, shown to the other side.
export function deviceName(ua = globalThis.navigator?.userAgent || '') {
  let os = '';
  if (/iPhone/.test(ua)) os = 'iPhone';
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && globalThis.navigator?.maxTouchPoints > 1)) os = 'iPad';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'Mac';
  else if (/CrOS/.test(ua)) os = 'Chromebook';
  else if (/Linux/.test(ua)) os = 'Linux';
  let br = '';
  if (/Edg\//.test(ua)) br = 'Edge';
  else if (/OPR\//.test(ua)) br = 'Opera';
  else if (/SamsungBrowser/.test(ua)) br = 'Samsung Internet';
  else if (/Firefox|FxiOS/.test(ua)) br = 'Firefox';
  else if (/Chrome|CriOS/.test(ua)) br = 'Chrome';
  else if (/Safari/.test(ua)) br = 'Safari';
  return [br, os].filter(Boolean).join(' · ') || 'Browser';
}

// Sizes in binary units, with the number formatted for the current language.
export function formatBytes(n, lang = currentLang()) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  const digits = i === 0 ? 0 : n >= 100 ? 0 : n >= 10 ? 1 : 2;
  let s;
  try { s = new Intl.NumberFormat(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n); }
  catch { s = n.toFixed(digits); }
  return s + ' ' + u[i];
}

export function formatCode(code) {
  return code ? code.slice(0, 3) + ' ' + code.slice(3) : '';
}

// A random id kept in this browser, so a receiver can tell that a second scan came from
// the same browser. Browsers never reveal MAC or local IP addresses, so this is per
// browser, not per physical device. The receiver only ever sees a tag mixed with its
// own session key, so two different receivers cannot match the same browser.
const DEVICE_KEY = 'file-drop.device-id';
let pageId = '';
export function deviceId() {
  const fresh = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  try {
    let id = globalThis.localStorage?.getItem(DEVICE_KEY);
    if (!id || !/^[0-9a-f]{32}$/.test(id)) { id = fresh(); globalThis.localStorage?.setItem(DEVICE_KEY, id); }
    return id;
  } catch { return pageId || (pageId = fresh()); }
}

// Two tabs opened at the same moment could each make an id before either saved one, and
// then show as two devices. A lock shared by all tabs of this browser makes the first tab
// save its id before any other tab looks.
export async function sharedDeviceId() {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) return deviceId();
  try { return await locks.request(DEVICE_KEY, () => deviceId()); } catch { return deviceId(); }
}

export async function deviceTag(receiverKeyHash) {
  const data = new TextEncoder().encode('file-drop device v1|' + (await sharedDeviceId()) + '|' + String(receiverKeyHash));
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...d.subarray(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
