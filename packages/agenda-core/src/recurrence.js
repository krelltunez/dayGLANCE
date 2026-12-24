// Recurrence expansion — MOVED verbatim from src/utils/recurrenceEngine.js
// (2026-09-02) so the Obsidian plugin's agenda view expands recurring
// series with the SAME code the app does. src/utils/recurrenceEngine.js
// is now a re-export shim; nothing else about this module changed.

const dateToString = (date) => {
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** The longest spacing a series can have: every 99 days, weeks, months or years. */
export const MAX_RECURRENCE_INTERVAL = 99;

/**
 * How many periods apart a series' occurrences are: `recurrence.interval`
 * (every 3 months, every 10 days), 1 when it has none. `biweekly` is every 2
 * weeks and stays its own type, so a series made by an earlier build, and one
 * read by one, keeps meaning what it did. Anything that is not a whole number
 * from 1 to MAX_RECURRENCE_INTERVAL reads as 1, never as a guess.
 */
export const recurrenceInterval = (recurrence) => {
  if (recurrence?.type === 'biweekly') return 2;
  const n = recurrence?.interval;
  return Number.isInteger(n) && n >= 1 && n <= MAX_RECURRENCE_INTERVAL ? n : 1;
};

/**
 * Compute all occurrence date strings (YYYY-MM-DD) of a recurring task template
 * that fall within [rangeStartStr, rangeEndStr] inclusive.
 *
 * Optimised with fast-forward logic so it doesn't iterate every day from the
 * start date when the range is far in the future.
 *
 * `maxResults` stops the walk once that many occurrences are in hand. Callers
 * that only need the next one (getNextOccurrence, and through it the project
 * views) would otherwise materialise the whole window to read element 0 — a
 * daily series over two years built 732 dates to return one.
 */
export const getOccurrencesInRange = (template, rangeStartStr, rangeEndStr, maxResults = Infinity) => {
  const rec = template.recurrence;
  if (!rec) return [];
  const results = [];
  const startDate = new Date(rec.startDate + 'T12:00:00');
  const rangeStart = new Date(rangeStartStr + 'T12:00:00');
  const rangeEnd = new Date(rangeEndStr + 'T12:00:00');
  const endDate = rec.endDate ? new Date(rec.endDate + 'T12:00:00') : null;
  let count = 0;
  const maxOcc = rec.maxOccurrences || Infinity;

  const addIfInRange = (d) => {
    if (count >= maxOcc) return false;
    if (endDate && d > endDate) return false;
    const ds = dateToString(d);
    if (template.exceptions && (template.exceptions[ds]?.deleted || template.exceptions[ds]?.skipped)) { count++; return true; }
    if (d >= rangeStart && d <= rangeEnd) results.push(ds);
    count++;
    return results.length < maxResults;
  };

  const interval = recurrenceInterval(rec);

  if (rec.type === 'daily') {
    // Fast-forward: skip directly to the first occurrence on or after
    // rangeStart instead of iterating from a potentially distant startDate.
    // Adjust count so maxOccurrences still works.
    const cursor = new Date(startDate);
    if (rangeStart > startDate) {
      // All noon-anchored dates, so dividing by 86400000 and rounding handles DST correctly.
      const days = Math.round((rangeStart.getTime() - startDate.getTime()) / 86400000);
      count = Math.ceil(days / interval);
      cursor.setDate(cursor.getDate() + count * interval);
    }
    while (cursor <= rangeEnd && count < maxOcc) {
      if (endDate && cursor > endDate) break;
      if (!addIfInRange(cursor)) break;
      cursor.setDate(cursor.getDate() + interval);
    }
  } else if (rec.type === 'weekly' || rec.type === 'biweekly') {
    const step = interval;
    const days = (rec.daysOfWeek && rec.daysOfWeek.length > 0) ? rec.daysOfWeek : [startDate.getDay()];
    // Copied before sorting: `days` is often rec.daysOfWeek itself, and this
    // runs inside render-path memos — sorting in place mutated the template
    // held in React state. Hoisted out of the loop while we're here.
    const sortedDays = [...days].sort((a, b) => a - b);
    // Find the week start (Sunday) of the start date
    const weekStart = new Date(startDate);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay());
    // Fast-forward weekStart to the week that contains rangeStart, adjusting count.
    if (rangeStart > startDate) {
      const rangeWeekStart = new Date(rangeStart);
      rangeWeekStart.setDate(rangeWeekStart.getDate() - rangeWeekStart.getDay());
      const msPerCycle = 7 * step * 86400000;
      const cyclesSkip = Math.max(0, Math.floor((rangeWeekStart.getTime() - weekStart.getTime()) / msPerCycle));
      if (cyclesSkip > 0) {
        weekStart.setDate(weekStart.getDate() + cyclesSkip * 7 * step);
        // The first cycle may start partway through its selected weekdays.
        // Count its eligible days plus every complete cycle skipped after it,
        // including occurrences hidden by exceptions, just like addIfInRange.
        const firstCycleCount = days.filter((dow) => dow >= startDate.getDay()).length;
        count = firstCycleCount + (cyclesSkip - 1) * days.length;
      }
    }
    const cursor = new Date(weekStart);
    let stop = false;
    while (!stop && cursor <= rangeEnd && count < maxOcc) {
      for (const dow of sortedDays) {
        const d = new Date(cursor);
        d.setDate(d.getDate() + dow);
        if (d < startDate) continue;
        if (endDate && d > endDate) { stop = true; break; }
        if (d > rangeEnd) { stop = true; break; }
        if (!addIfInRange(d)) { stop = true; break; }
      }
      cursor.setDate(cursor.getDate() + 7 * step);
    }
  } else if (rec.type === 'monthly') {
    // Every `interval` months, counted from the start's own month.
    const cursor = new Date(startDate);
    cursor.setDate(1);
    while (cursor <= rangeEnd && count < maxOcc) {
      let target;
      if (rec.monthWeekday) {
        // Nth weekday of month (e.g., 1st Monday)
        const { week, day } = rec.monthWeekday;
        const firstOfMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
        const firstDow = firstOfMonth.getDay();
        let offset = day - firstDow;
        if (offset < 0) offset += 7;
        target = new Date(firstOfMonth);
        target.setDate(1 + offset + (week - 1) * 7);
        // Verify still in same month
        if (target.getMonth() !== cursor.getMonth()) {
          cursor.setMonth(cursor.getMonth() + interval, 1);
          continue;
        }
      } else {
        const md = rec.monthDay || startDate.getDate();
        const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        target = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(md, daysInMonth));
      }
      target.setHours(12, 0, 0, 0);
      if (target >= startDate) {
        if (endDate && target > endDate) break;
        if (!addIfInRange(target)) break;
      }
      cursor.setMonth(cursor.getMonth() + interval, 1);
    }
  } else if (rec.type === 'yearly') {
    // Each year's date comes from the START's month and day, not from the
    // previous occurrence. Stepping a running cursor (setFullYear + 1) carried
    // 29 February's overflow forward: 2024-02-29 became 2025-03-01 and then
    // stayed on 1 March, leap years included. A 29 February series still
    // shows on 1 March in years without one (Date's own overflow), as it
    // always has, so occurrences already saved against those dates keep
    // matching; only leap years return to the 29th.
    const month = startDate.getMonth();
    const day = startDate.getDate();
    for (let year = startDate.getFullYear(); count < maxOcc; year += interval) {
      const cursor = new Date(year, month, day, 12);
      if (cursor > rangeEnd) break;
      if (endDate && cursor > endDate) break;
      if (!addIfInRange(cursor)) break;
    }
  }
  return results;
};

