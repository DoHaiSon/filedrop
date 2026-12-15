import { describe, it, expect } from 'vitest';
import en from '../../src/i18n/en.js';
import { LANGUAGES, detectLang, t, setLang, errorText } from '../../src/i18n/index.js';
import { codedError } from '../../src/transfer.js';

const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');

describe('translations', () => {
  for (const [code] of LANGUAGES.filter(([c]) => c !== 'en')) {
    it(`${code} has every key, with the same placeholders, and nothing extra`, async () => {
      const d = (await import(`../../src/i18n/${code}.js`)).default;
      expect(Object.keys(d).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) {
        expect(ph(d[k]), `${code} ${k}`).toBe(ph(en[k]));
        expect(d[k].trim().length, `${code} ${k}`).toBeGreaterThan(0);
      }
    });
  }

  it('picks the first supported browser language, English otherwise', () => {
    expect(detectLang(['vi-VN', 'en'])).toBe('vi');
    expect(detectLang(['nl-NL', 'pt-BR'])).toBe('pt');
    expect(detectLang(['nl-NL'])).toBe('en');
  });

  it('fills placeholders and translates error codes', async () => {
    await setLang('en');
    expect(t('s.sendn', { n: 2, size: () => '3 KB' })).toBe('Send 2 file(s) · 3 KB');
    expect(errorText(codedError('fileFailed', 'x', { name: 'a.txt' }))).toBe('The receiver reported a problem with a.txt.');
    await setLang('fr');
    expect(errorText(codedError('closed', 'x'))).toBe('La connexion a été fermée.');
    expect(errorText(new Error('plain'))).toBe('plain');
    await setLang('en');
  });
});
