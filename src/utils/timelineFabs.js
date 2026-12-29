// The Add and Frames buttons over the timeline's bottom-right corner (App.jsx,
// `fixed`): how much of the last column they cover, in px at the default font
// size. test/layout/timelineFoot.layout.js holds these to the buttons drawn.

/** From the foot of the column to the top of the upper button. */
export const FABS_HEIGHT_PX = 144;
/** From the column's right edge to clear of them. */
export const FABS_WIDTH_PX = 84;
/** A card's title and icons, at the top of it. */
const CARD_HEAD_PX = 34;

export const isUnder = (foot, start, end) => start >= foot.from && end > foot.to;

/**
 * The ids of the blocks (`{id, start, end}`, minutes) that end before the
 * buttons: those under them, and every block a chain of overlaps ties to one,
 * so blocks side by side keep sharing one width.
 */
export function blocksBesideFabs(blocks, foot) {
  const out = new Set();
  if (!foot) return out;
  let run = [];
  let runEnd = -Infinity;
  const close = () => { if (run.some((b) => isUnder(foot, b.start, b.end))) run.forEach((b) => out.add(b.id)); };
  for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
    if (b.start >= runEnd) { close(); run = []; runEnd = -Infinity; }
    run.push(b);
    runEnd = Math.max(runEnd, b.end);
  }
  close();
  return out;
}

/**
 * The part of a column, in minutes, where a card's title and icons would be
 * under the buttons: it starts at or after `from` and ends after `to`
 * (calculateConflictPosition's `foot`). A long card that only reaches down to
 * the buttons has its icons clear of them, and keeps its width.
 */
export function fabFoot({ endMinute, hourHeight, zoom = 1, maxLanes }) {
  const above = (px) => endMinute - (px / hourHeight) * 60;
  return { from: above(FABS_HEIGHT_PX + CARD_HEAD_PX * zoom), to: above(FABS_HEIGHT_PX), rightPx: FABS_WIDTH_PX, maxLanes };
}