// How far ahead getNextOccurrence is willing to look. Only a backstop against
// a pathological search: every real termination comes from the series itself
// (endDate, maxOccurrences) or from finding the occurrence. It was two years,
// which quietly reported "no next occurrence" for a series starting further
// out than that — and callers read that as "ended".
const NEXT_OCCURRENCE_HORIZON_YEARS = 10;

/**
 * Return the next occurrence date string (YYYY-MM-DD) of a recurring task
 * on or after today, or null if the series has no future occurrences.
 */
export const getNextOccurrence = (template) => {
  const today = dateToString(new Date());
  const futureEnd = new Date();
  futureEnd.setFullYear(futureEnd.getFullYear() + NEXT_OCCURRENCE_HORIZON_YEARS);
  const futureEndStr = dateToString(futureEnd);
  const [next] = getOccurrencesInRange(template, today, futureEndStr, 1);
  return next ?? null;
};

/**
 * Return the standard set of recurrence preset options for a given date string.
 * Used to populate the recurrence picker dropdown in the task editor.
 */
export const getRecurrencePresets = (dateStr, t, language = 'en') => {
  const taskDate = new Date(dateStr + 'T12:00:00');
  const dayName = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][taskDate.getDay()];
  const monthDay = taskDate.getDate();
  const monthName = ['January','February','March','April','May','June','July','August','September','October','November','December'][taskDate.getMonth()];
  const suffix = monthDay === 1 || monthDay === 21 || monthDay === 31 ? 'st' : monthDay === 2 || monthDay === 22 ? 'nd' : monthDay === 3 || monthDay === 23 ? 'rd' : 'th';
  const weekOfMonth = Math.ceil(monthDay / 7);
  const ordinals = ['','1st','2nd','3rd','4th','5th'];
  const translate = (key, values, fallback) => typeof t === 'function'
    ? t(key, { ...values, defaultValue: fallback })
    : fallback;
  const localizedDay = typeof t === 'function'
    ? new Intl.DateTimeFormat(language || 'en', { weekday: 'long' }).format(taskDate)
    : dayName;
  const localizedDate = typeof t === 'function'
    ? new Intl.DateTimeFormat(language || 'en', { month: 'long', day: 'numeric' }).format(taskDate)
    : `${monthName} ${monthDay}`;
  // Two ordinal keys, not one. A month DAY and an ordinal POSITION are the
  // same word in English ("the 5th", "the 2nd Monday") and diverge in French,
  // where the day is cardinal after the first ("le 5", but "le 1er") while the
  // position stays ordinal ("le 2e lundi"). Sharing one key made French wrong
  // on one side whichever way it was written.
  const localizedMonthDay = translate('recurrence.monthDayOrdinal', { count: monthDay, ordinal: true }, `${monthDay}${suffix}`);
  const localizedOrdinal = translate('recurrence.ordinal', { count: weekOfMonth, ordinal: true }, ordinals[weekOfMonth]);

  return [
    { label: translate('task.noRepeat', {}, 'None'), value: null },
    { label: translate('recurrence.everyDay', {}, 'Every day'), value: { type: 'daily' } },
    taskDate.getDay() === 0 || taskDate.getDay() === 6
      ? { label: translate('recurrence.everyWeekend', {}, 'Every weekend (Sat-Sun)'), value: { type: 'weekly', daysOfWeek: [0,6] } }
      : { label: translate('recurrence.everyWeekday', {}, 'Every weekday (Mon-Fri)'), value: { type: 'weekly', daysOfWeek: [1,2,3,4,5] } },
    { label: translate('recurrence.everyWeekOn', { day: localizedDay }, `Every week on ${dayName}`), value: { type: 'weekly', daysOfWeek: [taskDate.getDay()] } },
    { label: translate('recurrence.everyTwoWeeksOn', { day: localizedDay }, `Every 2 weeks on ${dayName}`), value: { type: 'biweekly', daysOfWeek: [taskDate.getDay()] } },
    { label: translate('recurrence.monthlyOnDate', { day: localizedMonthDay }, `Monthly on the ${monthDay}${suffix}`), value: { type: 'monthly', monthDay: monthDay, monthWeekday: null } },
    { label: translate('recurrence.monthlyOnOrdinalWeekday', { ordinal: localizedOrdinal, day: localizedDay }, `Monthly on the ${ordinals[weekOfMonth]} ${dayName}`), value: { type: 'monthly', monthDay: null, monthWeekday: { week: weekOfMonth, day: taskDate.getDay() } } },
    { label: translate('recurrence.yearlyOn', { date: localizedDate }, `Yearly on ${monthName} ${monthDay}`), value: { type: 'yearly' } },
  ];
};

