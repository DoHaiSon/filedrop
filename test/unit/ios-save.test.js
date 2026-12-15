import { describe, it, expect, afterEach } from 'vitest';
import { isIOS } from '../../src/storage.js';

const real = globalThis.navigator;
function setNav(n) { Object.defineProperty(globalThis, 'navigator', { value: n, configurable: true }); }
afterEach(() => setNav(real));

describe('isIOS', () => {
  it('sees iPhone Safari and iPad that reports a Mac', () => {
    setNav({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Safari/604.1', maxTouchPoints: 5 });
    expect(isIOS()).toBe(true);
    setNav({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 5 });
    expect(isIOS()).toBe(true);
  });
  it('leaves desktop and Android alone', () => {
    setNav({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 0 });
    expect(isIOS()).toBe(false);
    setNav({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36', maxTouchPoints: 5 });
    expect(isIOS()).toBe(false);
  });
});
