// What one occurrence of a series was, on its date: that date's exception
// over the template. Used by the completion detector (the app's) and by
// the day model here.

/**
 * The occurrence the user saw on one date: the template with that date's
 * exception applied, on the fallback the instance expansion uses everywhere
 * else (useTaskDerived, App). A one-off reschedule or rename must be what
 * the capture-once title and planSnapshot preserve.
 */
export function resolveOccurrence(template, date) {
  const exception = template?.exceptions?.[date] || {};
  return {
    title: exception.title ?? template?.title,
    startTime: exception.startTime ?? template?.startTime,
    duration: exception.duration ?? template?.duration,
    isAllDay: exception.isAllDay ?? template?.isAllDay ?? false,
  };
}
