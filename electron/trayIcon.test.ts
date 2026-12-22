import { describe, expect, it } from 'vitest';
import { MENU_BAR_GLYPH_DROP_PT, MENU_BAR_GLYPH_PT, MENU_BAR_PT, padSquareBitmap, FOCUS_BAR_PAUSED_ALPHA, drawFocusBarBitmap, focusBarFill, focusBarFilledPx, focusBarLayout, type FocusBarState } from './trayIcon';

const px = (b: Buffer, size: number, x: number, y: number) => [...b.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];

describe('the menu bar icon', () => {
  it('draws a 19pt mark in the 22pt menu bar image', () => {
    expect(MENU_BAR_PT).toBe(22);
    expect(MENU_BAR_GLYPH_PT).toBe(19);
  });

  it('centres the mark in a transparent canvas, pixels unchanged', () => {
    // A 2x2 image of distinct opaque pixels, centred in 4x4.
    const src = Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]);
    const out = padSquareBitmap(src, 2, 4);
    expect(out.length).toBe(4 * 4 * 4);
    expect(px(out, 4, 1, 1)).toEqual([1, 2, 3, 255]);
    expect(px(out, 4, 2, 1)).toEqual([4, 5, 6, 255]);
    expect(px(out, 4, 1, 2)).toEqual([7, 8, 9, 255]);
    expect(px(out, 4, 2, 2)).toEqual([10, 11, 12, 255]);
    for (const [x, y] of [[0, 0], [3, 0], [0, 3], [3, 3], [0, 1], [3, 2]]) expect(px(out, 4, x, y)).toEqual([0, 0, 0, 0]);
  });

  it('at 2x, a 38px mark sits 3px in from each edge of the 44px image', () => {
    const size = MENU_BAR_GLYPH_PT * 2, canvas = MENU_BAR_PT * 2;
    const out = padSquareBitmap(new Uint8Array(size * size * 4).fill(255), size, canvas);
    expect(px(out, canvas, 2, 2)[3]).toBe(0);
    expect(px(out, canvas, 3, 3)[3]).toBe(255);
    expect(px(out, canvas, 40, 40)[3]).toBe(255);
    expect(px(out, canvas, 41, 41)[3]).toBe(0);
  });

  it('moves the mark down by the drop, columns unchanged', () => {
    const src = Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]);
    const out = padSquareBitmap(src, 2, 4, 1);
    expect(px(out, 4, 1, 2)).toEqual([1, 2, 3, 255]);
    expect(px(out, 4, 2, 3)).toEqual([10, 11, 12, 255]);
    for (const x of [0, 1, 2, 3]) expect(px(out, 4, x, 0)).toEqual([0, 0, 0, 0]);
    expect(px(out, 4, 1, 1)).toEqual([0, 0, 0, 0]);
  });

  it('as shipped, the 38px mark sits 1pt (2px) below centre: 5px of room above it, 1px below', () => {
    expect(MENU_BAR_GLYPH_DROP_PT).toBe(1);
    const size = MENU_BAR_GLYPH_PT * 2, canvas = MENU_BAR_PT * 2;
    const out = padSquareBitmap(new Uint8Array(size * size * 4).fill(255), size, canvas, MENU_BAR_GLYPH_DROP_PT * 2);
    expect(px(out, canvas, 3, 4)[3]).toBe(0);
    expect(px(out, canvas, 3, 5)[3]).toBe(255);
    expect(px(out, canvas, 40, 42)[3]).toBe(255);
    expect(px(out, canvas, 40, 43)[3]).toBe(0);
    expect(px(out, canvas, 2, 20)[3]).toBe(0);
    expect(px(out, canvas, 41, 20)[3]).toBe(0);
  });

  it('refuses a drop that would push the mark off the canvas', () => {
    expect(() => padSquareBitmap(new Uint8Array(2 * 2 * 4), 2, 4, 2)).toThrow();
    expect(() => padSquareBitmap(new Uint8Array(2 * 2 * 4), 2, 4, -2)).toThrow();
    expect(() => padSquareBitmap(new Uint8Array(2 * 2 * 4), 2, 4, 0.5)).toThrow();
  });

  it('refuses a bitmap of the wrong size', () => {
    expect(() => padSquareBitmap(new Uint8Array(3), 2, 4)).toThrow();
    expect(() => padSquareBitmap(new Uint8Array(16 * 4), 4, 2)).toThrow();
  });
});

