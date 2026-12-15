import { describe, it, expect, beforeEach, vi } from 'vitest';
import { countBytes, snapshot, formatBps, onSpeed, measureDownload, _reset } from '../../src/speed.js';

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

  it('measures download with a timed test file', async () => {
    let n = 0;
    const chunk = new Uint8Array(256 * 1024);
    const body = { getReader: () => ({ read: async () => { await new Promise((r) => setTimeout(r, 20)); return n++ < 6 ? { done: false, value: chunk } : { done: true }; } }) };
    const fetchImpl = async (url, opts) => { expect(url).toMatch(/speedtest\.bin\?t=/); expect(opts.cache).toBe('no-store'); return { ok: true, body }; };
    const bps = await measureDownload(true, { fetchImpl });
    expect(bps).toBeGreaterThan(1e6);
    expect(snapshot().down.src).toBe('test');
  });

  it('keeps no figure when the test fails', async () => {
    await measureDownload(true, { fetchImpl: async () => ({ ok: false, status: 404 }) });
    expect(snapshot().down).toEqual({ bps: null, src: 'none' });
  });
});
