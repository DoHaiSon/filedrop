// Which path WebRTC picked: 'local' (same Wi-Fi or Ethernet), 'direct' (straight across
// the internet) or 'relay' (through a TURN server; the data stays end-to-end encrypted).
// WebRTC tries them in that order by itself; this only reports the result.
export async function connectionRoute(pc) {
  if (!pc?.getStats) return null;
  const stats = await pc.getStats();
  const all = new Map();
  stats.forEach((r) => all.set(r.id, r));
  let pair = null;
  stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = all.get(r.selectedCandidatePairId); });
  if (!pair) stats.forEach((r) => { if (!pair && r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
  if (!pair) return null;
  const a = all.get(pair.localCandidateId)?.candidateType;
  const b = all.get(pair.remoteCandidateId)?.candidateType;
  if (!a || !b) return null;
  if (a === 'relay' || b === 'relay') return 'relay';
  if (a === 'host' && (b === 'host' || b === 'prflx')) return 'local';
  return 'direct';
}

// Turn a PeerJS DataConnection (serialization 'raw') into a channel for transfer.js.
