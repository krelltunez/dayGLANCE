import { shiftDateStr } from '@glance-apps/agenda-core';

// What a task placed on `dateStr` slides past (App's
// getAdjustedTimeForImportedConflicts, packages/agenda-core adjustPastConflicts):
// the day's timed imported rows (calendar events and task-calendar reminders)
// and the night before's, whose overnight piece still holds the hours after
// midnight (#2278). Not an event the user marked as skipped (#2554,
// hooks/useSkippedEvents.js): it holds no time, so a task placed over it
// stays where it was put.
export function eventObstacles(tasks, dateStr, isEventSkipped = () => false) {
  const holds = (t) => t.imported && !t.isAllDay && !isEventSkipped(t);
  const prev = shiftDateStr(dateStr, -1);
  return {
    tasks: tasks.filter((t) => t.date === dateStr && holds(t)),
    prevDayTasks: tasks.filter((t) => t.date === prev && holds(t)),
  };
}
