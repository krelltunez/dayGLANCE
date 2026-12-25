// What was missed on a day (#2261, docs/missed-tasks-log.md "Reviews and AI"),
// for the day reads and JOBO's day: one-off tasks logged as missed, which are
// in the Recycle Bin, and occurrences skipped on their series. The rule is
// jobo-core's own reader, the one the app's timeline draws from, so a miss
// here is one the user sees there.
//
// A miss is listed in `missed`, never among `blocks`: a block holds time, and
// this time is free. Read-only: nothing here, and no tool, writes one.

import { shiftDateStr } from '@glance-apps/agenda-core';
import { missedOneOffRows, missedRowsReader } from '@glance-apps/jobo-core';
import { MISSED_TASK_RETENTION_DAYS } from '@glance-apps/dayglance-vault/src/missedTasks.js';

const idOf = (value) => (value == null ? null : String(value));

const sourcesOf = (state) => ({
  missedTasks: state?.missedTasks,
  tasks: state?.tasks ?? [],
  unscheduledTasks: state?.unscheduledTasks ?? [],
  recurringTasks: state?.recurringTasks ?? [],
  isVisibleForUser: state?.isVisibleForUser,
  // The year a miss is kept for, on the user's clock.
  ...(state?.todayDate ? { cutoff: shiftDateStr(state.todayDate, -MISSED_TASK_RETENTION_DAYS) } : {}),
});

/** The one-off tasks missed, for JOBO's figures (jobo-core's daySkips). */
export const missedOneOffsOf = (state) => missedOneOffRows(sourcesOf(state));

/**
 * One miss on the wire. `task_id` is the series' for an occurrence, as JOBO
 * names it, and the task's own for a one-off, which no task tool finds while it
 * is in the Recycle Bin.
 */
export const missedItem = (row) => ({
  task_id: idOf(row.recurringTemplateId ?? row.taskId),
  title: row.title ?? '',
  all_day: row.isAllDay === true || !row.startTime,
  start_time: row.isAllDay ? null : row.startTime ?? null,
  duration_minutes: row.isAllDay ? null : Number(row.duration) || 0,
  recurring: row.missedKind === 'occurrence',
  reason: row.missedReason || null,
  missed_at: row.missedAt,
});

/**
 * `(date) => items`, walking the lists once for however many days are asked.
 * An occurrence worked on after its skip is no miss, and only the ledger knows
 * that, so it is looked at whether or not JOBO is switched on, as the app's
 * timeline does. Nothing of a record is reported by it.
 */
export function missedReader(state) {
  const read = missedRowsReader({ ...sourcesOf(state), joboRecords: state?.joboRecords });
  return (date) => read(date).map(missedItem);
}
