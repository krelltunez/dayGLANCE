// A task placed over a calendar event or a routine slides past it
// (adjustPastConflicts in @glance-apps/agenda-core). This is what the user is
// told when that happens, and the way to have it where it was put (#2554):
// the notice is the app's toast, with Undo (the placement's own step) and
// "Keep at 08:30", which moves the task back to the time asked for, over the
// event. The timeline already draws a task over an event without splitting
// either (utils/conflictPosition.js), so nothing else has to change for it to
// show.
//
// Pure: the hooks that place a task say WHERE it went (`placement`), the app
// turns that into the toast here, and the Keep step is the two reducers below,
// applied through the app's setters as one undo step.

import { obstacleName } from './dayOccupancy.js';

/**
 * Where a slid placement put the task, for the Keep step. A row in `tasks`
 * (an Inbox task scheduled, a task moved, a new task, an occurrence moved to
 * another date as its own task) or a recurring occurrence's exception (an
 * occurrence moved within its date). Null when the task is not ours to place
 * over the event: a device calendar's event, whose time is written back to the
 * device calendar.
 */
export const taskPlacement = (taskId, date) => ({ taskId, date });
export const occurrencePlacement = (templateId, date) => ({ templateId, date });

/**
 * The toast for a slid placement. `actionable` offers Undo, so the caller must
 * have pushed the placement's undo step (every caller does, before it places).
 * `keep` carries what the Keep step needs, and the time it left the task at,
 * so a task moved again since is not pulled back.
 */
export function slideNotice({ obstacle, requestedTime, placedTime, placement = null }, { t, formatTime = (s) => s }) {
  const name = obstacleName(obstacle);
  const time = formatTime(placedTime);
  const message = name
    ? t('timeline.slidPast', { time, name })
    : t('timeline.slidPastUnnamed', { time });
  const canKeep = !!placement && !!requestedTime && requestedTime !== placedTime;
  return {
    message,
    actionable: true,
    ...(canKeep ? {
      keep: { ...placement, startTime: requestedTime, placedTime, timeLabel: formatTime(requestedTime) },
    } : {}),
  };
}

const isTaskKeep = (keep) => keep?.taskId !== undefined && keep?.taskId !== null;

// Still where the placement left it: the Keep step moves nothing that has
// moved, gone all-day or been removed since (one check, for the reader and
// the reducers alike).
const rowIsAsPlaced = (row, keep) => row.id === keep.taskId && row.date === keep.date
  && !row.isAllDay && row.startTime === keep.placedTime;
const exceptionIsAsPlaced = (exception, keep) => !!exception && !exception.deleted
  && !exception.isAllDay && exception.startTime === keep.placedTime;

/** The row or occurrence the Keep step would move, as it is now, or null when it has moved since. */
export function findKept({ tasks = [], recurringTasks = [] }, keep) {
  if (!keep) return null;
  if (isTaskKeep(keep)) {
    return tasks.find((t) => rowIsAsPlaced(t, keep)) || null;
  }
  const template = recurringTasks.find((t) => t.id === keep.templateId);
  return template && exceptionIsAsPlaced(template.exceptions?.[keep.date], keep) ? template : null;
}

/** The Keep step on `tasks`: the placed row at the time asked for. Other rows are returned as they are. */
export const keepInTasks = (keep) => (tasks) => (isTaskKeep(keep)
  ? tasks.map((t) => (rowIsAsPlaced(t, keep)
    ? { ...t, startTime: keep.startTime, transitionId: crypto.randomUUID() }
    : t))
  : tasks);

/** The Keep step on `recurringTasks`: the occurrence's exception at the time asked for. */
export const keepInRecurring = (keep, now = new Date().toISOString()) => (recurringTasks) => (isTaskKeep(keep)
  ? recurringTasks
  : recurringTasks.map((t) => {
    const exception = t.exceptions?.[keep.date];
    if (t.id !== keep.templateId || !exceptionIsAsPlaced(exception, keep)) return t;
    return { ...t, exceptions: { ...t.exceptions, [keep.date]: { ...exception, startTime: keep.startTime } }, lastModified: now };
  }));

/** The id the undo step names for the kept task (a recurring occurrence by its occurrence id). */
export const keptTaskId = (keep) => (isTaskKeep(keep) ? keep.taskId : `recurring-${keep.templateId}-${keep.date}`);
