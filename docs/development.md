# Development

### Development

```
npm install
npm run dev            # local dev server
npm test               # unit and UI tests
npm run test:e2e       # real WebRTC transfers between two Node peers over a local relay
SIM_LOSS=0.09 npx vitest run test/sim   # rough lossy-relay simulation: one connection vs four
npm run build          # production build in dist/
npm run build:preview  # preview build with a simulated connection, in dist-preview/
```

`VITE_BASE` sets the base path (default `./`, which works under any GitHub Pages sub-path).

### Deploy to GitHub Pages

1. Push this folder to a GitHub repository (this one is [DoHaiSon/filedrop](https://github.com/DoHaiSon/filedrop)).
2. In the repository settings, under Pages, set Source to "GitHub Actions".
3. Optional: add a repository variable `RELAY_URL` to use your own relay.

`.github/workflows/pages.yml` runs the tests, builds and deploys on every push to `master` (or `main`). The site is then served at `https://<user>.github.io/<repo>/`, for this repository https://dohaison.github.io/filedrop/.

### Project layout

```
src/crypto.js       keys, HKDF, AES-GCM frames, verification code
src/framing.js      frame header, nonces, chunk sizes
src/transfer.js     protocol: hello, offer/accept, windowed chunks, resend, SHA-256 check
src/peer.js         PeerJS relay, two-phase direct-first WebRTC setup and data channel wrapper
src/ice.js          STUN/TURN selection, relay probing and STUN-only filtering
src/ice-tuning.js   early remote ICE candidate queueing and staged relay trickling
src/storage.js      temporary OPFS/memory storage and cleanup for received files and ZIPs
src/zip.js          streaming zero-dependency ZIP builder (STORE, UTF-8, CRC-32)
src/i18n/           translations (en.js is the reference, every language has the same keys)
src/ui/             site shell, receiver and sender screens, styles, icons
src/page.js         entry for how.html and about.html
cloudflare/         optional Worker that hands out Cloudflare TURN credentials
docs/               logo and documentation
tools/og/           build-time SEO: share image, OG and Twitter tags, sitemap, robots.txt, llms.txt
src/preview/        simulated other device for the preview build
test/               unit, UI (jsdom) and end-to-end WebRTC tests
```

### Relay

WebRTC needs a signalling relay so the two browsers can find each other. File Drop uses the free public PeerJS relay (`wss://0.peerjs.com`) by default. It never sees file contents, but it is run by a third party and may be slow or unavailable. To use your own [PeerServer](https://github.com/peers/peerjs-server), set `VITE_RELAY_URL` at build time (for example `wss://relay.example.com/myapp`). The CSP follows that setting.

To maximize direct peer-to-peer connections when a TURN relay is configured, `src/peer.js` runs two-phase direct-first ICE on the same PeerJS WebSocket. Phase 1 negotiates with STUN only on both sender and receiver (`stun.cloudflare.com:3478`, `stun.l.google.com:19302` and `stun1.l.google.com:19302`) so neither side allocates a relay early. If Phase 1 fails or times out (`4.5 s`), Phase 2 retries immediately with full STUN+TURN. `src/ice-tuning.js` also queues remote ICE candidates until `remoteDescription` is set and holds relay candidates briefly during fallback.

### Storage

- Every browser saves a received file through its normal download, so it lands in Downloads (or wherever the browser asks).
- While a session is open, received files and temporary ZIPs (auto-zipped folder uploads on the sender and "Download all (.zip)" archives on the receiver) stream into the browser's private storage (OPFS) where available, otherwise in memory. Folder ZIPs are disposed right after sending or when removed, cached receiver ZIPs are disposed when new files arrive, closing the tab clears everything remaining, and anything left behind by a crashed tab is removed on the next visit. On Safari, files under 1 GB are best.

### Same browser, one card

A sender keeps a random id in `localStorage` and sends the receiver a tag made from that id and the receiver's key hash, so a second scan from the same browser takes over its earlier card instead of showing as a new device. Browsers never expose MAC or local IP addresses, so this works per browser, not per physical device, and different receivers can't link the same browser.

### Sharing and search

`tools/og/plugin.js` runs during `npm run build`. It adds a canonical link, description, Open Graph and Twitter card tags to each page, structured data to the home page, writes `sitemap.xml`, `robots.txt` and `llms.txt`, emits the 1200 x 630 Bento Grid share image `tools/og/filedrop.png` as `og/filedrop.png` (with a content hash on the image address so apps fetch new versions), and draws the tall Pinterest pin images with [resvg](https://github.com/yisibl/resvg-js). Set `VITE_SITE_URL` when the site lives somewhere other than `https://dohaison.github.io/filedrop/`. The Inter font in `tools/og/fonts/` is under the SIL Open Font License.

### Security

- Each session creates fresh ECDH P-256 keys in the browser. HKDF-SHA-256 derives one AES-256-GCM key per direction.
- The QR link carries a 16-byte hash of the receiver's public key, so a relay that swaps the key is detected and the sender stops.
- Both screens show a 6-digit code derived from both public keys, to rule out anyone in the middle.
- Every chunk is encrypted and bound to its file and position (header as AAD, nonce from file index and counter). Every file is checked with SHA-256 before it is kept.
- The part of the link after `#` is never sent to a server. The production build ships a strict Content Security Policy.

Turn relays (Cloudflare, ExpressTURN) and the deploy-time relay test are in [relays.md](relays.md).
