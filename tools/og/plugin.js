// Build-time SEO: per-page titles and descriptions, canonical links, Open Graph and
// Twitter card tags, structured data, robots.txt, sitemap.xml, and the social preview
// images (1200 x 630 PNG), drawn from an SVG template at build time with the Inter font
// kept next to this file (SIL Open Font License, see fonts/LICENSE-Inter.txt).
import { basename } from 'node:path';

const FONTS = ['Inter-Bold.otf', 'Inter-Medium.otf'].map((f) => new URL('./fonts/' + f, import.meta.url).pathname);

export const PAGES = {
  index: {
    file: '',
    title: 'File Drop',
    description: 'Send files straight between your phone and computer by scanning a QR code. End-to-end encrypted, no account, no upload, no size limit.',
    heading: 'Send files between your devices',
    sub: 'Scan a QR code. End-to-end encrypted. No account, no upload.',
    priority: '1.0',
  },
  how: {
    file: 'how.html',
    title: 'How it works · File Drop',
    description: 'How File Drop moves files directly between two browsers with WebRTC, how the end-to-end encryption works, and answers to common questions.',
    heading: 'How it works',
    sub: 'Direct connections, end-to-end encryption, and answers to common questions.',
    priority: '0.6',
  },
  about: {
    file: 'about.html',
    title: 'About · File Drop',
    description: 'About File Drop, a free and open-source way to send files between devices, made by Do Hai Son.',
    heading: 'About File Drop',
    sub: 'Free and open source. Made by Do Hai Son.',
    priority: '0.4',
  },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function pageOf(filename) {
  const name = basename(filename || 'index.html', '.html');
  return PAGES[name] ? name : null;
}

// Splits text into lines of at most `max` characters, at spaces.
function wrap(text, max) {
  const lines = [];
  let line = '';
  for (const w of text.split(' ')) {
    if (line && (line + ' ' + w).length > max) { lines.push(line); line = w; } else line = line ? line + ' ' + w : w;
  }
  if (line) lines.push(line);
  return lines;
}

export function previewSvg(page, siteLabel) {
  const p = PAGES[page];
  const head = wrap(p.heading, 22);
  const sub = wrap(p.sub, 44);
  const headY = 300;
  const subY = headY + head.length * 72 + 16;
  const text = (lines, x, y, step, attrs) => lines.map((l, k) => `<text x="${x}" y="${y + k * step}" ${attrs}>${esc(l)}</text>`).join('');
  // Flat colours only, like the site: light card, blue mark, dark text.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#e9edf2"/>
  <rect x="40" y="40" width="1120" height="550" rx="44" fill="#ffffff" stroke="#d5dbe3" stroke-width="2"/>
  <g transform="translate(96 104)">
    <rect width="88" height="88" rx="22" fill="#2563eb"/>
    <g transform="translate(16 16) scale(2.33)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>
    </g>
  </g>
  <text x="208" y="166" font-family="Inter" font-weight="700" font-size="56" fill="#0b1018">File Drop</text>
  ${text(head, 96, headY, 72, 'font-family="Inter" font-weight="700" font-size="64" fill="#0b1018"')}
  ${text(sub, 96, subY, 40, 'font-family="Inter" font-weight="500" font-size="30" fill="#4b5462"')}
  <text x="96" y="556" font-family="Inter" font-weight="500" font-size="26" fill="#2563eb">${esc(siteLabel)}</text>
  <g transform="translate(790 190)" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="100" height="180" rx="20" fill="#eef3ff" stroke="#2563eb" stroke-width="6"/>
    <rect x="22" y="52" width="56" height="56" rx="6" fill="#ffffff" stroke="#0b1018" stroke-width="4"/>
    <path d="M31 61h12v12H31zM57 61h12v12H57zM31 87h12v12H31zM58 89h4M64 97h5" stroke="#0b1018" stroke-width="4"/>
    <path d="M118 90h52M156 74l16 16-16 16" stroke="#16a34a" stroke-width="8"/>
    <rect x="192" y="30" width="140" height="96" rx="10" fill="#eef3ff" stroke="#2563eb" stroke-width="6"/>
    <path d="M176 146h172" stroke="#2563eb" stroke-width="8"/>
    <path d="M262 58v36M248 80l14 14 14-14" stroke="#2563eb" stroke-width="6"/>
  </g>
</svg>`;
}

async function renderPng(svg) {
  const { Resvg } = await import('@resvg/resvg-js');
  const r = new Resvg(svg, { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Inter' }, fitTo: { mode: 'width', value: 1200 } });
  return r.render().asPng();
}

export function seo({ site }) {
  const base = site.endsWith('/') ? site : site + '/';
  const label = base.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const urlOf = (p) => base + PAGES[p].file;
  return {
    name: 'seo',
    transformIndexHtml(html, ctx) {
      const page = pageOf(ctx.filename);
      if (!page) return html;
      const p = PAGES[page];
      const image = `${base}og/${page}.png`;
      const tags = [
        `<link rel="canonical" href="${urlOf(page)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:site_name" content="File Drop">`,
        `<meta property="og:title" content="${esc(p.title)}">`,
        `<meta property="og:description" content="${esc(p.description)}">`,
        `<meta property="og:url" content="${urlOf(page)}">`,
        `<meta property="og:image" content="${image}">`,
        `<meta property="og:image:width" content="1200">`,
        `<meta property="og:image:height" content="630">`,
        `<meta property="og:image:alt" content="${esc(p.heading)}">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:title" content="${esc(p.title)}">`,
        `<meta name="twitter:description" content="${esc(p.description)}">`,
        `<meta name="twitter:image" content="${image}">`,
        `<meta name="author" content="Do Hai Son">`,
      ];
      if (page === 'index') {
        const ld = {
          '@context': 'https://schema.org', '@type': 'WebApplication', name: 'File Drop', url: base,
          description: p.description, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (web browser)',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, isAccessibleForFree: true,
          license: 'https://www.gnu.org/licenses/gpl-3.0.html', image,
          author: { '@type': 'Person', name: 'Do Hai Son', url: 'https://dohaison.github.io/' },
        };
        tags.push(`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`);
      }
      // The tab keeps the plain name the user chose, the share cards name the page.
      let out = html.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(p.description)}">`);
      if (!/<meta name="description"/.test(out)) tags.unshift(`<meta name="description" content="${esc(p.description)}">`);
      return out.replace('</head>', '  ' + tags.join('\n  ') + '\n</head>');
    },
    async generateBundle() {
      for (const page of Object.keys(PAGES)) {
        this.emitFile({ type: 'asset', fileName: `og/${page}.png`, source: await renderPng(previewSvg(page, label)) });
      }
      const today = new Date().toISOString().slice(0, 10);
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nDisallow: /turn-test.html\n\nSitemap: ${base}sitemap.xml\n` });
      this.emitFile({
        type: 'asset', fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Object.keys(PAGES).map((p) => `  <url><loc>${urlOf(p)}</loc><lastmod>${today}</lastmod><priority>${PAGES[p].priority}</priority></url>`).join('\n')}\n</urlset>\n`,
      });
    },
  };
}
