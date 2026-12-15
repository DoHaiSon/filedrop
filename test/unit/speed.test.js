import { describe, it, expect, beforeEach, vi } from 'vitest';
import { countBytes, snapshot, formatBps, onSpeed, _reset, _step } from '../../src/speed.js';

describe('speed meter', () => {
  beforeEach(() => _reset());

  it('formats bits per second', () => {
    expect(formatBps(null)).toBe(null);
    expect(formatBps(500e3)).toBe('500 kb/s');
    expect(formatBps(12.34e6)).toBe('12.3 Mb/s');
    expect(formatBps(250e6)).toBe('250 Mb/s');
  });

  it('shows live rates from counted traffic, then falls back', () => {
    vi.useFakeTimers();
    const seen = [];
    onSpeed((s) => seen.push(s));
    countBytes('up', 1_000_000);
    vi.advanceTimersByTime(1000);
    const s = snapshot();
    expect(s.up.src).toBe('live');
    expect(s.up.bps).toBeGreaterThan(0);
    expect(s.down.src).not.toBe('live');
    vi.advanceTimersByTime(5000);
    expect(snapshot().up.src).not.toBe('live');
    expect(seen.length).toBeGreaterThan(3);
    vi.useRealTimers();
  });

  it('uses the browser estimate when idle', () => {
    Object.defineProperty(globalThis.navigator, 'connection', { value: { downlink: 20 }, configurable: true });
    _step();
    expect(snapshot().down).toEqual({ bps: 20e6, src: 'est' });
    delete globalThis.navigator.connection;
  });
});
