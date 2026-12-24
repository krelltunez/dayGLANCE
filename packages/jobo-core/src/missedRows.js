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
  const visible = (row) => typeof isVisibleForUser !== 'function' || isVisibleForUser(row);
  const live = new Set([...tasks, ...unscheduledTasks].map((task) => String(task?.id)));
  const oneOffs = new Map();
  for (const [key, row] of Object.entries(normalizeMissedTasks(missedTasks))) {
    if (row.deleted || row.date < cutoff || live.has(row.taskId) || !visible(row)) continue;
    const { taskId, date, title, color, projectId, assignedUserSyncIds, plan, fromInbox, reason, at } = row;
    if (!oneOffs.has(date)) oneOffs.set(date, []);
    oneOffs.get(date).push({
      id: `missed-${key}`, date, title, color, projectId, assignedUserSyncIds, ...plan,
      missed: true, missedKind: 'task', missedAt: at, missedReason: reason ?? '',
      taskId, missedKey: key, ...(fromInbox ? { fromInbox: true } : {}),
    });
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
