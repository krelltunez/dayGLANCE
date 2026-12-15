import React from 'react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';

// A calendar event the user marked as skipped (#2554) is hatched over in the
// page's colour (`.skipped-event-overlay` in index.css): faded, and read as
// time that is free. It covers the card it is drawn in, so it goes inside the
// card's positioned box; it takes no clicks, so the card's own still work.
export default function SkippedEventOverlay({ task }) {
  const { isEventSkipped } = useDayPlannerCtx();
  if (!isEventSkipped?.(task)) return null;
  return (
    <div
      data-skipped-event
      aria-hidden="true"
      className="skipped-event-overlay pointer-events-none absolute inset-0 rounded-[inherit]"
    />
  );
}
