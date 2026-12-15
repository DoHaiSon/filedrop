<p align="center">
  <img src="docs/logo.svg" width="80" height="80" alt="File Drop logo">
</p>

<h1 align="center">File Drop</h1>

<p align="center">
  Scan a QR code, send files straight from one browser to another.<br>
  <a href="https://dohaison.github.io/filedrop/"><b>Open File Drop</b></a> ·
  <a href="https://dohaison.github.io/filedrop/?demo">Try the demo</a> ·
  <a href="https://dohaison.github.io/filedrop/how.html">How it works</a> ·
  <a href="https://dohaison.github.io/filedrop/security.html">Security</a> ·
  <a href="https://dohaison.github.io/filedrop/faq.html">FAQ</a>
</p>

<p align="center">
  <a href="https://github.com/DoHaiSon/filedrop/actions/workflows/pages.yml"><img alt="Build and deploy" src="https://img.shields.io/github/actions/workflow/status/DoHaiSon/filedrop/pages.yml?branch=master&style=flat-square&label=deploy"></a>
  <a href="https://dohaison.github.io/filedrop/"><img alt="Live" src="https://img.shields.io/badge/site-live-0060df?style=flat-square"></a>
  <a href="LICENSE"><img alt="License: GPL v3" src="https://img.shields.io/badge/license-GPLv3-blue?style=flat-square"></a>
  <img alt="WebRTC" src="https://img.shields.io/badge/WebRTC-PeerJS-333333?style=flat-square&logo=webrtc&logoColor=white">
  <img alt="AES-256-GCM" src="https://img.shields.io/badge/E2E-AES--256--GCM-15803d?style=flat-square">
  <img alt="9 languages" src="https://img.shields.io/badge/languages-9-ea580c?style=flat-square">
</p>

<p align="center">
  <img src="docs/demo.gif" alt="Receiving three files in File Drop: scan, accept, transfer, download" width="100%">
</p>

## Features

- ⚡ **Direct:** device to device over WebRTC, same network first, then direct, then a relay.
- 🔒 **End-to-end encrypted:** fresh keys every session and a 6-digit code to compare.
- ♾️ **No account, no upload, no size limit.**
- 👥 **Many senders at once** to one QR code.
- 🌐 **9 languages**, light and dark mode, phones and computers.

## Use it

1. Open File Drop on the device that should **receive**. It shows a QR code.
2. Scan it with the device that has the files and pick them.
3. Check that both screens show the same code, then accept.

## Develop

```
npm install
npm run dev
npm test
```

Build, deploy, project layout and security details: [docs/development.md](docs/development.md). Setting up a TURN relay: [docs/relays.md](docs/relays.md).

## Licence and disclaimer

Copyright (C) 2026 [Do Hai Son](https://dohaison.github.io/). Free software under the [GNU GPL v3](LICENSE).

Provided "as is", without warranty of any kind. You are responsible for the files you send and receive and for using them lawfully. The author is not liable for any loss, damage or misuse.
