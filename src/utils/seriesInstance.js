import { getOccurrencesInRange } from './recurrenceEngine.js';
import { occurrenceSubtasks } from './recurringSubtasks.js';

/**
 * A recurring series as the task it is on `dateStr`, for the lists that show a
 * series once (the card's RecurringSeriesRow and the notes panel it opens, on
 * today; the Planner's card, on the next day it occurs): the
 * exception-aware instance, in the expandedRecurringTasks shape App.jsx gives
 * the timeline, so the editor's and the notes actions' recurring-id routing
 * work unchanged. `occurs` (that day) is beside it, not on it: the instance goes to
 * the editor as it is.
 * @returns {{ instance: object, occurs: boolean }}
 */
export function seriesInstance(template, dateStr) {
  const exc = template.exceptions?.[dateStr] || {};
  const occurs = getOccurrencesInRange(template, dateStr, dateStr).length > 0;
  const completed = occurs && (template.completedDates || []).includes(dateStr);
  const instance = {
    id: `recurring-${template.id}-${dateStr}`,
    title: exc.title ?? template.title,
    startTime: exc.startTime ?? template.startTime,
    duration: exc.duration ?? template.duration,
    color: exc.color ?? template.color,
    isAllDay: exc.isAllDay ?? template.isAllDay ?? false,
    notes: template.notes || '',
    subtasks: occurrenceSubtasks(template, dateStr),
    completed,
    date: dateStr,
    isRecurring: true,
    recurringTemplateId: template.id,
    recurrenceType: template.recurrence?.type,
    projectId: template.projectId,
  };
  return { instance, occurs };
}
