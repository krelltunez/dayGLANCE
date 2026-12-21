// Which habits belong to a given day, and which past days show their rings
// (#2608). One rule for the day header's rings and the past-day popup, so the
// popup never offers a habit the header did not draw.

import { dateToString } from './taskUtils.js';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/**
 * The habits a day holds: scheduled on its weekday, and already created by
 * then (a habit made today has nothing to log for last week). A habit with no
 * createdAt (older data) counts as always there.
 *
 * @param {Array<object>} habits  active habits
 * @param {string} dateStr        YYYY-MM-DD
 */
export function habitsForDay(habits, dateStr) {
  if (!habits?.length || !dateStr) return [];
  const weekday = new Date(`${dateStr}T12:00:00`).getDay();
  return habits.filter((h) => {
    if (!(h.scheduledDays ?? ALL_DAYS).includes(weekday)) return false;
    const created = (h.createdAt || '').slice(0, 10);
    return !created || created <= dateStr;
  });
}

/** YYYY-MM-DD for the day before `now`. */
export function yesterdayStr(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
  return dateToString(d);
}

/**
 * Whether a past day's header draws habit rings: a day with a log, as before,
 * and also yesterday with no log at all, so a habit missed as the day tipped
 * over at midnight can still be filled in. Never today or a future day.
 */
export function showsPastHabitRings(dateStr, habitLogs, now = new Date()) {
  const todayStr = dateToString(now);
  if (!dateStr || dateStr >= todayStr) return false;
  return !!habitLogs?.[dateStr] || dateStr === yesterdayStr(now);
}

/**
 * Whether a habit's past count can be changed by hand. A habit filled from
 * Health Connect or HealthKit (it has a `source`) is rewritten by the next
 * health sync, so an edit would not hold.
 */
export function isHabitHandEditable(habit) {
  return !!habit && !habit.source;
}
