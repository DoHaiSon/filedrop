import { describe, it, expect, beforeEach, vi } from 'vitest';
import { countBytes, snapshot, formatBps, onSpeed, _reset } from '../../src/speed.js';

describe('speed meter', () => {
  beforeEach(() => _reset());

  it('formats bits per second', () => {
    expect(formatBps(null)).toBe(null);
    expect(formatBps(500e3)).toBe('500 kb/s');
    expect(formatBps(12.34e6)).toBe('12.3 Mb/s');
    expect(formatBps(250e6)).toBe('250 Mb/s');
  });

  it('is idle until file bytes move', () => {
    expect(snapshot()).toEqual({ active: false, up: { bps: null, src: 'none' }, down: { bps: null, src: 'none' } });
  });

  it('shows live rates during a transfer, then goes idle', () => {
    vi.useFakeTimers();
    const seen = [];
    onSpeed((s) => seen.push(s));
    countBytes('up', 1_000_000);
    vi.advanceTimersByTime(1000);
    const s = snapshot();
    expect(s.active).toBe(true);
    expect(s.up.src).toBe('live');
    expect(s.up.bps).toBeGreaterThan(0);
    expect(s.down.src).toBe('none');
    vi.advanceTimersByTime(5000);
    expect(snapshot().active).toBe(false);
    const n = seen.length;
    vi.advanceTimersByTime(5000);
    expect(seen.length).toBe(n); // no ticking while idle
    vi.useRealTimers();
  });
});
