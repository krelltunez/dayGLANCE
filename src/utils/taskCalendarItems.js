// The tasks a Task Calendar URL put on the calendar, and taking them off when
// the URL is cleared (#2607).
//
// A sync replaces these tasks wholesale from the feed, but only while there is
// a URL: syncTaskCalendar returns before its replacement when the field is
// empty. Clearing the field therefore left every imported task in place, 15
// minutes long, for good. Removing them writes tombstones, as the feed's own
// deletions do: these tasks sync through the cloud, and without a tombstone the
// merge treats the copy still on the server as remote-only and brings it back.
// Adding the URL again later is safe: the re-imported tasks are stamped when
// they are saved, after the tombstone, and a newer stamp wins over it.

/** A task the task calendar feed imported (not one from an imported .ics file). */
export const isSyncedTaskCalendarItem = (task) => !!task?.isTaskCalendar && task.importSource !== 'file';

/**
 * Whether the server holds where a task sits (#2661): a task from the task
 * calendar feed, which every sync replaces with the server's copy. dayGLANCE
 * writes back completion only, so a move made here would last until the next
 * sync, and one to the Inbox would leave a copy there; every drag refuses it.
 * One from an imported .ics file is never replaced and moves freely, as does
 * a row of the device's own calendar, whose move is written to it.
 */
export const isHeldByTaskCalendar = (task) => isSyncedTaskCalendarItem(task) && !task.nativeEventId;

/**
 * @param {Array<object>} tasks        the day-planner tasks
 * @param {object} tombstones          id → ISO time, the current `deletedTaskIds`
 * @param {string} nowIso              the deletion time to record
 * @returns {{ removedIds: string[], tombstones: object }}  `tombstones` is a new object
 */
export function taskCalendarRemoval(tasks, tombstones, nowIso) {
  const removedIds = (tasks || []).filter(isSyncedTaskCalendarItem).map((t) => String(t.id));
  const next = { ...(tombstones || {}) };
  for (const id of removedIds) next[id] = nowIso;
  return { removedIds, tombstones: next };
}

/** Whether a change to the Task Calendar URL field empties it. */
export const clearsTaskCalendarUrl = (previous, next) => !!String(previous || '').trim() && !String(next || '').trim();
