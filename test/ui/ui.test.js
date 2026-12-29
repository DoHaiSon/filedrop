// @vitest-environment jsdom
// Drives the real receiver and sender pages in jsdom. The relay is replaced by an
// in-memory channel; everything else (keys, protocol, DOM) is the real code.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { channelPair } from '../unit/helpers.js';
import { File as NodeFile } from 'node:buffer'; // jsdom's File has no arrayBuffer()

const hooks = vi.hoisted(() => ({ onChannel: null, sessionId: null, connect: null }));
vi.mock('../../src/peer.js', () => ({
  startReceiver: (sessionId, { onChannel, onStatus }) => { hooks.onChannel = onChannel; hooks.sessionId = sessionId; setTimeout(() => onStatus('online'), 0); return { stop() {} }; },
  connectSender: (sessionId) => hooks.connect(sessionId),
  receiverKeys: async () => (await import('../../src/crypto.js')).createIdentity(),
}));

const { runReceiver } = await import('../../src/ui/receiver.js');
const { buildShell } = await import('../../src/ui/site.js');
const { setLang } = await import('../../src/i18n/index.js');
const { runSender } = await import('../../src/ui/sender.js');
const { parseReceiverLink } = await import('../../src/id.js');
const { SenderSession, ReceiverSession } = await import('../../src/transfer.js');
const { createIdentity, keyHash } = await import('../../src/crypto.js');

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await tick(); } }

beforeEach(async () => {
  document.body.innerHTML = '<header id="site-header"></header><section id="role"></section><main id="app"></main><div id="info"></div><footer id="site-footer"></footer>';
  await setLang('en');
  buildShell();
  HTMLDialogElement.prototype.showModal ||= function () { this.open = true; };
  HTMLDialogElement.prototype.close ||= function () { this.open = false; };
  URL.createObjectURL ||= () => 'blob:test';
  HTMLAnchorElement.prototype.click = () => {};
});

