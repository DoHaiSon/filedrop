// Improves direct WebRTC connectivity on top of PeerJS without changing signaling.
//
// Two mechanisms borrowed from mature WebRTC implementations:
//   1. Queue remote ICE candidates that arrive before remoteDescription is set,
//      preventing InvalidStateError from silently dropping host or srflx paths.
//   2. Staged relay trickling (direct-first window). Hold back local and remote
//      relay candidates briefly while host and srflx candidates run connectivity
//      checks, then drop them if direct succeeds or release them immediately if
//      no direct candidates appear, ICE fails, or the window expires.

const RELAY_RE = /\btyp relay\b/i;

export function isRelayCandidate(cand) {
  const line = typeof cand === 'string' ? cand : cand?.candidate || '';
  return RELAY_RE.test(line);
}

export function enhanceIce(pc, { relayDelayMs = 2000 } = {}) {
  if (!pc || pc.__fdIceEnhanced) return pc;
  try { pc.__fdIceEnhanced = true; } catch { /* ignore non-extensible objects */ }

  const pendingRemote = [];
  const heldLocalRelay = [];
  const heldRemoteRelay = [];
  let directFound = false;
  let relayReleased = relayDelayMs <= 0;
  let relayTimer = null;

  const isConnected = () => pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed';

  const clearTimer = () => {
    if (relayTimer !== null) {
      clearTimeout(relayTimer);
      relayTimer = null;
    }
  };

  const origAdd = typeof pc.addIceCandidate === 'function' ? pc.addIceCandidate.bind(pc) : null;
  let origOnIce = typeof pc.onicecandidate === 'function' ? pc.onicecandidate : null;

  const safeAdd = (cand) => {
    if (!origAdd) return Promise.resolve();
    try {
      return Promise.resolve(origAdd(cand)).catch(() => {});
    } catch {
      return Promise.resolve();
    }
  };

  const startRelayTimer = () => {
    if (relayReleased || relayTimer !== null || isConnected()) return;
    relayTimer = setTimeout(releaseRelays, relayDelayMs);
  };

  const releaseRelays = () => {
    if (relayReleased) return;
    relayReleased = true;
    clearTimer();
    if (isConnected() || pc.iceConnectionState === 'closed') {
      heldLocalRelay.length = 0;
      heldRemoteRelay.length = 0;
      return;
    }
    const localBatch = heldLocalRelay.splice(0);
    for (const evt of localBatch) {
      try { origOnIce?.(evt); } catch { /* ignore handler errors */ }
    }
    if (pc.remoteDescription) {
      const remoteBatch = heldRemoteRelay.splice(0);
      for (const c of remoteBatch) safeAdd(c);
    }
  };

  const routeRemote = (cand) => {
    if (!pc.remoteDescription) {
      pendingRemote.push(cand);
      return Promise.resolve();
    }
    if (isRelayCandidate(cand) && !relayReleased) {
      if (isConnected()) return Promise.resolve();
      heldRemoteRelay.push(cand);
      startRelayTimer();
      return Promise.resolve();
    }
    return safeAdd(cand);
  };

  const flushPendingRemote = () => {
    if (!pc.remoteDescription || !pendingRemote.length) return;
    const batch = pendingRemote.splice(0);
    for (const c of batch) routeRemote(c);
  };

  const wrapOnIce = (evt) => {
    const line = evt?.candidate?.candidate || '';
    if (line) {
      if (isRelayCandidate(evt.candidate) && !relayReleased) {
        if (isConnected()) return;
        heldLocalRelay.push(evt);
        startRelayTimer();
        return;
      }
      if (!isRelayCandidate(evt.candidate)) directFound = true;
      try { origOnIce?.(evt); } catch { /* ignore handler errors */ }
      return;
    }
    // Gathering completed: if no direct candidate was ever gathered, do not wait.
    if (!directFound && !relayReleased) releaseRelays();
    try { origOnIce?.(evt); } catch { /* ignore handler errors */ }
  };

  // Intercept PeerJS assigning pc.onicecandidate either before or after enhanceIce().
  try {
    Object.defineProperty(pc, 'onicecandidate', {
      configurable: true,
      enumerable: true,
      get: () => origOnIce,
      set: (fn) => { origOnIce = typeof fn === 'function' ? fn : null; },
    });
  } catch {
    // Fallback if onicecandidate cannot be redefined on this object.
    pc.onicecandidate = wrapOnIce;
  }

  // Ensure the wrapper actually receives events when PeerJS sets onicecandidate via property.
  if (typeof pc.addEventListener === 'function') {
    pc.addEventListener('icecandidate', wrapOnIce);
    // Avoid double-calling origOnIce from the native onicecandidate slot.
    try {
      const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(pc) || {}, 'onicecandidate');
      if (desc?.set) desc.set.call(pc, null);
    } catch { /* ignore */ }
  } else {
    try {
      const cur = origOnIce;
      origOnIce = cur;
      wrapOnIce.__fdWrapped = true;
    } catch { /* ignore */ }
  }

  if (origAdd) {
    pc.addIceCandidate = (cand) => routeRemote(cand);
  }

  if (typeof pc.setRemoteDescription === 'function') {
    const origSetRemote = pc.setRemoteDescription.bind(pc);
    pc.setRemoteDescription = async (...args) => {
      const res = await origSetRemote(...args);
      flushPendingRemote();
      if (relayReleased && pc.remoteDescription && heldRemoteRelay.length) {
        const batch = heldRemoteRelay.splice(0);
        for (const c of batch) safeAdd(c);
      }
      return res;
    };
  }

  pc.addEventListener?.('signalingstatechange', () => {
    flushPendingRemote();
    if (relayReleased && pc.remoteDescription && heldRemoteRelay.length) {
      const batch = heldRemoteRelay.splice(0);
      for (const c of batch) safeAdd(c);
    }
  });

  pc.addEventListener?.('iceconnectionstatechange', () => {
    const s = pc.iceConnectionState;
    if (s === 'connected' || s === 'completed' || s === 'closed') {
      clearTimer();
      heldLocalRelay.length = 0;
      heldRemoteRelay.length = 0;
    } else if (s === 'failed' || s === 'disconnected') {
      releaseRelays();
    }
  });

  return pc;
}
