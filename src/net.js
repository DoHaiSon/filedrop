// The network layer the screens use. Normally the real PeerJS/WebRTC one; with ?demo in
// the address the other device is simulated inside the page instead (see preview/peer-mock.js),
// which is how the README's demo is recorded. The simulation loads only when asked for.
import * as real from './peer.js';

export const net = { startReceiver: real.startReceiver, connectSender: real.connectSender, receiverKeys: real.receiverKeys };
export const DEMO = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

export async function useDemoNet() {
  Object.assign(net, await import('./preview/peer-mock.js'));
}
