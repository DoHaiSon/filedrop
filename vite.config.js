import { defineConfig, loadEnv } from 'vite';

// VITE_BASE: './' (default) works on any sub-path, e.g. https://<user>.github.io/file-drop/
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
  const preview = mode === 'preview';
  return {
    base: env.VITE_BASE || './',
    build: {
      target: 'es2022', sourcemap: false,
      // One HTML file per page: the app, then the three pages about it.
      rollupOptions: { input: ['index.html', 'how.html', 'security.html', 'faq.html'].map((f) => new URL('./' + f, import.meta.url).pathname) },
    },
    plugins: [{
      // speedtest.bin: 8 MB of random bytes for the header's download test (random so
      // nothing on the way can compress it). Made at build time, not kept in the repo.
      name: 'speedtest-file',
      generateBundle() {
        const size = 8 * 1024 * 1024;
        const buf = new Uint8Array(size);
        for (let i = 0; i < size; i += 65536) globalThis.crypto.getRandomValues(buf.subarray(i, i + 65536));
        this.emitFile({ type: 'asset', fileName: 'speedtest.bin', source: buf });
      },
    }, {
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
