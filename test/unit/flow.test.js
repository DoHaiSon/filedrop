import { describe, it, expect } from 'vitest';
import { levelFor, speedFor } from '../../src/ui/flow.js';

describe('background arrows', () => {
  it('get faster with the rate and top out at 10 Mb/s', () => {
    expect(levelFor(0)).toBe(0);
    expect(levelFor(1e6)).toBeGreaterThan(0.3);
    expect(levelFor(10e6)).toBe(1);
    expect(levelFor(50e6)).toBe(1);
    expect(speedFor(1e6)).toBeLessThan(speedFor(5e6));
    expect(speedFor(10e6)).toBe(speedFor(100e6));
    expect(speedFor(10e6, true)).toBeLessThan(speedFor(10e6));
  });
});
