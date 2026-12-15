// Which path WebRTC picked: 'local' (same Wi-Fi or Ethernet), 'direct' (straight across
// the internet) or 'relay' (through a TURN server; the data stays end-to-end encrypted).
// WebRTC tries them in that order by itself; this only reports the result.
export async function connectionRoute(pc) {
  return (await connectionInfo(pc))?.route || null;
}

// The route plus how the data travels on it: 'udp', 'tcp' or 'tls' (TCP and TLS relays
// are much slower on a lossy network than UDP).
export async function connectionInfo(pc) {
  if (!pc?.getStats) return null;
  const stats = await pc.getStats();
  const all = new Map();
  stats.forEach((r) => all.set(r.id, r));
  let pair = null;
  stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = all.get(r.selectedCandidatePairId); });
  if (!pair) stats.forEach((r) => { if (!pair && r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
  if (!pair) return null;
  const lc = all.get(pair.localCandidateId);
  const a = lc?.candidateType;
  const b = all.get(pair.remoteCandidateId)?.candidateType;
  if (!a || !b) return null;
  const proto = String((a === 'relay' && lc.relayProtocol) || lc.protocol || '').toLowerCase() || null;
  const rtt = Number.isFinite(pair.currentRoundTripTime) ? Math.round(pair.currentRoundTripTime * 1000) : null;
  let route = 'direct';
  if (a === 'relay' || b === 'relay') route = 'relay';
  else if (a === 'host' && (b === 'host' || b === 'prflx')) route = 'local';
  return { route, proto, rtt };
}

// Turn a PeerJS DataConnection (serialization 'raw') into a channel for transfer.js.
