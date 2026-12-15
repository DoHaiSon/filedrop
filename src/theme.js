// Light/dark toggle. First visit follows the device; once the person picks one, it is
// remembered (public/theme.js applies it before the page draws).
const KEY = 'file-drop.theme';
const COLORS = { light: '#f7f7f8', dark: '#0c0c0e' };
const listeners = new Set();

export function currentTheme() {
  const forced = document.documentElement.dataset.theme;
  if (forced === 'light' || forced === 'dark') return forced;
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', COLORS[t]));
  try { localStorage.setItem(KEY, t); } catch { /* storage blocked: this page only */ }
  listeners.forEach((f) => f(t));
}

export const toggleTheme = () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
export function onThemeChange(f) { listeners.add(f); return () => listeners.delete(f); }

// The device's setting changing only matters while no choice is saved.
globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (!document.documentElement.dataset.theme) listeners.forEach((f) => f(currentTheme()));
});
