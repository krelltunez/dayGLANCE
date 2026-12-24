// The `repeat` argument (#2066): the wire shape an agent writes, validated and
// turned into the recurrence object the app stores. Pure, in the
// mcpCreateArgs.ts style, so every accept/reject decision is unit-tested.
//
// THE WIRE SHAPE MIRRORS WHAT THE APP CAN REPEAT, nothing more. The engine
// (packages/agenda-core/src/recurrence.js) and the editor's presets offer:
//
//   daily
//   weekly    on chosen weekdays            (days_of_week; default: start's)
//   biweekly  every 2 weeks on chosen days  (days_of_week; default: start's)
//   monthly   on a day of the month         (day_of_month 1-31, clamped to
//                                            the month's last day; default:
//                                            start's day)
//             or on the nth weekday         (nth_weekday { week 1-5, day };
//                                            a 5th that a month lacks is
//                                            skipped)
//   yearly    on the start's month and day
//
// each of them every `interval` periods (every 3 months, every 10 days;
// 1-99, default 1), plus an optional end: `until` (inclusive local date)
// and/or `count` (total occurrences). An interval the app cannot hold is a
// typed rejection, never silently approximated. `biweekly` is every 2 weeks
// and takes no interval of its own; weekly with interval 2 is stored as it.

import { isValidLocalDate } from '@glance-apps/mcp-host';

export const REPEAT_FREQUENCIES = ['daily', 'weekly', 'biweekly', 'monthly', 'yearly'] as const;
export type RepeatFrequency = typeof REPEAT_FREQUENCIES[number];

export const WEEKDAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

const REPEAT_KEYS = ['frequency', 'interval', 'days_of_week', 'day_of_month', 'nth_weekday', 'until', 'count'];
export const MAX_REPEAT_COUNT = 1000;
/** MAX_RECURRENCE_INTERVAL in packages/agenda-core/src/recurrence.js. */
export const MAX_REPEAT_INTERVAL = 99;

/** The recurrence object as the app stores it, minus startDate (the caller owns that). */
export interface RecurrencePattern {
  type: RepeatFrequency;
  /** Every N periods; absent for 1, and never on biweekly. */
  interval?: number;
  daysOfWeek?: number[];
  monthDay?: number | null;
  monthWeekday?: { week: number; day: number } | null;
  endDate?: string;
  maxOccurrences?: number;
}

export type RepeatResult =
  | { ok: true; recurrence: RecurrencePattern }
  | { ok: false; code: 'validation'; message: string };

const reject = (message: string): RepeatResult => ({ ok: false, code: 'validation', message });

const weekdayOf = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();
const dayOfMonthOf = (date: string): number => Number(date.slice(8, 10));

const SUPPORTED =
  'dayGLANCE repeats daily, weekly on chosen days, every 2 weeks (biweekly) on chosen days, monthly on a day ' +
  'of the month or on the nth weekday, or yearly, each of them every `interval` periods (1-99).';

/**
 * Validate `repeat` and build the stored recurrence pattern.
 *
 * @param repeat  The wire argument.
 * @param anchor  The series' first date for a create, or the edited
 *                occurrence's date for a series edit: defaults (weekday, day
 *                of month) come from it, and `until` may not precede it.
 */
