import { getOccurrencesInRange } from './recurrenceEngine.js';
import { recurringTaskInstance } from './expandRecurringTasks.js';

// How far ahead seriesDate looks for the next occurrence, as getNextOccurrence.
const HORIZON_YEARS = 10;

/**
 * The day a list that shows a series once shows it on: today when it occurs
 * today, otherwise the next day it occurs. The card's RecurringSeriesRow and
 * its notes panel, and the Planner's card, open the editor on that
 * occurrence. Opening on today when the series does not occur today handed
 * the editor an occurrence that does not exist: a yearly series on 1 January
 * showed today's date, and saving it moved the series to today
 * (editedSeriesStart anchors a yearly series on the occurrence it is saved
 * from). A series with no occurrence ahead (the card hides those) is today.
 * @returns {string} 'YYYY-MM-DD'
 */
export function seriesDate(template, todayStr) {
  const end = `${String(Number(todayStr.slice(0, 4)) + HORIZON_YEARS).padStart(4, '0')}${todayStr.slice(4)}`;
  const [next] = getOccurrencesInRange(template, todayStr, end, 1);
  return next ?? todayStr;
}

/**
 * A recurring series as the task it is on `dateStr`, for the lists that show a
 * series once (on seriesDate): the exception-aware instance, in the
 * expandedRecurringTasks shape App.jsx gives the timeline (one builder,
 * recurringTaskInstance, so an occurrence opened here carries what one opened
 * on the timeline does: its assignment, energy and creation), and the
 * editor's and the notes actions' recurring-id routing work unchanged.
 * `occurs` (that day) is beside it, not on it: the instance goes to the
 * editor as it is.
 * @returns {{ instance: object, occurs: boolean }}
 */
export function seriesInstance(template, dateStr) {
  const occurs = getOccurrencesInRange(template, dateStr, dateStr).length > 0;
  const instance = recurringTaskInstance(template, dateStr);
  return { instance: { ...instance, completed: occurs && instance.completed }, occurs };
}
