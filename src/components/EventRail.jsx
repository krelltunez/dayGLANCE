import React from 'react';
import { stripWikilinks } from '../utils/taskUtils.js';
import { formatTimeRange } from '../utils/timeRange.js';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';

// A calendar event drawn as a rail (#2554, utils/conflictPosition.js): where a
// task overlaps the event, the event keeps a narrow strip at the column's
// left edge and the task starts after it. Its name runs down the strip, and
// the whole name and its time are the strip's tooltip. Only the label: the
// view's card around it keeps its colour, its click and its menu.
export default function EventRail({ task }) {
  const { formatTime } = useDayPlannerCtx();
  const name = stripWikilinks(task.title || '');
  const time = task.startTime && formatTime
    ? formatTimeRange(task.startTime, task.duration, formatTime)
    : '';
  return (
    <div
      data-event-rail
      title={time ? `${name} · ${time}` : name}
      className="h-full w-full flex justify-center overflow-hidden py-1 text-white"
    >
      <span
        className="text-[11px] font-semibold leading-none whitespace-nowrap overflow-hidden text-ellipsis max-h-full"
        style={{ writingMode: 'vertical-rl' }}
      >
        {name}
      </span>
    </div>
  );
}