export function parseRepeat(repeat: unknown, anchor: string): RepeatResult {
  if (typeof repeat !== 'object' || repeat === null || Array.isArray(repeat)) {
    return reject(`repeat must be an object such as {"frequency":"weekly","days_of_week":["mon"]}, got ${JSON.stringify(repeat)}`);
  }
  const r = repeat as Record<string, unknown>;

  const unknown = Object.keys(r).filter((k) => !REPEAT_KEYS.includes(k));
  if (unknown.length) {
    return reject(`repeat does not take ${unknown.map((k) => JSON.stringify(k)).join(', ')}. Its fields are ${REPEAT_KEYS.join(', ')}.`);
  }

  const { frequency, interval, days_of_week, day_of_month, nth_weekday, until, count } = r;
  if (typeof frequency !== 'string' || !(REPEAT_FREQUENCIES as readonly string[]).includes(frequency)) {
    return reject(`repeat.frequency must be one of ${REPEAT_FREQUENCIES.join(', ')}, got ${JSON.stringify(frequency)}. ${SUPPORTED}`);
  }
  const type = frequency as RepeatFrequency;
  const weeklyLike = type === 'weekly' || type === 'biweekly';

  if (days_of_week !== undefined && !weeklyLike) {
    return reject(`repeat.days_of_week applies to weekly and biweekly only, not ${type}.`);
  }
  if ((day_of_month !== undefined || nth_weekday !== undefined) && type !== 'monthly') {
    return reject(`repeat.day_of_month and repeat.nth_weekday apply to monthly only, not ${type}.`);
  }
  if (day_of_month !== undefined && nth_weekday !== undefined) {
    return reject('repeat.day_of_month and repeat.nth_weekday contradict each other: a monthly series is on one or the other.');
  }

  if (interval !== undefined) {
    if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1 || interval > MAX_REPEAT_INTERVAL) {
      return reject(
        `repeat.interval must be an integer 1-${MAX_REPEAT_INTERVAL}: every that many days, weeks, months or years ` +
        `(3 with monthly is quarterly), got ${JSON.stringify(interval)}. ${SUPPORTED}`,
      );
    }
    if (type === 'biweekly' && interval !== 1) {
      return reject(
        'repeat.interval does not apply to biweekly, which is every 2 weeks by itself. For another spacing in weeks ' +
        'use {"frequency":"weekly","interval":N}.',
      );
    }
  }
  const every = typeof interval === 'number' ? interval : 1;

  // Every 2 weeks is stored as biweekly, the type it has always had.
  const recurrence: RecurrencePattern = { type: type === 'weekly' && every === 2 ? 'biweekly' : type };
  if (every > 1 && recurrence.type !== 'biweekly') recurrence.interval = every;

  if (weeklyLike) {
    if (days_of_week === undefined) {
      recurrence.daysOfWeek = [weekdayOf(anchor)];
    } else {
      if (!Array.isArray(days_of_week) || days_of_week.length === 0) {
        return reject(`repeat.days_of_week must be a non-empty array of ${WEEKDAY_NAMES.join(', ')}, got ${JSON.stringify(days_of_week)}`);
      }
      const days: number[] = [];
      for (const name of days_of_week) {
        const dow = typeof name === 'string' ? (WEEKDAY_NAMES as readonly string[]).indexOf(name.toLowerCase()) : -1;
        if (dow < 0) {
          return reject(`repeat.days_of_week takes ${WEEKDAY_NAMES.join(', ')}, got ${JSON.stringify(name)}`);
        }
        if (!days.includes(dow)) days.push(dow);
      }
      recurrence.daysOfWeek = days.sort((a, b) => a - b);
    }
  }

  if (type === 'monthly') {
    if (nth_weekday !== undefined) {
      const nw = nth_weekday as Record<string, unknown> | null;
      const week = nw && typeof nw === 'object' ? nw['week'] : undefined;
      const dayName = nw && typeof nw === 'object' ? nw['day'] : undefined;
      if (typeof week !== 'number' || !Number.isInteger(week) || week < 1 || week > 5) {
        return reject(
          `repeat.nth_weekday.week must be an integer 1-5 (5 = the fifth, skipped in months without one; there is no "last"), got ${JSON.stringify(week)}`,
        );
      }
      const day = typeof dayName === 'string' ? (WEEKDAY_NAMES as readonly string[]).indexOf(dayName.toLowerCase()) : -1;
      if (day < 0) {
        return reject(`repeat.nth_weekday.day takes ${WEEKDAY_NAMES.join(', ')}, got ${JSON.stringify(dayName)}`);
      }
      recurrence.monthDay = null;
      recurrence.monthWeekday = { week, day };
    } else {
      const md = day_of_month === undefined ? dayOfMonthOf(anchor) : day_of_month;
      if (typeof md !== 'number' || !Number.isInteger(md) || md < 1 || md > 31) {
        return reject(`repeat.day_of_month must be an integer 1-31 (clamped to the last day in shorter months), got ${JSON.stringify(md)}`);
      }
      recurrence.monthDay = md;
      recurrence.monthWeekday = null;
    }
  }

  if (until !== undefined) {
    if (!isValidLocalDate(until)) {
      return reject(`repeat.until must be a real local calendar date in strict YYYY-MM-DD form, got ${JSON.stringify(until)}`);
    }
    if ((until as string) < anchor) {
      return reject(`repeat.until (${until as string}) is before ${anchor}, so the series would have no occurrence from there on.`);
    }
    recurrence.endDate = until as string;
  }
  if (count !== undefined) {
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > MAX_REPEAT_COUNT) {
      return reject(`repeat.count must be an integer 1-${MAX_REPEAT_COUNT} (total occurrences), got ${JSON.stringify(count)}`);
    }
    recurrence.maxOccurrences = count;
  }

  return { ok: true, recurrence };
}