describe('receiver page', () => {
  it('shows role, QR, link with copy button, then confirms and receives a batch', async () => {
    const root = document.getElementById('app');
    await runReceiver(root);
    expect(document.documentElement.dataset.role).toBe('receiver');
    expect(document.title).toBe('File Drop');
    expect(document.querySelector('#role .mode.active').textContent).toContain('Receive');
    expect(document.querySelector('#role .mode.active').tagName).toBe('BUTTON');
    expect(document.querySelector('#role .mode.active').getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.qr svg')).not.toBeNull();
    const link = root.querySelector('input.link').value;
    const target = parseReceiverLink(link);
    expect(target.sessionId).toBe(hooks.sessionId);
    expect([...root.querySelectorAll('button')].some((b) => b.textContent === 'Copy link')).toBe(true);
    await until(() => root.querySelector('.status').textContent.includes('Ready to receive'));

    // a phone connects
    const [phone, page] = channelPair();
    hooks.onChannel(page);
    const s = new SenderSession(phone, { identity: await createIdentity(), expectedKeyHash: target.keyHash, name: 'Chrome · Android' });
    const code = await s.start();
    await until(() => root.querySelector('.sender h3').textContent === 'Chrome · Android');
    expect(root.querySelector('.sender .code').textContent.replace(' ', '')).toBe(code);

    const sending = s.sendBatch([new NodeFile([new Uint8Array(5000)], 'báo cáo.pdf')]);
    await until(() => document.querySelector('dialog.confirm'));
    const dlg = document.querySelector('dialog.confirm');
    expect(dlg.textContent).toContain('Receive files from “Chrome · Android”?');
    expect(dlg.textContent).toContain('báo cáo.pdf');
    expect(dlg.textContent).not.toMatch(/null|undefined/);
    expect(dlg.querySelector('.code').textContent.replace(' ', '')).toBe(code);
    [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Receive').click();
    const res = await sending;
    expect(res.accepted).toBe(true);
    await until(() => root.querySelector('.sender .files li.ok'));
    expect(root.querySelector('.sender .files li.ok').textContent).toContain('báo cáo.pdf');
  });

  it('a second scan from the same browser reuses its card, another browser gets its own', async () => {
    const root = document.getElementById('app');
    await runReceiver(root);
    const target = parseReceiverLink(root.querySelector('input.link').value);
    await until(() => root.querySelector('.status').textContent.includes('Ready to receive'));
    const join = async (tag, name) => {
      const [phone, page] = channelPair();
      hooks.onChannel(page);
      const s = new SenderSession(phone, { identity: await createIdentity(), expectedKeyHash: target.keyHash, name, opts: { deviceTag: tag } });
      await s.start();
      return s;
    };
    const first = await join('aaa', 'Safari · iPhone');
    await until(() => root.querySelectorAll('.sender h3')[0]?.textContent === 'Safari · iPhone');
    first.leave();
    await until(() => root.querySelector('.sender.gone'));
    await join('aaa', 'Safari · iPhone');
    await until(() => !root.querySelector('.sender.gone'));
    expect(root.querySelectorAll('.sender').length).toBe(1);
    await join('bbb', 'Chrome · Windows');
    await until(() => root.querySelectorAll('.sender').length === 2);
  });

  it('two live tabs of the same browser show as one device', async () => {
    const root = document.getElementById('app');
    await runReceiver(root);
    const target = parseReceiverLink(root.querySelector('input.link').value);
    await until(() => root.querySelector('.status').textContent.includes('Ready to receive'));
    const join = async (tag, name) => {
      const [phone, page] = channelPair();
      hooks.onChannel(page);
      const s = new SenderSession(phone, { identity: await createIdentity(), expectedKeyHash: target.keyHash, name, opts: { deviceTag: tag } });
      await s.start();
      return s;
    };
    await join('ccc', 'Edge · Windows');
    await until(() => root.querySelectorAll('.sender h3')[0]?.textContent === 'Edge · Windows');
    await join('ccc', 'Edge · Windows');
    await tick(300);
    expect(root.querySelectorAll('.sender').length).toBe(1);
  });

  it('a rejected batch shows on the sender card', async () => {
    const root = document.getElementById('app');
    await runReceiver(root);
    const target = parseReceiverLink(root.querySelector('input.link').value);
    const [phone, page] = channelPair();
    hooks.onChannel(page);
    const s = new SenderSession(phone, { identity: await createIdentity(), expectedKeyHash: target.keyHash, name: 'iPhone' });
    await s.start();
    const sending = s.sendBatch([new NodeFile([new Uint8Array(10)], 'a.txt')]);
    await until(() => document.querySelector('dialog.confirm'), 15000);
    [...document.querySelectorAll('dialog.confirm button')].find((b) => b.textContent === 'Decline').click();
    expect((await sending).accepted).toBe(false);
  }, 30000);
});

describe('sender page', () => {
  it('without a link asks for one and rejects a bad link', async () => {
    const root = document.getElementById('app');
    runSender(root, null);
    expect(document.documentElement.dataset.role).toBe('sender');
    expect(document.querySelector('#role .mode.active').textContent).toContain('Send');
    expect(document.querySelector('#role .mode:not(.active)').textContent).toContain('Receive');
    expect(document.title).toBe('File Drop');
    const input = root.querySelector('input.link');
    input.value = 'https://example.com/khong-phai-link';
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(root.querySelector('.warn').hidden).toBe(false);
  });

  it('connects, shows the code and sends chosen files', async () => {
    const rid = await createIdentity();
    let receiver;
    const got = [];
    hooks.connect = async () => {
      const [mine, theirs] = channelPair();
      receiver = new ReceiverSession(theirs, { identity: rid, name: 'Chrome · Mac' });
      receiver.on('offer', (o) => receiver.accept(o.batch, (m) => ({ write: async (u8) => got.push(u8.length), close: async () => ({}) })));
      receiver.start();
      return { channel: mine };
    };
    const root = document.getElementById('app');
    runSender(root, { sessionId: 'AAAAAAAAAAAAAAAAAAAAAA', keyHash: await keyHash(rid.pub) });
    await until(() => root.querySelector('.codebox:not([hidden]) .code'));
    expect(root.querySelector('.codebox .code').textContent.replace(' ', '')).toBe(receiver.code);
    expect(root.querySelector('.status').textContent).toContain('Chrome · Mac');
    const input = root.querySelector('input[type=file]');
    Object.defineProperty(input, 'files', { value: [new NodeFile([new Uint8Array(3000)], 'x.bin')], configurable: true });
    input.dispatchEvent(new Event('change'));
    const btn = [...root.querySelectorAll('button')].find((b) => b.textContent.startsWith('Send 1 file'));
    btn.click();
    await until(() => root.querySelector('.status:last-of-type') && /Sent 1 file/.test(root.textContent));
    expect(got.reduce((a, b) => a + b, 0)).toBe(3000);
  });

  it('each pick adds to the list, duplicates are skipped and a file can be removed', async () => {
    const rid = await createIdentity();
    hooks.connect = async () => {
      const [mine, theirs] = channelPair();
      new ReceiverSession(theirs, { identity: rid, name: 'PC' }).start();
      return { channel: mine };
    };
    const root = document.getElementById('app');
    runSender(root, { sessionId: 'AAAAAAAAAAAAAAAAAAAAAA', keyHash: await keyHash(rid.pub) });
    await until(() => root.querySelector('.codebox:not([hidden]) .code'));
    const input = root.querySelector('input[type=file]');
    expect(input.hasAttribute('multiple')).toBe(true);
    const a = new NodeFile([new Uint8Array(10)], 'a.jpg');
    const b = new NodeFile([new Uint8Array(20)], 'b.jpg');
    const pick = (files) => {
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      input.dispatchEvent(new Event('change'));
    };
    pick([a]);
    pick([b, a]);
    const names = () => [...root.querySelectorAll('.files li .name')].map((n) => n.textContent);
    expect(names()).toEqual(['a.jpg', 'b.jpg']);
    expect(root.querySelector('button.wide').textContent).toContain('Send 2 file');
    root.querySelector('.files li .remove').click();
    expect(names()).toEqual(['b.jpg']);
  });

  it('files picked while a batch is on its way wait in the queue and go next', async () => {
    const rid = await createIdentity();
    const offers = [];
    const got = [];
    hooks.connect = async () => {
      const [mine, theirs] = channelPair();
      const receiver = new ReceiverSession(theirs, { identity: rid, name: 'PC' });
      // The receiver answers each offer only when the test says so.
      receiver.on('offer', (o) => offers.push(() => receiver.accept(o.batch, (m) => ({ write: async () => {}, close: async () => { got.push(m.name); return {}; } }))));
      receiver.start();
      return { channel: mine };
    };
    const root = document.getElementById('app');
    runSender(root, { sessionId: 'AAAAAAAAAAAAAAAAAAAAAA', keyHash: await keyHash(rid.pub) });
    await until(() => root.querySelector('.codebox:not([hidden]) .code'));
    const input = root.querySelector('input[type=file]');
    const pick = (name) => {
      Object.defineProperty(input, 'files', { value: [new NodeFile([new Uint8Array(1000)], name)], configurable: true });
      input.dispatchEvent(new Event('change'));
    };
    const sendBtn = () => root.querySelector('button.wide');
    pick('one.bin');
    sendBtn().click();
    await until(() => offers.length === 1);
    pick('two.bin');
    expect(sendBtn().disabled).toBe(false);
    expect(sendBtn().textContent).toContain('Add 1 file(s) to the queue');
    sendBtn().click();
    expect(root.querySelector('.upnext').hidden).toBe(false);
    expect(root.querySelector('.upnext').textContent).toContain('two.bin');
    offers[0]();
    await until(() => offers.length === 2);
    expect(root.querySelector('.upnext').hidden).toBe(true);
    offers[1]();
    await until(() => got.length === 2);
    expect(got).toEqual(['one.bin', 'two.bin']);
  });

  it('a link whose key does not match stops with a warning', async () => {
    hooks.connect = async () => {
      const [mine, theirs] = channelPair();
      const r = new ReceiverSession(theirs, { identity: await createIdentity(), name: 'Impostor' });
      r.start().catch(() => {});
      return { channel: mine };
    };
    const root = document.getElementById('app');
    runSender(root, { sessionId: 'AAAAAAAAAAAAAAAAAAAAAA', keyHash: new Uint8Array(16) });
    await until(() => root.querySelector('.status[data-state="bad"]'));
    expect(root.querySelector('.status').textContent).toContain("doesn't match the QR code");
  });
});

describe('languages', () => {
  it('switching language updates the page in place and keeps the session', async () => {
    const root = document.getElementById('app');
    await runReceiver(root);
    const link = root.querySelector('input.link').value;
    await until(() => root.querySelector('.status').textContent.includes('Ready to receive'));
    const sel = document.getElementById('lang-top');
    sel.value = 'vi';
    sel.dispatchEvent(new Event('change'));
    await until(() => document.documentElement.lang === 'vi');
    expect(root.querySelector('.status').textContent).toContain('Sẵn sàng nhận');
    expect(document.querySelector('#role .mode.active').textContent).toContain('Nhận file về thiết bị này');
    expect(document.title).toBe('File Drop');
    expect(document.querySelector('#site-footer a[rel~=author]').getAttribute('href')).toBe('https://dohaison.github.io/');
    expect(document.getElementById('site-footer').textContent).toContain('Mã nguồn');
    expect(document.getElementById('site-footer').textContent).toContain('2026 Do Hai Son');
    expect(root.querySelector('input.link').value).toBe(link);
    expect(document.querySelector('#site-header .mainnav').textContent).toContain('Giới thiệu');
    await setLang('ja');
    expect(document.querySelector('#role .modes').getAttribute('aria-label')).toBe('このデバイスで何をしますか？');
    await setLang('en');
  });
});

describe('first-visit guide', () => {
  it('shows once, and not again after Got it', async () => {
    localStorage.clear();
    const { setRole } = await import('../../src/ui/site.js');
    setRole('receiver');
    expect(document.querySelector('.tour')).not.toBeNull();
    expect(document.querySelector('.tour-pointer')).not.toBeNull();
    [...document.querySelectorAll('.tour button')].find((b) => b.textContent === 'Got it').click();
    expect(document.querySelector('.tour')).toBeNull();
    setRole('sender');
    expect(document.querySelector('.tour')).toBeNull();
  });
});

describe('header speed meter', () => {
  it('shows only while a file transfer is under way', async () => {
    const { countBytes, beginTransfer } = await import('../../src/speed.js');
    const box = document.querySelector('#site-header .speed');
    expect(box.querySelectorAll('.sp').length).toBe(2);
    countBytes('down', 300); // a keep-alive ping
    await new Promise((r) => setTimeout(r, 1100));
    expect(box.hidden).toBe(true);
    const end = beginTransfer('down');
    countBytes('down', 200_000);
    await new Promise((r) => setTimeout(r, 1100));
    expect(box.hidden).toBe(false);
    expect(box.querySelector('.sp-down .sp-val').textContent).toMatch(/b\/s$/);
    end();
    await new Promise((r) => setTimeout(r, 1100));
    expect(box.hidden).toBe(true);
  }, 12000);
});

describe('footer', () => {
  it('shows copyright, source and disclaimer links and a back-to-top arrow', () => {
    const foot = document.getElementById('site-footer');
    expect(foot.querySelector('a[href="https://github.com/DoHaiSon/filedrop"]').textContent).toBe('Source code');
    expect(foot.textContent).not.toContain('GPLv3');
    expect(foot.querySelector('a[href$="DISCLAIMER.md"]').textContent).toBe('Disclaimer');
    expect(foot.querySelector('.foot-top').getAttribute('aria-label')).toBe('Back to top');
    expect(foot.querySelector('.navlink')).toBe(null); // no page links in the footer
    expect(foot.querySelector('.disclaimer')).toBe(null);
  });
});

describe('mode switch', () => {
  it('asks the page to switch without a link, and only for the other mode', async () => {
    const { setRole, onModeChoose } = await import('../../src/ui/site.js');
    const picked = [];
    onModeChoose((m) => picked.push(m));
    setRole('receiver');
    const hashBefore = location.hash;
    document.querySelector('#role .mode.active').click();
    document.querySelector('#role .mode:not(.active)').click();
    expect(picked).toEqual(['sender']);
    expect(location.hash).toBe(hashBefore);
  });
});

describe('guide', () => {
  it('stays when the page is scrolled or the mode changes, until Got it', async () => {
    localStorage.clear();
    const { setRole } = await import('../../src/ui/site.js');
    setRole('receiver');
    window.scrollY = 200;
    window.dispatchEvent(new Event('scroll'));
    expect(document.querySelector('.tour')).not.toBeNull();
    window.scrollY = 0;
    setRole('sender');
    expect(document.querySelector('.tour')).not.toBeNull();
    [...document.querySelectorAll('.tour button')].find((b) => b.textContent === 'Got it').click();
    expect(document.querySelector('.tour')).toBeNull();
    setRole('receiver');
    expect(document.querySelector('.tour')).toBeNull();
  });
});

describe('pages about the app', () => {
  it('each page shows its own content, and the home page none of it', async () => {
    expect(document.getElementById('info').textContent).toBe('');
    const nav = [...document.querySelectorAll('#site-header .mainnav a')].map((a) => a.getAttribute('href'));
    expect(nav).toEqual(['how.html', 'about.html']);
    for (const [page, text] of [['how', 'Scan with the sending device'], ['how', 'Security, in plain words'], ['how', "can't connect"], ['about', 'independent project by Do Hai Son']]) {
      document.body.innerHTML = '<header id="site-header"></header><main id="info"></main><footer id="site-footer"></footer>';
      buildShell(page);
      expect(document.getElementById('info').textContent).toContain(text);
      expect(document.querySelector('#site-header .navlink.active').getAttribute('href')).toBe(page + '.html');
      expect(document.querySelector('#info .page-cta a.btn').getAttribute('href')).toBe('./');
    }
    expect(document.querySelector('#info a[rel~=author]').getAttribute('href')).toBe('https://dohaison.github.io/');
  });
});

describe('theme toggle', () => {
  it('switches light/dark in place and remembers the choice', () => {
    const btn = document.querySelector('#site-header .theme-toggle');
    expect(btn).not.toBe(null);
    const before = document.documentElement.dataset.theme || 'light';
    btn.click();
    const after = document.documentElement.dataset.theme;
    expect(after).not.toBe(before === 'dark' ? 'dark' : undefined);
    expect(['light', 'dark']).toContain(after);
    expect(localStorage.getItem('file-drop.theme')).toBe(after);
    btn.click();
    expect(document.documentElement.dataset.theme).not.toBe(after);
    expect(btn.getAttribute('aria-label')).toMatch(/Switch to|切换|ライト|ダーク|모드|Chuyển/);
  });
});

describe('folders and download-all zip', () => {
  it('shows Download all (.zip) on receiver after 2 files arrive and downloads the zip', async () => {
    const root = document.getElementById('app');
    await runReceiver(root);
    const target = parseReceiverLink(root.querySelector('input.link').value);
    const [phone, page] = channelPair();
    hooks.onChannel(page);
    const s = new SenderSession(phone, { identity: await createIdentity(), expectedKeyHash: target.keyHash, name: 'Pixel' });
    await s.start();
    await until(() => root.querySelector('.sender h3')?.textContent === 'Pixel');

    const sending = s.sendBatch([
      new NodeFile([new Uint8Array([1, 2, 3])], 'a.bin'),
      new NodeFile([new Uint8Array([4, 5, 6])], 'b.bin'),
    ]);
    await until(() => document.querySelector('dialog.confirm'));
    [...document.querySelectorAll('dialog.confirm button')].find((b) => b.textContent === 'Receive').click();
    await sending;
    await until(() => root.querySelectorAll('.sender .files li.ok').length === 2);

    const dlAll = root.querySelector('.sender .dl-all');
    expect(dlAll).not.toBeNull();
    expect(dlAll.hidden).toBe(false);
    expect(dlAll.textContent).toContain('Download all (.zip)');

    const downloads = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
    try {
      dlAll.click();
      await until(() => downloads.includes('filedrop-files.zip'));
      expect(downloads).toContain('filedrop-files.zip');
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  it('auto-zips a picked folder on the sender into <folder>.zip', async () => {
    const rxId = await createIdentity();
    const rxHash = await keyHash(rxId.pub);
    const [sCh, rCh] = channelPair();
    hooks.connect = async () => ({ channel: sCh });
    const rx = new ReceiverSession(rCh, { identity: rxId, name: 'Laptop' });
    rx.start().catch(() => {});

    const root = document.getElementById('app');
    runSender(root, { sessionId: 'abcd1234', keyHash: rxHash });
    await until(() => root.querySelector('#pick-dir'));

    const f1 = new NodeFile([new TextEncoder().encode('hello')], 'one.txt');
    const f2 = new NodeFile([new TextEncoder().encode('world')], 'two.txt');
    Object.defineProperty(f1, 'webkitRelativePath', { value: 'photos/one.txt' });
    Object.defineProperty(f2, 'webkitRelativePath', { value: 'photos/sub/two.txt' });

    const dirInput = root.querySelector('#pick-dir');
    Object.defineProperty(dirInput, 'files', { value: [f1, f2], configurable: true });
    dirInput.dispatchEvent(new Event('change'));

    await until(() => root.querySelector('.files li .name')?.textContent === 'photos.zip');
    expect(root.querySelector('.files li .name').textContent).toBe('photos.zip');
  });
});
