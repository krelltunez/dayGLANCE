// One occurrence of a recurring series, task-shaped: the template with that
// date's exception over it. The app's expansion (utils/expandRecurringTasks.js)
// builds every instance with this, and the skip rules and the statistics
// read past occurrences through it.
import { occurrenceRecurrenceType } from '@glance-apps/agenda-core';
import { occurrenceSubtasks } from './recurringSubtasks.js';

// The same occurrence shape is also used by read-only historical statistics.
// Keeping this separate does not change which dates the live app expands.
export function recurringTaskInstance(template, date) {
  const completed = (template.completedDates || []).includes(date);
  const exception = template.exceptions?.[date];
  return {
    id: `recurring-${template.id}-${date}`,
    title: exception?.title ?? template.title,
    startTime: exception?.startTime ?? template.startTime,
    duration: exception?.duration ?? template.duration,
    color: exception?.color ?? template.color,
    completed,
    isAllDay: exception?.isAllDay ?? template.isAllDay ?? false,
    // Assignment is series-level by default (inherited from the template),
    // but an instance can carry its own override when assigned "this only".
    assignedUserSyncIds: exception?.assignedUserSyncIds ?? template.assignedUserSyncIds,
    notes: template.notes || '',
    // The series' subtasks with this date's ticks (utils/recurringSubtasks.js).
    subtasks: occurrenceSubtasks(template, date),
    // Energy-axis override is series-level (see setTaskEnergy); the
    // expansion is an explicit field list, so it must be carried here or
    // instances silently fall back to auto-derivation.
    energy: template.energy,
    date,
    isRecurring: true,
    recurringTemplateId: template.id,
    recurrenceType: occurrenceRecurrenceType(template.recurrence),
    // Project membership is series-level (stored on the template);
    // instances inherit it so project-filtered views keep occurrences.
    projectId: template.projectId,
    // The series' creation (utils/createdAt.js), so the editor can show it and
    // an occurrence turned into its own task (a cross-date drag spreads this
    // object) inherits it rather than being stamped as created on the spot.
    createdAt: template.createdAt ?? null,
    ...(template.isExample ? { isExample: true } : {}),
  };
}