const noon = (dateStr) => new Date(dateStr + 'T12:00:00');
const sundayOf = (dateStr) => {
  const d = noon(dateStr);
  d.setDate(d.getDate() - d.getDay());
  return d;
};

/**
 * The startDate a series should store after its pattern is changed to
 * `recurrence` from the occurrence on `dateStr`.
 *
 * The series never starts earlier than `origStart`: the engine expands from
 * startDate, so an earlier start invents occurrences from before the series
 * existed. Most patterns carry everything they need (daysOfWeek, monthDay,
 * monthWeekday) and keep `origStart` as it is. Two take part of their pattern
 * from startDate itself:
 *
 * - yearly recurs on startDate's month and day, and
 * - a series every N periods (biweekly, every 3 months, every 10 days) takes
 *   its phase from startDate: which weeks, months, days or years it is on.
 *
 * Keeping `origStart` for those recurs on the wrong day, or skips the
 * occurrence the edit was made from. So the start moves FORWARD to the
 * first date the new pattern, anchored on `dateStr`, produces on or after
 * `origStart`. Nothing between `origStart` and that date belonged to the new
 * pattern, so the series yields exactly the same occurrences, maxOccurrences
 * counts the same, and nothing is invented.
 *
 * An edit made from a date before `origStart` (or a series without one)
 * starts at `dateStr`, never on an invented earlier date.
 *
 * When the pattern, with `origStart`, already produces `dateStr`, nothing
 * needs to move and the start is kept. That is every ordinary save of an
 * occurrence (the mobile editor passes the unchanged pattern on each save),
 * and it matters where the engine shows an occurrence off the start's own
 * month/day: a yearly series started on 29 February shows on 1 March in other
 * years, and anchoring on that 1 March would move the series off its leap day.
 */