describe('the focus progress bar (#2623)', () => {
  const LOGO = 44, DROP = 2;
  const state = (over: Partial<FocusBarState> = {}): FocusBarState => ({ phase: 'work', secondsRemaining: 1500, totalSeconds: 1500, running: true, ...over });
  const mark = () => { const m = new Uint8Array(LOGO * LOGO * 4); m[(10 * LOGO + 10) * 4 + 3] = 255; return m; };
  const alphaAt = (img: { buffer: Buffer; width: number }, x: number, y: number) => img.buffer[(y * img.width + x) * 4 + 3];

  it('a work phase fills as time passes; a break starts full and empties', () => {
    expect(focusBarFill(state())).toBe(0);
    expect(focusBarFill(state({ secondsRemaining: 375 }))).toBe(0.75);
    expect(focusBarFill(state({ secondsRemaining: 0 }))).toBe(1);
    expect(focusBarFill(state({ phase: 'shortBreak', secondsRemaining: 300, totalSeconds: 300 }))).toBe(1);
    expect(focusBarFill(state({ phase: 'longBreak', secondsRemaining: 225, totalSeconds: 900 }))).toBe(0.25);
  });

  it('stays between empty and full for odd input', () => {
    expect(focusBarFill(state({ secondsRemaining: 9999 }))).toBe(0);
    expect(focusBarFill(state({ secondsRemaining: -5 }))).toBe(1);
    expect(focusBarFill(state({ totalSeconds: 0, secondsRemaining: 0 }))).toBe(1);
  });

  it('changes its picture about every 30 seconds in a 25-minute phase, not every second', () => {
    const { inner } = focusBarLayout(LOGO, DROP);
    const pictures = new Set<number>();
    for (let left = 1500; left >= 0; left--) pictures.add(focusBarFilledPx(state({ secondsRemaining: left }), inner.w));
    expect(pictures.size).toBe(inner.w + 1);
    expect(1500 / inner.w).toBeGreaterThan(25);
  });

  it('draws the mark, then the bar beside it, at the menu bar height', () => {
    const img = drawFocusBarBitmap(mark(), LOGO, DROP, state({ secondsRemaining: 750 }));
    const { width, height, bar, inner } = focusBarLayout(LOGO, DROP);
    expect([img.width, img.height]).toEqual([width, height]);
    expect(height).toBe(LOGO);
    expect(alphaAt(img, 10, 10)).toBe(255);
    // The outline, but not its corner pixel.
    expect(alphaAt(img, bar.x + 1, bar.y + 4)).toBe(255);
    expect(alphaAt(img, bar.x, bar.y)).toBe(0);
    // Half the inside filled, from the left.
    const row = inner.y + 1;
    const filled = Array.from({ length: inner.w }, (_, i) => alphaAt(img, inner.x + i, row)).filter((a) => a === 255).length;
    expect(filled).toBe(Math.round(inner.w / 2));
    expect(alphaAt(img, inner.x, row)).toBe(255);
    expect(alphaAt(img, inner.x + inner.w - 1, row)).toBe(0);
  });

  it('paused: the bar is dimmed under a full-strength pause glyph', () => {
    const img = drawFocusBarBitmap(mark(), LOGO, DROP, state({ secondsRemaining: 750, running: false }));
    const { bar, inner } = focusBarLayout(LOGO, DROP);
    expect(alphaAt(img, inner.x, inner.y + 1)).toBe(FOCUS_BAR_PAUSED_ALPHA);
    expect(alphaAt(img, bar.x + 1, bar.y + 4)).toBe(FOCUS_BAR_PAUSED_ALPHA);
    const midY = bar.y + Math.floor(bar.h / 2);
    const across = Array.from({ length: bar.w }, (_, i) => alphaAt(img, bar.x + i, midY));
    expect(across.filter((a) => a === 255).length).toBe(8);
  });

  it('refuses a mark of the wrong size', () => {
    expect(() => drawFocusBarBitmap(new Uint8Array(10), LOGO, DROP, state())).toThrow(/expected/);
  });
});
