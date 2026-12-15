import { describe, it, expect } from 'vitest';
import { describeCandidate, pairText } from '../../src/diag.js';

describe('candidate descriptions in connection details', () => {
  it('names kind, family and network without the address', () => {
    expect(describeCandidate({ candidateType: 'host', address: '192.168.68.104', protocol: 'udp' })).toBe('host v4 192.168 udp');
    expect(describeCandidate({ candidateType: 'host', address: 'a1b2.local', protocol: 'udp' })).toBe('mdns udp');
    expect(describeCandidate({ candidateType: 'host', address: '', protocol: 'udp' })).toBe('mdns udp');
    expect(describeCandidate({ candidateType: 'host', address: '169.254.3.4', protocol: 'udp' })).toBe('host v4 link-local udp');
    expect(describeCandidate({ candidateType: 'host', address: '172.20.1.1', protocol: 'udp' })).toBe('host v4 172.20 udp');
    expect(describeCandidate({ candidateType: 'host', address: 'fe80::1', protocol: 'udp' })).toBe('host v6 link-local udp');
    expect(describeCandidate({ candidateType: 'srflx', address: '2001:db8::5', protocol: 'udp' })).toBe('srflx v6 udp');
    expect(describeCandidate({ candidateType: 'relay', address: '51.158.147.206', protocol: 'udp' })).toBe('relay v4 udp');
  });
  it('prints a pair with its checks', () => {
    expect(pairText({ local: 'mdns udp', remote: 'host v4 192.168 udp', state: 'failed', nominated: false, sent: 9, recv: 0, got: 4 }))
      .toBe('mdns udp > host v4 192.168 udp: failed, checks sent 9 answered 0, checks received 4');
    expect(pairText({ local: 'relay v4 udp', remote: 'srflx v4 udp', state: 'succeeded', nominated: true }))
      .toBe('relay v4 udp > srflx v4 udp: succeeded, in use');
  });
});
