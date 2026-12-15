import { defineConfig, loadEnv } from 'vite';

// VITE_BASE: './' (default) works on any sub-path, e.g. https://<user>.github.io/file-drop/
// VITE_RELAY_URL: PeerJS relay, default wss://0.peerjs.com/ (the CSP below follows it).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const relay = new URL(env.VITE_RELAY_URL || 'wss://0.peerjs.com/');
  const secure = relay.protocol === 'wss:' || relay.protocol === 'https:';
  const host = relay.host;
  const connect = `'self' ${secure ? 'wss' : 'ws'}://${host} ${secure ? 'https' : 'http'}://${host}`;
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
  const preview = mode === 'preview';
  return {
    base: env.VITE_BASE || './',
    build: { target: 'es2022', sourcemap: false },
    plugins: [{
      // Preview build: swap the PeerJS transport for an in-page simulation.
      name: 'preview-peer',
      enforce: 'pre',
      resolveId(source, importer) {
        if (preview && source.endsWith('/peer.js') && !importer?.includes('/preview/')) return new URL('./src/preview/peer-mock.js', import.meta.url).pathname;
        return null;
      },
    }, {
      name: 'csp',
      apply: () => !preview,
      transformIndexHtml: (html) => html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${csp}">`),
    }],
  };
});
