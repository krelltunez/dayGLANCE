import { describe, expect, it } from 'vitest';
import { HATCH_PERIOD, hatchOffset } from './SkippedEventOverlay.jsx';

// The drag tab's hatch starts where the card's stripes would run on. The
// layout harness measures it on screen (test/layout/skippedEvent.layout.js).
const P = HATCH_PERIOD * Math.SQRT2;
const inStep = (from, to, x) => {
  const d = ((to.left + to.top) - (from.left + x + from.top)) % P;
  return Math.min(Math.abs(d), P - Math.abs(d)) < 1e-9;
};

describe('hatchOffset', () => {
  it.each([
    ['the phone\'s tab', { left: 51, top: 331 }, { left: 64, top: 329 }],
    ['the tablet\'s tab', { left: 407, top: 334 }, { left: 419, top: 331 }],
    ['a card above and left', { left: 100, top: 100 }, { left: 20, top: 40 }],
  ])('puts %s in step, at or left of its own edge', (_, from, to) => {
    const x = hatchOffset(from, to);
    expect(inStep(from, to, x)).toBe(true);
    expect(x).toBeLessThanOrEqual(0);
    expect(x).toBeGreaterThan(-P);
  });

  it('is 0 when the two are already in step', () => {
    expect(hatchOffset({ left: 0, top: 0 }, { left: 0, top: 0 })).toBe(0);
  });
});
