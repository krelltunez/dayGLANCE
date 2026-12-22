// The menu bar icon's size (dayGLANCE's app icon as a template image). The
// image is the menu bar's 22pt height; the visible mark is drawn at 19pt,
// centred across and 1pt below centre down it, so it sits at the size of the system icons around it and
// beside lastGLANCE's 20pt mark rather than filling the bar edge to edge.

/** The menu bar image's height, in points. */
export const MENU_BAR_PT = 22;
/** The visible mark, in points. */
export const MENU_BAR_GLYPH_PT = 19;
/**
 * How far below centre the mark sits, in points. Centred, it read 1pt high
 * against the system icons beside it; this drops it to sit on their line
 * (3pt of room in the 22pt image: 2pt above the mark, 1pt below).
 */
export const MENU_BAR_GLYPH_DROP_PT = 1;

/**
 * Centre a square bitmap (`size` px a side, 4 bytes a pixel, as
 * nativeImage.toBitmap() returns) in a transparent square `canvas` px a side,
 * then move it down `dropPx` (up, if negative). Byte order is kept as given, so
 * it works for BGRA and RGBA alike.
 */
export function padSquareBitmap(src: Uint8Array, size: number, canvas: number, dropPx = 0): Buffer {
  if (canvas < size) throw new Error(`canvas ${canvas} is smaller than the image ${size}`);
  if (src.length !== size * size * 4) throw new Error(`expected ${size * size * 4} bytes, got ${src.length}`);
  const offset = Math.floor((canvas - size) / 2);
  const top = offset + dropPx;
  if (!Number.isInteger(dropPx) || top < 0 || top + size > canvas) {
    throw new Error(`a ${dropPx}px drop takes the ${size}px image outside the ${canvas}px canvas`);
  }
  const out = Buffer.alloc(canvas * canvas * 4);
  for (let row = 0; row < size; row++) {
    const from = row * size * 4;
    const to = ((row + top) * canvas + offset) * 4;
    out.set(src.subarray(from, from + size * 4), to);
  }
  return out;
}

// The focus progress bar (#2623). During a focus session the Mac menu bar item
// is the mark with a bar beside it, instead of the countdown as text: digits
// that change every second were a distraction in the one place meant to be
// calm. All drawn in black at full or partial alpha, so the template image
// takes the menu bar's own colour, like the mark.

/** Room between the mark and the bar, in points. */
export const FOCUS_BAR_GAP_PT = 3;
/** The bar's outer size, in points. */
export const FOCUS_BAR_WIDTH_PT = 26;
export const FOCUS_BAR_HEIGHT_PT = 9;
/** Room after the bar, in points, so it does not touch the next item. */
export const FOCUS_BAR_TRAIL_PT = 2;
/** The bar's opacity while paused, under the pause glyph. */
export const FOCUS_BAR_PAUSED_ALPHA = 90;

export interface FocusBarState {
  phase: string;
  secondsRemaining: number;
  totalSeconds: number;
  running: boolean;
}

/**
 * How much of the bar is filled, 0 to 1. A work phase fills it from the left
 * as time passes; a break starts full and empties back toward the left.
 */
export function focusBarFill(state: FocusBarState): number {
  const total = Math.max(1, Number(state.totalSeconds) || 0);
  const left = Math.min(total, Math.max(0, Number(state.secondsRemaining) || 0));
  const fill = state.phase === 'work' ? (total - left) / total : left / total;
  return Math.min(1, Math.max(0, fill));
}

/** The bar's geometry at @2x: pixel rectangles, for drawing and for tests. */
export function focusBarLayout(logoPx: number, dropPx: number) {
  const gap = FOCUS_BAR_GAP_PT * 2, barW = FOCUS_BAR_WIDTH_PT * 2, barH = FOCUS_BAR_HEIGHT_PT * 2;
  const width = logoPx + gap + barW + FOCUS_BAR_TRAIL_PT * 2;
  const x = logoPx + gap;
  const y = Math.floor((logoPx - barH) / 2) + dropPx;
  const stroke = 2, pad = 2;
  const inner = { x: x + stroke + pad, y: y + stroke + pad, w: barW - 2 * (stroke + pad), h: barH - 2 * (stroke + pad) };
  return { width, height: logoPx, bar: { x, y, w: barW, h: barH }, stroke, inner };
}

/**
 * The pixels of the bar's fill, at the inner width: what decides whether the
 * picture changes. The menu bar image is redrawn only when this (or the pause)
 * does, about every 30 seconds in a 25-minute phase, not every second.
 */
export function focusBarFilledPx(state: FocusBarState, innerW: number): number {
  return Math.round(innerW * focusBarFill(state));
}

/**
 * The menu bar image: `logo` (logoPx square, 4 bytes a pixel, as the mark is
 * already padded for the bar) on the left, the bar to its right. Returns the
 * bitmap and its size in pixels (@2x).
 */
export function drawFocusBarBitmap(logo: Uint8Array, logoPx: number, dropPx: number, state: FocusBarState): { buffer: Buffer; width: number; height: number } {
  if (logo.length !== logoPx * logoPx * 4) throw new Error(`expected ${logoPx * logoPx * 4} bytes, got ${logo.length}`);
  const { width, height, bar, stroke, inner } = focusBarLayout(logoPx, dropPx);
  const out = Buffer.alloc(width * height * 4);
  for (let row = 0; row < logoPx; row++) {
    out.set(logo.subarray(row * logoPx * 4, (row + 1) * logoPx * 4), row * width * 4);
  }
  const paused = !state.running;
  const ink = paused ? FOCUS_BAR_PAUSED_ALPHA : 255;
  const put = (px: number, py: number, alpha: number) => {
    if (px < 0 || py < 0 || px >= width || py >= height) return;
    const i = (py * width + px) * 4;
    out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = alpha;
  };
  // The outline, with its corner pixels left out so it reads as rounded.
  for (let py = bar.y; py < bar.y + bar.h; py++) {
    for (let px = bar.x; px < bar.x + bar.w; px++) {
      const edgeX = px < bar.x + stroke || px >= bar.x + bar.w - stroke;
      const edgeY = py < bar.y + stroke || py >= bar.y + bar.h - stroke;
      const corner = (px === bar.x || px === bar.x + bar.w - 1) && (py === bar.y || py === bar.y + bar.h - 1);
      if ((edgeX || edgeY) && !corner) put(px, py, ink);
    }
  }
  const filled = focusBarFilledPx(state, inner.w);
  for (let py = inner.y; py < inner.y + inner.h; py++) {
    for (let px = inner.x; px < inner.x + filled; px++) put(px, py, ink);
  }
  if (paused) {
    // The pause glyph over the dimmed bar: two upright strokes at full ink,
    // with a clear margin so they read apart from the bar beneath.
    const glyphH = bar.h + 4, strokeW = 4, gapW = 4, margin = 2;
    const gx = bar.x + Math.floor((bar.w - (2 * strokeW + gapW)) / 2);
    const gy = bar.y + Math.floor((bar.h - glyphH) / 2);
    for (let py = gy - margin; py < gy + glyphH + margin; py++) {
      for (let px = gx - margin; px < gx + 2 * strokeW + gapW + margin; px++) put(px, py, 0);
    }
    for (let py = gy; py < gy + glyphH; py++) {
      for (let px = gx; px < gx + strokeW; px++) put(px, py, 255);
      for (let px = gx + strokeW + gapW; px < gx + 2 * strokeW + gapW; px++) put(px, py, 255);
    }
  }
  return { buffer: out, width, height };
}