export const editedSeriesStart = (recurrence, origStart, dateStr) => {
  if (!origStart || dateStr < origStart) return dateStr;

  const type = recurrence?.type;
  const interval = recurrenceInterval(recurrence);
  if (type !== 'yearly' && interval === 1) return origStart;

  if (getOccurrencesInRange({ recurrence: { ...recurrence, startDate: origStart } }, dateStr, dateStr, 1).includes(dateStr)) {
    return origStart;
  }

  if (type === 'yearly') {
    // dateStr's month and day, in the first year on its phase that falls on
    // or after origStart. The search ends at dateStr's own year at the
    // latest; a 29 February is skipped in years that have none.
    const monthDay = dateStr.slice(4);
    const dateYear = Number(dateStr.slice(0, 4));
    for (let year = Number(origStart.slice(0, 4)); ; year++) {
      if ((dateYear - year) % interval !== 0) continue;
      const candidate = String(year).padStart(4, '0') + monthDay;
      if (candidate >= origStart && dateToString(noon(candidate)) === candidate) return candidate;
    }
  }

  if (type === 'weekly' || type === 'biweekly') {
    // Noon-anchored Sundays, so rounding absorbs DST.
    const weeks = Math.round((sundayOf(dateStr) - sundayOf(origStart)) / (7 * 86400000));
    const off = weeks % interval;
    if (off === 0) return origStart;
    // origStart's week is off phase, so nothing in it recurs: start on the
    // first selected day of the first week that is on it. With no daysOfWeek
    // the engine falls back to startDate's weekday, so that is dateStr's.
    const days = recurrence.daysOfWeek?.length ? recurrence.daysOfWeek : [noon(dateStr).getDay()];
    const start = sundayOf(origStart);
    start.setDate(start.getDate() + 7 * off + Math.min(...days));
    return dateToString(start);
  }

  if (type === 'monthly') {
    const months = (Number(dateStr.slice(0, 4)) - Number(origStart.slice(0, 4))) * 12
      + Number(dateStr.slice(5, 7)) - Number(origStart.slice(5, 7));
    const off = months % interval;
    if (off === 0) return origStart;
    // origStart's month is off phase: start on the pattern's own day in the
    // first month that is on it. A pattern with no day of its own takes the
    // start's, so that is dateStr's.
    const first = noon(origStart);
    first.setMonth(first.getMonth() + off, 1);
    const firstStr = dateToString(first);
    const { endDate: _e, maxOccurrences: _m, ...pattern } = recurrence;
    if (!pattern.monthWeekday && !pattern.monthDay) pattern.monthDay = noon(dateStr).getDate();
    // Far enough for a fifth weekday that few months have.
    const horizon = `${String(Number(dateStr.slice(0, 4)) + NEXT_OCCURRENCE_HORIZON_YEARS).padStart(4, '0')}${dateStr.slice(4)}`;
    const [start] = getOccurrencesInRange({ recurrence: { ...pattern, startDate: firstStr } }, firstStr, horizon, 1);
    return start ?? dateStr;
  }

  if (type === 'daily') {
    const days = Math.round((noon(dateStr) - noon(origStart)) / 86400000);
    const start = noon(origStart);
    start.setDate(start.getDate() + (days % interval));
    return dateToString(start);
  }

  return origStart;
};

