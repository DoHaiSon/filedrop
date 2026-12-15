import { defineConfig, loadEnv } from 'vite';
import { seo } from './tools/og/plugin.js';

// VITE_BASE: './' (default) works on any sub-path, e.g. https://<user>.github.io/file-drop/
// VITE_SITE_URL: public address, used for canonical links, sitemap and social previews.
// VITE_RELAY_URL: PeerJS relay, default wss://0.peerjs.com/ (the CSP below follows it).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const relay = new URL(env.VITE_RELAY_URL || 'wss://0.peerjs.com/');
  const secure = relay.protocol === 'wss:' || relay.protocol === 'https:';
  const host = relay.host;
  let connect = `'self' ${secure ? 'wss' : 'ws'}://${host} ${secure ? 'https' : 'http'}://${host}`;
  // The page may also fetch TURN credentials from VITE_ICE_URL.
  if (env.VITE_ICE_URL) connect += ' ' + new URL(env.VITE_ICE_URL).origin;
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    base: env.VITE_BASE || './',
    build: {
      target: 'es2022', sourcemap: false,
      // One HTML file per page: the app, then the three pages about it.
      rollupOptions: { input: ['index.html', 'how.html', 'about.html', 'turn-test.html'].map((f) => new URL('./' + f, import.meta.url).pathname) },
    },
    plugins: [{
      name: 'csp',
      transformIndexHtml: (html) => html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${csp}">`),
    }, seo({ site: env.VITE_SITE_URL || 'https://dohaison.github.io/filedrop/' })],
  };
});
