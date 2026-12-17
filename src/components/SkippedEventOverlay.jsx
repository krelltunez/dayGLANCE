import React, { useLayoutEffect, useRef } from 'react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';

// The hatch's period along its stripes, in px: one dark and one light band
// of `.skipped-event-overlay` in index.css.
export const HATCH_PERIOD = 12;

/**
 * Where a hatch drawn in one box has to start for its stripes to run on from
 * a hatch drawn in another. A 135° stripe's phase at a point is its distance
 * along the stripes' normal from the box's top-left corner, (x + y) / √2, so
 * two hatches are in step when their origins' x + y differ by a whole period
 * (HATCH_PERIOD · √2 in x + y). Returns the background x offset, at or left
 * of the box's own edge so the image still covers it, with y at 0.
 * @param from  The box being drawn: { left, top }.
 * @param to    The box whose stripes it continues: { left, top }.
 */
export function hatchOffset(from, to) {
  const period = HATCH_PERIOD * Math.SQRT2;
  const r = ((to.left - from.left) + (to.top - from.top)) % period;
  return r > 0 ? r - period : r;
}

// A calendar event the user marked as skipped (#2554) is hatched over in the
// page's colour (`.skipped-event-overlay` in index.css): faded, and read as
// time that is free. It covers the card it is drawn in, so it goes inside the
// card's positioned box; it takes no clicks, so the card's own still work.
// On a card in the page's own colour (SCHED's), that hatch would not show:
// `neutral` draws grey stripes instead. `style` moves an edge where the card
// draws its colour as a border (SCHED's stripe), which `inset-0` stops short of.
//
// `tab`: the timeline's drag tab, a box beside the card. Drawn from its own
// corner its stripes are out of step with the card's, so it measures the
// card's hatch and starts its own where the card's would run on. The offset
// between the two comes from the markup, which differs between the phone's
// grid and the tablet's, so it is measured, never written down. It also
// leaves the tab's 1px border bare (the boxes with `border-white/20` in the
// tab), as the card's hatch, drawn inside the card, leaves the card's.
// Inside the tab's border: 1px on the three sides it draws, its 8px corners
// (`rounded-l-lg`) less that 1px.
const TAB_INSET = { top: 1, left: 1, bottom: 1, borderRadius: '7px 0 0 7px' };

export default function SkippedEventOverlay({ task, neutral = false, style, tab = false }) {
  const { isEventSkipped } = useDayPlannerCtx();
  const skipped = !!isEventSkipped?.(task);
  const ref = useRef(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!tab || !el) return;
    const card = el.closest('[data-task-id]')?.querySelector('[data-skipped-event]:not([data-skipped-tab])');
    if (!card) return;
    el.style.backgroundPosition = `${hatchOffset(el.getBoundingClientRect(), card.getBoundingClientRect())}px 0px`;
  });

  if (!skipped) return null;
  return (
    <div
      ref={ref}
      data-skipped-event
      data-skipped-tab={tab ? '' : undefined}
      aria-hidden="true"
      style={tab ? { ...TAB_INSET, ...style } : style}
      className={`skipped-event-overlay${neutral ? ' skipped-event-overlay--neutral' : ''}${tab ? ' skipped-event-overlay--tab' : ''} pointer-events-none absolute inset-0 rounded-[inherit]`}
    />
  );
}
