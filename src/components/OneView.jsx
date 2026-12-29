import React, { useEffect, useMemo, useRef } from 'react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { dateToString } from '../utils/taskUtils.js';
import { oneViewColumns } from '../utils/dayViewColumns.js';
import { SCROLLING_HOUR_PX } from '../utils/timelineZoom.js';
import useTimelineZoom from '../hooks/useTimelineZoom.js';
import useJoboRefocus from '../hooks/useJoboRefocus.js';
import { DayViewColumn } from './DayView.jsx';
import RefocusTimelineToast from './RefocusTimelineToast.jsx';

// ONE (#2598): one day, 24 hours, in a single column the width of the
// calendar. The phone's timeline on a desktop: a day with many things at once
// gets as many lanes as the width holds (utils/conflictPosition.js
// laneCapacity), where DAY's three 8-hour columns hold a third as many.
//
// It is DAY's own column (DayViewColumn), so the cards, drag and drop, the
// hover line, click-to-add, the context menu, Frames, HyperGLANCE bars,
// routines, the now line and a past date's recorded Do all come with it, as
// they do for JOBO's Plan side. Like MULTI and JOBO it scrolls through the
// day at MULTI's hour, zooms, and offers Refocus timeline when the now line
// is out of view. The header and the all-day strip are DAY's, over this one
// column (CalendarHeader).

export default function OneView() {
  const ctx = useDayPlannerCtx();
  const { selectedDate, darkMode, getTasksForDate } = ctx;
  const scrollRef = useRef(null);
  const gridRef = useRef(null);
  const zoom = useTimelineZoom('one', { scrollRef, originRef: gridRef });
  const hourHeight = SCROLLING_HOUR_PX * zoom;
  const date = dateToString(selectedDate);
  const col = useMemo(() => oneViewColumns(selectedDate)[0], [selectedDate]);
  const headerRef = useRef(null); // nothing sticks over the column: the header is CalendarHeader's

  const currentTime = ctx.currentTime instanceof Date ? ctx.currentTime : new Date();
  const isToday = date === dateToString(currentTime);
  const nowMinute = currentTime.getHours() * 60 + currentTime.getMinutes();
  const scrollTopFor = (minute) => Math.max(0, (minute - 60) * hourHeight / 60);

  // Open on the part of the day that matters: an hour before now on today,
  // otherwise an hour before the first timed task (08:00 on an empty day).
  // Only on a new day, never on a re-render or a zoom, which keeps the time
  // under the pointer where it was (hooks/useTimelineZoom.js).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const starts = (getTasksForDate?.(selectedDate) || [])
      .filter((t) => !t.isAllDay && t.startTime)
      .map((t) => { const [h, m] = t.startTime.split(':').map(Number); return h * 60 + (m || 0); });
    const anchor = isToday ? currentTime.getHours() * 60 : Math.min(8 * 60, ...starts);
    el.scrollTop = scrollTopFor(anchor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  const refocus = useJoboRefocus({
    scrollRef,
    headerRef,
    enabled: isToday,
    nowOffset: nowMinute * hourHeight / 60,
    homeTop: scrollTopFor(currentTime.getHours() * 60),
  });

  return (
    <div data-one-view className="flex-1 min-h-0 min-w-0 flex flex-col">
      <div ref={scrollRef} className={`flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden ${darkMode ? 'dark-scrollbar' : ''}`}>
        <div ref={gridRef} className="flex">
          <DayViewColumn underFabs col={col} colIdx={0} hourHeight={hourHeight} zoom={zoom} />
        </div>
      </div>
      {refocus.scrolledAway && <RefocusTimelineToast onRefocus={refocus.refocus} isMobile={!!ctx.isMobile} />}
    </div>
  );
}