const WEEKLY_TYPES = new Set(['weekly', 'biweekly']);

/**
 * Whether moving one occurrence to another date can move the series with it:
 * everything but a series on every single day, which is on both dates.
 */
export const seriesTakesDate = (recurrence) =>
  !!recurrence && (recurrence.type !== 'daily' || recurrenceInterval(recurrence) > 1);

/**
 * A recurring series moved so that its occurrence on `fromDate` falls on
 * `toDate` instead: the task editor's "All occurrences" for a changed date.
 * The pattern is moved first, by what each type takes from a date:
 *
 * - weekly and biweekly: `fromDate`'s weekday is swapped for `toDate`'s
 *   among the days (a day already there is not doubled);
 * - monthly on a day: the day becomes `toDate`'s;
 * - monthly on a weekday: the week and weekday become `toDate`'s, counted as
 *   the editor's presets count them (the 1st to 7th is the first week);
 * - yearly: nothing in the pattern; its day is the start's.
 *
 * The start is then placed as any pattern edit places it (editedSeriesStart,
 * anchored on `toDate`), so a yearly or biweekly series lands on `toDate`
 * and the start never moves earlier, except to `toDate` itself when the move
 * is to before the series began. End conditions are kept.
 *
 * A series every day has nothing to move and comes back unchanged. One every
 * N days has a phase, which the start carries, so it moves like the rest.
 * @returns {object} The new recurrence, startDate included.
 */
export const movedRecurrence = (recurrence, fromDate, toDate) => {
  if (!recurrence || !seriesTakesDate(recurrence)) return recurrence;
  const to = noon(toDate);
  let pattern = { ...recurrence };
  if (WEEKLY_TYPES.has(recurrence.type)) {
    const fromDow = noon(fromDate).getDay();
    const toDow = to.getDay();
    const days = getSelectedWeekdays(recurrence, fromDate);
    pattern.daysOfWeek = [...new Set(days.map((d) => (d === fromDow ? toDow : d)))].sort((a, b) => a - b);
  } else if (recurrence.type === 'monthly') {
    if (recurrence.monthWeekday) {
      pattern.monthWeekday = { week: Math.ceil(to.getDate() / 7), day: to.getDay() };
      pattern.monthDay = null;
    } else {
      pattern.monthDay = to.getDate();
      pattern.monthWeekday = null;
    }
  }
  return { ...pattern, startDate: editedSeriesStart(pattern, recurrence.startDate, toDate) };
};

/**
 * Which weekdays a recurrence currently fires on, ascending (0=Sunday).
 *
 * Empty for anything that isn't weekly or biweekly. A weekly recurrence with
 * no explicit daysOfWeek fires on its start date's weekday — the engine's own
 * fallback — so the picker shows that day lit rather than nothing.
 */
export const getSelectedWeekdays = (recurrence, dateStr) => {
  if (!recurrence || !WEEKLY_TYPES.has(recurrence.type)) return [];
  if (recurrence.daysOfWeek?.length) return [...recurrence.daysOfWeek].sort((a, b) => a - b);
  const anchor = recurrence.startDate || dateStr;
  return anchor ? [new Date(anchor + 'T12:00:00').getDay()] : [];
};

/**
 * Add or remove one weekday, returning a NEW recurrence.
 *
 * Turning a day on from a non-weekly recurrence (none, daily, monthly…)
 * converts it to weekly on that day. Removing the last remaining day is
 * refused: a weekly series with no days falls back to its start date's
 * weekday, so the chip would light straight back up. End conditions (endDate,
 * maxOccurrences) survive; monthly-only fields do not.
 */
