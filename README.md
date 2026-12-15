# File Drop

Send files directly between two browsers by scanning a QR code. End-to-end encrypted, no account, no upload, no size limit on browsers that can write to disk.

The interface is in English by default, with Vietnamese, Spanish, French, German, Portuguese, Japanese, Korean and Simplified Chinese. The language follows the browser and can be changed from the header or footer without ending a session. Light and dark mode follow the system.

## How it works

1. Open File Drop on the receiving device. It shows a QR code and a link, and the page stays open.
2. Scan the code (or open the link) on the sending device. Both screens show the same 6-digit code.
3. Pick files and send. The receiver confirms each batch, and the files go straight from one browser to the other over WebRTC.

Several devices can send to one receiver at the same time. Reloading the receiver gives a new QR code and new keys.

## Security

- Each session creates fresh ECDH P-256 keys in the browser. HKDF-SHA-256 derives one AES-256-GCM key per direction.
- The QR link carries a 16-byte hash of the receiver's public key, so a relay that swaps the key is detected and the sender stops.
- Both screens show a 6-digit code derived from both public keys, to rule out anyone in the middle.
- Every chunk is encrypted and bound to its file and position (header as AAD, nonce from file index and counter). Every file is checked with SHA-256 before it is kept.
- The part of the link after `#` is never sent to a server. The production build ships a strict Content Security Policy.

## Relay

WebRTC needs a signalling relay so the two browsers can find each other. File Drop uses the free public PeerJS relay (`wss://0.peerjs.com`) by default. It never sees file contents, but it is run by a third party and may be slow or unavailable. To use your own [PeerServer](https://github.com/peers/peerjs-server), set `VITE_RELAY_URL` at build time (for example `wss://relay.example.com/myapp`). The CSP follows that setting.

## Connecting across networks

The devices first try a direct WebRTC connection, using Google's and PeerJS's public STUN servers to find each other. When the two networks block that (for example mobile data on one device and a strict university or office Wi-Fi on the other), WebRTC falls back to PeerJS's free public TURN servers, which relay the data (still end-to-end encrypted) over UDP port 3478. Some networks block that too. For those, set a repository variable `ICE_SERVERS` to a JSON list of your own servers, for example a TURN server on port 443 over TLS:

```json
[{"urls": "turns:turn.example.com:443?transport=tcp", "username": "user", "credential": "secret"}]
```

Most TURN providers hand out short-lived passwords from an address instead. Set a repository variable `ICE_URL` to that address (it must return the JSON list, or an object with `iceServers`). The page fetches it when it opens, and the build adds its host to the Content Security Policy. For example, Metered's free plan gives an address like `https://<your-app>.metered.live/api/v1/turn/credentials?apiKey=<key>`. That key is visible to anyone who opens the site, so anyone could use your TURN quota.

## Speed meter

The header shows download and upload speed. During a transfer both are the real traffic of that transfer. Otherwise download comes from a 2.5-second test against `speedtest.bin`, an 8 MB file of random bytes made at build time and served next to the page, and upload is WebRTC's own estimate once the two devices are connected. A static site has nowhere to upload to, so upload shows "—" until then. Tap the meter to test download again.

## Storage

- Chrome and Edge on computers: the receiver picks a folder once per session and files are written straight to disk.
- Other browsers: each file is held in memory and downloaded when complete, so very large files depend on free memory. On Safari, files under 1 GB are best.

## Development

```
npm install
npm run dev            # local dev server
npm test               # unit and UI tests
npm run test:e2e       # real WebRTC transfers between two Node peers over a local relay
npm run build          # production build in dist/
npm run build:preview  # preview build with a simulated connection, in dist-preview/
```

`VITE_BASE` sets the base path (default `./`, which works under any GitHub Pages sub-path).

## Deploy to GitHub Pages

1. Push this folder to a GitHub repository (this one is [DoHaiSon/filedrop](https://github.com/DoHaiSon/filedrop)).
2. In the repository settings, under Pages, set Source to "GitHub Actions".
3. Optional: add a repository variable `RELAY_URL` to use your own relay.

`.github/workflows/pages.yml` runs the tests, builds and deploys on every push to `master` (or `main`). The site is then served at `https://<user>.github.io/<repo>/`, for this repository https://dohaison.github.io/filedrop/.

## Project layout

```
src/crypto.js       keys, HKDF, AES-GCM frames, verification code
src/framing.js      frame header, nonces, chunk sizes
src/transfer.js     protocol: hello, offer/accept, windowed chunks, resend, SHA-256 check
src/peer.js         PeerJS relay and data channel wrapper
src/storage.js      folder writing or in-memory download
src/i18n/           translations (en.js is the reference; every language has the same keys)
src/ui/             site shell, receiver and sender screens, styles, icons
src/preview/        simulated other device for the preview build
test/               unit, UI (jsdom) and end-to-end WebRTC tests
```

## Copyright and licence

Copyright (C) 2026 [Do Hai Son](https://dohaison.github.io/).

File Drop is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. See [LICENSE](LICENSE) for the full text.

Third-party parts keep their own licences: [PeerJS](https://github.com/peers/peerjs), [qrcode](https://github.com/soldair/node-qrcode) and [@noble/hashes](https://github.com/paulmillr/noble-hashes) (MIT), and icons from [Lucide](https://lucide.dev) (ISC).

## Disclaimer

File Drop is provided "as is", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and non-infringement (see sections 15 and 16 of the GPLv3).

You are responsible for the files you send and receive with File Drop and for using them lawfully, including copyright and privacy law where you live. The author is not liable for any loss of data, damage or misuse arising from the use of this software or of the public PeerJS relay it connects to by default.
