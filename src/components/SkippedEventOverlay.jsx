import React from 'react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';

// A calendar event the user marked as skipped (#2554) is hatched over in the
// page's colour (`.skipped-event-overlay` in index.css): faded, and read as
// time that is free. It covers the card it is drawn in, so it goes inside the
// card's positioned box; it takes no clicks, so the card's own still work.
// On a card in the page's own colour (SCHED's), that hatch would not show:
// `neutral` draws grey stripes instead. `style` moves an edge where the card
// draws its colour as a border (SCHED's stripe), which `inset-0` stops short of.
//
// A skipped event has no drag tab on the timelines (TimeGrid, MobileTimeGrid),
// so nothing outside the card needs a hatch: a drag would move the event's
// start, which its skip is keyed on.
export default function SkippedEventOverlay({ task, neutral = false, style }) {
  const { isEventSkipped } = useDayPlannerCtx();
  if (!isEventSkipped?.(task)) return null;
  return (
    <div
      data-skipped-event
      aria-hidden="true"
      style={style}
      className={`skipped-event-overlay${neutral ? ' skipped-event-overlay--neutral' : ''} pointer-events-none absolute inset-0 rounded-[inherit]`}
    />
  );
}