export const toggleRecurrenceDay = (recurrence, dow, dateStr) => {
  const current = getSelectedWeekdays(recurrence, dateStr);
  const next = current.includes(dow)
    ? current.filter((d) => d !== dow)
    : [...current, dow].sort((a, b) => a - b);
  if (next.length === 0) return recurrence;
  const { monthDay: _md, monthWeekday: _mw, ...rest } = recurrence || {};
  // The spacing belongs to the period it counted: every 3 months does not
  // become every 3 weeks because a weekday was tapped.
  if (!WEEKLY_TYPES.has(recurrence?.type)) delete rest.interval;
  return {
    ...rest,
    type: WEEKLY_TYPES.has(recurrence?.type) ? recurrence.type : 'weekly',
    daysOfWeek: next,
  };
};

/**
 * Switch between 'weekly' and 'biweekly', keeping the chosen days. Reachable
 * from a recurrence that is neither, so the days are resolved first and fall
 * back to the task's own date.
 */
export const setRecurrenceFrequency = (recurrence, type, dateStr) => {
  const days = getSelectedWeekdays(recurrence, dateStr);
  const { monthDay: _md, monthWeekday: _mw, ...rest } = recurrence || {};
  return {
    ...rest,
    type,
    daysOfWeek: days.length ? days : [new Date(dateStr + 'T12:00:00').getDay()],
  };
};

/**
 * The `recurrenceType` an expanded occurrence carries. Its readers ask one
 * thing of it, whether the series is on every single day ('daily': nothing to
 * postpone to, no date to move), so a series every N days is not 'daily'
 * there: it is 'spacedDaily', and every other type is its own.
 */
export const occurrenceRecurrenceType = (recurrence) =>
  (recurrence?.type === 'daily' && recurrenceInterval(recurrence) > 1 ? 'spacedDaily' : recurrence?.type);

/** The periods a series can be counted in, and the type each one is stored as. */
export const RECURRENCE_UNITS = ['day', 'week', 'month', 'year'];
const UNIT_OF_TYPE = { daily: 'day', weekly: 'week', biweekly: 'week', monthly: 'month', yearly: 'year' };

/** The period a recurrence is counted in ('day', 'week', 'month', 'year'), or null. */
export const recurrenceUnit = (recurrence) => UNIT_OF_TYPE[recurrence?.type] ?? null;

/**
 * "Every `count` `unit`s", returning a NEW recurrence: every 3 months, every
 * 10 days, every 6 weeks.
 *
 * Within the same unit the pattern keeps what it had (the weekdays, the day
 * of the month). A change of unit takes the pattern from `dateStr`, as the
 * presets do: that weekday, that day of the month. End conditions and the
 * start survive either way.
 *
 * Every 2 weeks is written as `biweekly`, the type it has always had, so a
 * build that knows no interval still reads it; every 1 carries no interval.
 * `count` is held to 1..MAX_RECURRENCE_INTERVAL.
 */
export const setRecurrenceEvery = (recurrence, unit, count, dateStr) => {
  if (!RECURRENCE_UNITS.includes(unit)) return recurrence;
  const n = Math.min(MAX_RECURRENCE_INTERVAL, Math.max(1, Math.trunc(Number(count)) || 1));
  const { interval: _i, ...rest } = recurrence || {};
  let next;
  if (recurrenceUnit(recurrence) === unit) {
    next = rest;
  } else {
    const { type: _t, daysOfWeek: _d, monthDay: _md, monthWeekday: _mw, ...kept } = rest;
    const date = noon(dateStr);
    if (unit === 'day') next = { ...kept, type: 'daily' };
    else if (unit === 'week') next = { ...kept, type: 'weekly', daysOfWeek: [date.getDay()] };
    else if (unit === 'month') next = { ...kept, type: 'monthly', monthDay: date.getDate(), monthWeekday: null };
    else next = { ...kept, type: 'yearly' };
  }
  if (unit === 'week') return n === 2 ? { ...next, type: 'biweekly' } : { ...next, type: 'weekly', ...(n > 2 ? { interval: n } : {}) };
  return n > 1 ? { ...next, interval: n } : next;
};

/**
 * The seven weekday numbers starting at the user's first day of the week, so
 * the chip row reads Mon..Sun for a Monday-start user.
 */
export const weekdayOrder = (weekStartDay = 0) =>
  Array.from({ length: 7 }, (_, i) => (i + weekStartDay) % 7);
