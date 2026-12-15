import { describe, it, expect, beforeEach, vi } from 'vitest';
import { countBytes, snapshot, formatBps, onSpeed, beginTransfer, _reset } from '../../src/speed.js';

describe('speed meter', () => {
  beforeEach(() => _reset());

  it('formats bits per second', () => {
    expect(formatBps(null)).toBe(null);
    expect(formatBps(500e3)).toBe('500 kb/s');
    expect(formatBps(12.34e6)).toBe('12.3 Mb/s');
    expect(formatBps(250e6)).toBe('250 Mb/s');
  });

  it('stays active for a whole transfer, even through gaps in the data', () => {
    vi.useFakeTimers();
    try {
      const end = beginTransfer();
      countBytes('down', 1000);
      vi.advanceTimersByTime(20000); // a slow relay: nothing arrives for 20 s
      expect(snapshot().active).toBe(true);
      end();
      end(); // calling twice is harmless
      vi.advanceTimersByTime(4000);
      expect(snapshot().active).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('is idle until file bytes move', () => {
    expect(snapshot()).toEqual({ active: false, dir: null, up: { bps: null, src: 'none' }, down: { bps: null, src: 'none' } });
  });

  it('ignores handshakes and keep-alive pings outside a transfer', () => {
    vi.useFakeTimers();
    countBytes('up', 500);
    countBytes('down', 500);
    vi.advanceTimersByTime(1000);
    expect(snapshot().active).toBe(false);
    vi.useRealTimers();
  });

  it('shows live rates during a transfer, then goes idle', () => {
    vi.useFakeTimers();
    const seen = [];
    onSpeed((s) => seen.push(s));
    const end = beginTransfer('up');
    countBytes('up', 1_000_000);
    vi.advanceTimersByTime(1000);
    const s = snapshot();
    expect(s.active).toBe(true);
    expect(s.up.src).toBe('live');
    expect(s.up.bps).toBeGreaterThan(0);
    vi.advanceTimersByTime(5000);
    expect(snapshot().active).toBe(true); // a slow relay pausing keeps the meter up
    end();
    vi.advanceTimersByTime(1000);
    expect(snapshot().active).toBe(false);
    const n = seen.length;
    vi.advanceTimersByTime(5000);
    expect(seen.length).toBe(n); // no ticking while idle
    vi.useRealTimers();
  });
  it('says which way files are moving', () => {
    expect(snapshot().dir).toBe(null);
    const endDown = beginTransfer('down');
    expect(snapshot().dir).toBe('down');
    const endUp = beginTransfer('up');
    expect(snapshot().dir).toBe('both');
    endDown();
    expect(snapshot().dir).toBe('up');
    endUp();
    expect(snapshot().dir).toBe(null);
  });
});
