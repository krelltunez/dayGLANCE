import { dateToString } from './taskUtils.js';

/**
 * Deleting a repeating task, from one occurrence on: the three choices the
 * app's delete dialog offers, as a planner over the series list. Moved
 * unchanged out of useTaskActions' deleteRecurringInstance so voice deletes
 * a series the same way the dialog does.
 *
 *  - 'this':   that date's exception becomes { deleted: true } (its own edits
 *              go with it, as they always have).
 *  - 'future': the series ends the day before.
 *  - 'series': the template is removed. The caller records its tombstone
 *              (recordDeletedTaskTombstone) before writing the result: that
 *              is a storage write, and this module stays pure.
 *
 * Returns { recurringTasks, tombstoneId }, tombstoneId set only for 'series'.
 * A template not in the list leaves the list as it was.
 */
export function deleteRecurring(recurringTasks, { templateId, dateStr, mode, nowIso = new Date().toISOString() }) {
  const list = recurringTasks ?? [];
  if (mode === 'this') {
    return {
      recurringTasks: list.map((t) => (t.id !== templateId ? t : {
        ...t, exceptions: { ...t.exceptions, [dateStr]: { deleted: true } }, lastModified: nowIso,
      })),
      tombstoneId: null,
    };
  }
  if (mode === 'future') {
    const dayBefore = new Date(dateStr + 'T12:00:00');
    dayBefore.setDate(dayBefore.getDate() - 1);
    const endDate = dateToString(dayBefore);
    return {
      recurringTasks: list.map((t) => (t.id !== templateId ? t : {
        ...t, recurrence: { ...t.recurrence, endDate }, lastModified: nowIso,
      })),
      tombstoneId: null,
    };
  }
  if (mode === 'series') {
    return { recurringTasks: list.filter((t) => t.id !== templateId), tombstoneId: templateId };
  }
  return { recurringTasks: list, tombstoneId: null };
}
