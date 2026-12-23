// Recurring templates → virtual per-date instances, over an inclusive date
// range. Lifted verbatim out of the `expandedRecurringTasks` memo in App.jsx
// so the widget month window (widgetMonthWindow.js) can be tested through the
// same expansion the app renders with, not a stand-in for it. The range comes
// from computeRecurringExpansionRange (recurringExpansionRange.js).

import { overnightSpillMinutes, shiftDateStr } from '@glance-apps/agenda-core';
import { getOccurrencesInRange } from './recurrenceEngine.js';
import { recurringTaskInstance } from '@glance-apps/jobo-core/src/recurringInstance.js';

// The occurrence shape lives in @glance-apps/jobo-core, beside the skip rules
// and the statistics that read past occurrences through it.
export { recurringTaskInstance };

/**
 * @param recurringTasks  Templates.
 * @param opts.rangeStart 'YYYY-MM-DD', inclusive.
 * @param opts.rangeEnd   'YYYY-MM-DD', inclusive.
 * @param opts.today      'YYYY-MM-DD' — past uncompleted timed instances are
 *                        dropped (all-day ones surface as overdue instead).
 * @returns Instance task objects, keyed `recurring-<templateId>-<date>`.
 */
export function expandRecurringTasks(recurringTasks, { rangeStart, rangeEnd, today }) {
  const instances = [];
  const yesterday = today ? shiftDateStr(today, -1) : null;
  for (const template of recurringTasks) {
    const occurrences = getOccurrencesInRange(template, rangeStart, rangeEnd);
    for (const dateStr of occurrences) {
      const completed = (template.completedDates || []).includes(dateStr);
      const exception = template.exceptions?.[dateStr];
      const instance = recurringTaskInstance(template, dateStr);
      // Don't show past uncompleted recurring instances (except all-day — those
      // surface as overdue), nor one that started yesterday and ran past
      // midnight: that one is still today's business until today ends (#2278).
      // It draws its after-midnight piece on today's timeline and turns
      // overdue at its real end (getOverdueTasks.js).
      if (dateStr < today && !completed && !(exception?.isAllDay ?? template.isAllDay)
        && !(dateStr === yesterday && overnightSpillMinutes(instance) > 0)) continue;
      instances.push(instance);
    }
  }
  return instances;
}
