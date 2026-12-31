// The countdown on a task (#2696): how long the one running has left, and how
// long until the next one today. Pure; components/TimeLeft.jsx draws it.

import { hasTaskEnded, shiftDateStr, taskEnd } from '@glance-apps/agenda-core';
import { attendedRows } from './attendedRows.js';

const startOf = (task) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(task?.startTime ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const isEvent = (task) => !!task.imported && !task.isTaskCalendar;
const counts = (task) => !!task?.date && !task.isAllDay && !task.completed && !task.missed && startOf(task) !== null;

/**
 * What `task` has to say at `nowMinutes` of `todayStr`: `{ running: true,
 * minutes }` while it runs, to its real end across midnight; `{ running:
 * false, minutes }` when it is the next to start today (all of them where
 * several start together); null for every other row.
 *
 * @param {object} task the row itself, with its own date and start
 * @param {object} opts
 * @param {string} opts.todayStr @param {number} opts.nowMinutes
 * @param {() => object[]} [opts.todayRows] today's rows, asked only for a task
 *   still to come; "next" is judged among them
 * @param {(row: object) => boolean} [opts.isEventSkipped] a skipped event
 *   neither runs nor comes next (#2554)
 */
export function timeLeft(task, { todayStr, nowMinutes, todayRows = () => [], isEventSkipped }) {
  if (!counts(task) || task.date > todayStr || isEventSkipped?.(task)) return null;
  const start = startOf(task);
  if (task.date === todayStr && start > nowMinutes) {
    const next = Math.min(...attendedRows(todayRows(), isEventSkipped)
      .filter((row) => counts(row) && startOf(row) > nowMinutes).map(startOf));
    return start === next ? { running: false, minutes: start - nowMinutes } : null;
  }
  // As SCHED judges what is happening now: a task without a length is given
  // half an hour, an event without one is a moment.
  const defaultDuration = isEvent(task) ? 0 : 30;
  if (hasTaskEnded(task, { todayStr, nowMinutes, defaultDuration })) return null;
  const end = taskEnd(task, { defaultDuration });
  let days = 0;
  while (shiftDateStr(todayStr, days) < end.date) days++;
  return { running: true, minutes: days * 24 * 60 + end.minutes - nowMinutes };
}
