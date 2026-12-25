// What a day shows of the tasks planned on it that were missed
// (docs/missed-tasks-log.md, "Staying on the timeline"): the ONE reader, for
// the app's views, the headless root and MCP. It puts together the two records
// a miss can be: a one-off task's row in the synced `missedTasks` slice, and an
// occurrence's skip on its series, from Log as missed or from JOBO's Skip.
//
// The rows are for drawing, listing and counting. They are never part of what
// the day HOLDS: a missed task takes no time, is not overdue, and nothing
// announces it.
import { missedTaskCutoff, normalizeMissedTasks } from '@glance-apps/dayglance-vault/src/missedTasks.js';
import { isSkipException, skippedOccurrences } from './skipOccurrence.js';

const byTime = (a, b) => Number(b.isAllDay) - Number(a.isAllDay)
  || String(a.startTime || '').localeCompare(String(b.startTime || ''))
  || String(a.title).localeCompare(String(b.title))
  || (a.id < b.id ? -1 : 1);

/**
 * The one-off half: every task logged as missed, one task-shaped row each, in
 * date order. For the figures that cover more than a day: an occurrence's miss
 * is already in them as a skip (skipTotals, skippedOccurrences), so a figure
 * that adds these counts each miss once.
 *
 * Left out: a row whose task is back in a list, another member's, and anything
 * older than a miss is kept for.
 */
export function missedOneOffRows({
  missedTasks, tasks = [], unscheduledTasks = [], isVisibleForUser, cutoff = missedTaskCutoff(),
} = {}) {
  const live = new Set([...tasks, ...unscheduledTasks].map((task) => String(task?.id)));
  const rows = [];
  for (const [key, row] of Object.entries(normalizeMissedTasks(missedTasks))) {
    if (row.deleted || row.date < cutoff || live.has(row.taskId)) continue;
    if (typeof isVisibleForUser === 'function' && !isVisibleForUser(row)) continue;
    const { taskId, date, title, color, projectId, assignedUserSyncIds, plan, fromInbox, reason, at } = row;
    rows.push({
      id: `missed-${key}`, date, title, color, projectId, assignedUserSyncIds, ...plan,
      missed: true, missedKind: 'task', missedAt: at, missedReason: reason ?? '',
      taskId, missedKey: key, ...(fromInbox ? { fromInbox: true } : {}),
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || byTime(a, b));
}

/**
 * JOBO's skips on `date` with the one-off tasks missed on it, in one list and
 * one shape (skippedOccurrences'), for the Check's Skipped group and the
 * figures beside it. `oneOffs` is missedOneOffRows' list, already the user's.
 * A one-off keeps `missedKind: 'task'`, which tells the two apart.
 */
export function daySkips(recurringTasks, date, { records = [], isVisibleForUser, oneOffs = [] } = {}) {
  return [
    ...skippedOccurrences(recurringTasks, date, { records, isVisibleForUser }),
    ...(oneOffs || []).filter((row) => row.date === date).map((row) => ({
      ...row, completed: false, skippedAt: row.missedAt, skipState: 'skipped',
      ...(row.missedReason ? { skipReason: row.missedReason } : {}),
    })),
  ].sort((a, b) => String(a.startTime || '').localeCompare(String(b.startTime || ''))
    || String(a.title).localeCompare(String(b.title)));
}

/**
 * The reader: `(dateStr) => rows`, over one state, so a month asks thirty
 * times and the lists are walked once. A row is task-shaped, with an id of its
 * own that no task has:
 *
 *   { id, date, title, color, projectId, assignedUserSyncIds, startTime,
 *     duration, isAllDay, missed: true, missedKind: 'task' | 'occurrence',
 *     missedAt, missedReason, ... }
 *
 * plus `taskId`, `missedKey` and `fromInbox` for a one-off task, and
 * `recurringTemplateId` for an occurrence.
 *
 * Left out: a row whose task is back in a list, an occurrence completed or
 * worked on after its skip, another member's, and anything older than a miss
 * is kept for.
 */
export function missedRowsReader({
  missedTasks, tasks = [], unscheduledTasks = [], recurringTasks = [], joboRecords, isVisibleForUser,
  cutoff = missedTaskCutoff(),
} = {}) {
  const oneOffs = new Map();
  for (const row of missedOneOffRows({ missedTasks, tasks, unscheduledTasks, isVisibleForUser, cutoff })) {
    if (!oneOffs.has(row.date)) oneOffs.set(row.date, []);
    oneOffs.get(row.date).push(row);
  }
  const skipping = (recurringTasks || []).filter((template) => Object.values(template?.exceptions || {}).some(isSkipException));
  const occurrences = (date) => skippedOccurrences(skipping, date, { records: joboRecords ?? [], isVisibleForUser })
    .filter((row) => row.skipState === 'skipped')
    .map((row) => ({
      ...row, id: `missed-${row.id}`, startTime: row.isAllDay ? null : row.startTime,
      missed: true, missedKind: 'occurrence', missedAt: row.skippedAt, missedReason: row.skipReason ?? '',
    }));
  return (date) => (date < cutoff ? [] : [...(oneOffs.get(date) ?? []), ...occurrences(date)].sort(byTime));
}
