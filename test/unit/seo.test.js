import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { llmsText, seo, SITE } from '../../tools/og/plugin.js';

describe('seo and llms.txt', () => {
  it('ships a 1200x630 PNG preview image at tools/og/filedrop.png', () => {
    const png = readFileSync(new URL('../../tools/og/filedrop.png', import.meta.url));
    // PNG magic bytes
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // IHDR width and height (big-endian uint32 at offsets 16 and 20)
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });

  it('generates llms.txt with site, docs and optional links', () => {
    const text = llmsText(SITE);
    expect(text).toContain('# File Drop');
    expect(text).toContain(SITE);
    expect(text).toContain(`${SITE}how.html`);
    expect(text).toContain(`${SITE}about.html`);
    expect(text).toContain(`${SITE}turn-test.html`);
    expect(text).toContain(`${SITE}sitemap.xml`);
    expect(text).toContain(`${SITE}robots.txt`);
    expect(text).toContain('https://github.com/DoHaiSon/filedrop');
  });

  it('injects og/filedrop.png with hash into index.html and emits og/filedrop.png and llms.txt', async () => {
    const plugin = seo({ site: SITE });
    const html = '<html><head><title>File Drop</title><meta name="description" content="old"></head><body></body></html>';
    const out = plugin.transformIndexHtml(html, { filename: '/repo/index.html' });
    expect(out).toMatch(/property="og:image" content="https:\/\/dohaison\.github\.io\/filedrop\/og\/filedrop\.png\?v=[0-9a-f]{10}"/);
    expect(out).toMatch(/name="twitter:image" content="https:\/\/dohaison\.github\.io\/filedrop\/og\/filedrop\.png\?v=[0-9a-f]{10}"/);

    const emitted = new Map();
    await plugin.generateBundle.call({
      emitFile(asset) { emitted.set(asset.fileName, asset.source); },
    });
    expect(emitted.has('og/filedrop.png')).toBe(true);
    expect(emitted.has('llms.txt')).toBe(true);
    expect(emitted.get('llms.txt')).toContain('# File Drop');
    expect(emitted.has('robots.txt')).toBe(true);
    expect(emitted.has('sitemap.xml')).toBe(true);
  });
});
