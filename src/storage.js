// Where received files go.
// Every file is saved as a normal download, so it lands in the Downloads folder on every
// system (Windows, macOS, Linux, Android, iPhone). Until then it is held here:
// 1. On disk, in the browser's private storage for this site (Origin Private File System),
//    where the browser offers it: memory stays flat however many or large the files are.
// 2. Otherwise in memory.
// Everything held here is for the Download buttons of this tab only. It is released as
// soon as the tab closes, and whatever a closed or crashed tab left behind is removed the
// next time the page opens.
const TMP = 'file-drop-tmp';
const tabId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const lockName = (id) => 'file-drop-tmp-' + id;
const DAY = 24 * 60 * 60 * 1000;

const urls = new Set();
let tabDirP = null;
let diskOk = null;

const nav = () => globalThis.navigator || {};

function hasDisk() {
  return typeof nav().storage?.getDirectory === 'function' &&
    typeof globalThis.FileSystemFileHandle?.prototype?.createWritable === 'function';
}

// While this tab is open it holds a lock named after its folder, so another tab never
// removes files that are still in use.
let lockHeld = false;
function holdLock() {
  if (lockHeld || !nav().locks?.request) return;
  lockHeld = true;
  nav().locks.request(lockName(tabId), () => new Promise(() => {})).catch(() => {});
}

async function tmpRoot() {
  const root = await nav().storage.getDirectory();
  return root.getDirectoryHandle(TMP, { create: true });
}

function tabDir() {
  if (!tabDirP) {
    holdLock();
    tabDirP = tmpRoot().then((d) => d.getDirectoryHandle(tabId, { create: true }));
    tabDirP.catch(() => { tabDirP = null; });
  }
  return tabDirP;
}

// Removes what tabs that are no longer open left behind.
export async function cleanLeftovers() {
  if (!hasDisk()) return;
  try {
    const dir = await tmpRoot();
    const names = [];
    for await (const name of dir.keys()) if (name !== tabId) names.push(name);
    for (const name of names) {
      let gone;
      if (nav().locks?.request) gone = await nav().locks.request(lockName(name), { ifAvailable: true }, (l) => !!l);
      else gone = Date.now() - parseInt(name.split('-')[0], 36) > DAY;
      if (gone) await dir.removeEntry(name, { recursive: true }).catch(() => {});
    }
  } catch { /* private browsing or storage turned off: nothing was kept */ }
}

// Frees everything this tab holds. Runs when the tab closes.
export function releaseAll() {
  for (const u of urls) URL.revokeObjectURL(u);
  urls.clear();
  if (tabDirP) {
    tabDirP.then(() => tmpRoot()).then((d) => d.removeEntry(tabId, { recursive: true })).catch(() => {});
    tabDirP = null;
  }
}

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('pagehide', (e) => { if (!e.persisted) releaseAll(); });
}

// True when files go to disk while they arrive, so a huge file does not fill memory.
export function canStreamToDisk() {
  return diskOk !== false && hasDisk();
}

export function isSafari() {
  const ua = nav().userAgent || '';
  return /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua);
}

function keepUrl(blob) {
  const url = URL.createObjectURL(blob);
  urls.add(url);
  return url;
}

async function diskSink(meta) {
  const dir = await tabDir();
  const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  const remove = () => dir.removeEntry(name).catch(() => {});
  return {
    write: (u8) => w.write(u8),
    close: async () => {
      await w.close();
      const file = await fh.getFile();
      const blob = meta.type ? file.slice(0, file.size, meta.type) : file;
      const url = keepUrl(blob);
      return { kind: 'memory', name: meta.name, url, blob, size: file.size, dispose: () => { forget(url); return remove(); } };
    },
    abort: () => { w.abort().catch(() => {}).finally(remove); },
  };
}

function memorySink(meta) {
  let parts = [];
  return {
    write: async (u8) => { parts.push(u8); },
    close: async () => {
      const blob = new Blob(parts, { type: meta.type || 'application/octet-stream' });
      parts = null;
      const url = keepUrl(blob);
      return { kind: 'memory', name: meta.name, url, blob, size: blob.size, dispose: () => { forget(url); } };
    },
    abort: () => { parts = null; },
  };
}

export async function openSink(meta) {
  if (canStreamToDisk()) {
    try {
      return await diskSink(meta);
    } catch {
      diskOk = false; // private browsing, storage full or blocked: use memory from now on
    }
  }
  return memorySink(meta);
}

// Frees one received file once nobody can download it any more.
export function forget(url) {
  if (urls.delete(url)) URL.revokeObjectURL(url);
}

// iPhone and iPad (every browser there is Safari underneath). Safari on these opens a
// downloaded PDF or picture in the same tab, which ends the page and every transfer on it.
export function isIOS() {
  const n = nav();
  const ua = n.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (n.maxTouchPoints || 0) > 1);
}

// Saves one received file when the person taps its button. On iPhone and iPad it opens the
// share sheet (Save to Files, Save Image), and otherwise a download that never replaces
// this page: a plain binary type so the browser cannot show it inline, in a new tab.
export async function saveReceived(result) {
  const blob = result.blob;
  if (isIOS() && blob) {
    const file = new File([blob], result.name, { type: blob.type || 'application/octet-stream' });
    const n = nav();
    if (n.canShare && n.canShare({ files: [file] })) {
      try { await n.share({ files: [file] }); return; } catch (e) { if (e?.name === 'AbortError') return; }
    }
    const url = keepUrl(new Blob([blob], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url; a.download = result.name; a.target = '_blank'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    return;
  }
  triggerDownload(result.url, result.name);
}

export function triggerDownload(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.target = '_blank'; // a browser that ignores download opens a new tab, never this one
  document.body.appendChild(a);
  a.click();
  a.remove();
}
