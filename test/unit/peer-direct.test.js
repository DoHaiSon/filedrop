import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { connectSender, startReceiver } from '../../src/peer.js';
import { hasRelay } from '../../src/ice.js';

function makeFakeConn(peerId, cfg) {
  const conn = new EventEmitter();
  conn.peer = peerId;
  conn.open = false;
  conn.config = cfg;
  conn.dataChannel = Object.assign(new EventEmitter(), {
    binaryType: 'arraybuffer',
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    addEventListener(t, f) { this.on(t, f); },
    removeEventListener(t, f) { this.off(t, f); },
    send() {},
  });
  conn.peerConnection = Object.assign(new EventEmitter(), {
    iceConnectionState: 'new',
    iceGatheringState: 'complete',
    connectionState: 'new',
    addEventListener(t, f) { this.on(t, f); },
    removeEventListener(t, f) { this.off(t, f); },
    getConfiguration: () => cfg,
  });
  conn.close = () => conn.emit('close');
  return conn;
}

describe('two-phase direct-first WebRTC ICE', () => {
  const FULL_OPTIONS = {
    host: 'example.test',
    port: 443,
    secure: true,
    path: '/',
    key: 'peerjs',
    config: {
      iceServers: [
        { urls: 'stun:stun.cloudflare.com:3478' },
        { urls: 'turns:turn.example.com:443?transport=tcp', username: 'u', credential: 'p' },
      ],
    },
  };

  it('connects in phase 1 with STUN-only config and never triggers phase 2', async () => {
    const attempts = [];
    class FakePeer extends EventEmitter {
      constructor(_id, options) {
        super();
        this.options = options;
        this.destroyed = false;
        this.disconnected = false;
        setTimeout(() => this.emit('open'), 0);
      }
      connect(peerId, opts) {
        const cfg = this.options.config;
        const conn = makeFakeConn(peerId, cfg);
        attempts.push({ cfg, meta: opts.metadata });
        setTimeout(() => { conn.open = true; conn.emit('open'); }, 5);
        return conn;
      }
      disconnect() { this.disconnected = true; }
      destroy() { this.destroyed = true; }
    }

    const { channel } = await connectSender('abcd1234', { PeerClass: FakePeer, options: FULL_OPTIONS, directTimeoutMs: 200 });
    expect(attempts).toHaveLength(1);
    expect(attempts[0].meta).toEqual({ directOnly: true });
    expect(hasRelay(attempts[0].cfg.iceServers)).toBe(false);
    channel.close();
  });

  it('falls back immediately to full STUN+TURN on the same Peer when phase 1 fails', async () => {
    const attempts = [];
    let instances = 0;
    class FakePeer extends EventEmitter {
      constructor(_id, options) {
        super();
        instances++;
        this.options = options;
        this.destroyed = false;
        this.disconnected = false;
        setTimeout(() => this.emit('open'), 0);
      }
      connect(peerId, opts) {
        const cfg = this.options.config;
        const conn = makeFakeConn(peerId, cfg);
        attempts.push({ cfg, meta: opts.metadata });
        setTimeout(() => {
          if (attempts.length === 1) {
            conn.peerConnection.iceConnectionState = 'failed';
            conn.peerConnection.emit('iceconnectionstatechange');
          } else {
            conn.open = true;
            conn.emit('open');
          }
        }, 5);
        return conn;
      }
      disconnect() { this.disconnected = true; }
      destroy() { this.destroyed = true; }
    }

    const { channel } = await connectSender('abcd1234', { PeerClass: FakePeer, options: FULL_OPTIONS, directTimeoutMs: 200 });
    expect(instances).toBe(1);
    expect(attempts).toHaveLength(2);
    expect(hasRelay(attempts[0].cfg.iceServers)).toBe(false);
    expect(attempts[0].meta).toEqual({ directOnly: true });
    expect(hasRelay(attempts[1].cfg.iceServers)).toBe(true);
    expect(attempts[1].meta).toBeUndefined();
    channel.close();
  });

  it('receiver honors directOnly offer with STUN-only config and restores full config afterward', () => {
    const seenConfigs = [];
    class FakeReceiverPeer extends EventEmitter {
      constructor(_id, options) {
        super();
        this.options = { ...options };
      }
      _handleMessage() {
        seenConfigs.push(this.options.config);
      }
      destroy() {}
    }

    const { peer, stop } = startReceiver('abcd1234', { PeerClass: FakeReceiverPeer, options: FULL_OPTIONS, onChannel: () => {} });
    peer._handleMessage({ type: 'OFFER', payload: { metadata: { directOnly: true } } });
    peer._handleMessage({ type: 'OFFER', payload: {} });
    expect(hasRelay(seenConfigs[0].iceServers)).toBe(false);
    expect(hasRelay(seenConfigs[1].iceServers)).toBe(true);
    expect(hasRelay(peer.options.config.iceServers)).toBe(true);
    stop();
  });

  it('uses a single attempt when no relay servers are configured', async () => {
    const attempts = [];
    const stunOnlyOpts = { ...FULL_OPTIONS, config: { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] } };
    class FakePeer extends EventEmitter {
      constructor(_id, options) {
        super();
        this.options = options;
        this.destroyed = false;
        this.disconnected = false;
        setTimeout(() => this.emit('open'), 0);
      }
      connect(peerId, opts) {
        const conn = makeFakeConn(peerId, this.options.config);
        attempts.push({ meta: opts.metadata });
        setTimeout(() => { conn.open = true; conn.emit('open'); }, 5);
        return conn;
      }
      disconnect() { this.disconnected = true; }
      destroy() { this.destroyed = true; }
    }

    const { channel } = await connectSender('abcd1234', { PeerClass: FakePeer, options: stunOnlyOpts });
    expect(attempts).toHaveLength(1);
    expect(attempts[0].meta).toBeUndefined();
    channel.close();
  });
});
