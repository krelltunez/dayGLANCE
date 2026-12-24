// A repeating project (Trevor B's request; PR after #2564). Pure.
//
// A project can carry a cadence, `project.recurrence`, with the shape of a
// task's: { type, daysOfWeek?, monthDay?, monthWeekday?, startDate }. The
// project does not repeat by itself. Its tasks do: a task ADDED to a
// repeating project is an ordinary recurring series with the project's
// cadence, all day (no time on the timeline), so every occurrence is ticked
// on its own day through the machinery series already have (completedDates,
// exceptions, skips) and the Today bar (#2564) reads the project's progress
// for the day. Nothing new is stored on a task, and the project's own field
// travels with the project row, which both sync tiers carry whole on its
// `updatedAt`.
//
// The rules:
//
// - Copy at creation, as for a project's other defaults
//   (utils/projectTaskDefaults.js): a series takes the cadence when it is
//   made. Turning repeat ON leaves the project's one-off tasks as they are
//   (open one and set Repeat to put it in the cycle). Turning it OFF leaves
//   its series as they are, and new tasks are one-offs again.
// - Changing the cadence moves the series that FOLLOW it: those of the
//   project, not archived, whose pattern is the project's old one. A series
//   the user gave a cadence of its own keeps it. The change is written as the
//   task editor writes a pattern edit to a whole series
//   (applyRecurringInstanceEdit, editedSeriesStart): the start never moves
//   earlier, and the series keeps its own end.
// - The cadence's `startDate` is the project's anchor: an every-2-weeks
//   project alternates from it and a yearly one falls on its date. A series
//   made later starts at the project's first occurrence on or after the day
//   it is made, so it has no occurrences from before it existed and keeps
//   the project's phase.

import { getOccurrencesInRange, editedSeriesStart, recurrenceInterval, shiftDateStr } from './recurrenceEngine.js';

const TYPES = new Set(['daily', 'weekly', 'biweekly', 'monthly', 'yearly']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// How far ahead to look for a cadence's next occurrence: past a year and a day,
// so a yearly one on 29 February still has a date to land on.
const LOOKAHEAD_DAYS = 4 * 366 + 1;

/**
 * The stored cadence, or undefined for anything that is not one, so a project
 * that does not repeat carries no field at all.
 */
export function normalizeProjectRecurrence(raw) {
  if (!raw || typeof raw !== 'object' || !TYPES.has(raw.type)) return undefined;
  const out = { type: raw.type };
  if (raw.type === 'weekly' || raw.type === 'biweekly') {
    const days = Array.isArray(raw.daysOfWeek)
      ? [...new Set(raw.daysOfWeek.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
      : [];
    if (days.length) out.daysOfWeek = days;
  }
  if (raw.type === 'monthly') {
    if (Number.isInteger(raw.monthDay) && raw.monthDay >= 1 && raw.monthDay <= 31) out.monthDay = raw.monthDay;
    else if (raw.monthWeekday && Number.isInteger(raw.monthWeekday.week) && Number.isInteger(raw.monthWeekday.day)) {
      out.monthWeekday = { week: raw.monthWeekday.week, day: raw.monthWeekday.day };
    }
  }
  if (typeof raw.startDate === 'string' && DATE.test(raw.startDate)) out.startDate = raw.startDate;
  return out;
}

/** The project's cadence, or null when it does not repeat. */
export const projectRecurrenceOf = (project) => normalizeProjectRecurrence(project?.recurrence) || null;

/**
 * What the pattern produces, without its anchor or its end: two cadences that
 * produce the same days compare equal here. The anchor is compared only where
 * the pattern takes part of itself from it (biweekly's alternate week, yearly's
 * date).
 */
function patternKey(rec) {
  if (!rec?.type) return null;
  const n = normalizeProjectRecurrence(rec);
  if (!n) return null;
  const key = { type: n.type };
  if (n.daysOfWeek) key.daysOfWeek = n.daysOfWeek;
  if (n.monthDay) key.monthDay = n.monthDay;
  if (n.monthWeekday) key.monthWeekday = n.monthWeekday;
  // A project's cadence carries no spacing (normalizeProjectRecurrence), so a
  // series every 3 months is never on a monthly cadence: it is the user's
  // own, and a cadence change leaves it alone.
  if (recurrenceInterval(rec) > 1 && rec.type !== 'biweekly') key.interval = recurrenceInterval(rec);
  return JSON.stringify(key);
}

/** Whether series `rec` is on the cadence `projectRec` (same days, same phase). */
export function followsCadence(rec, projectRec) {
  const key = patternKey(projectRec);
  if (!key || patternKey(rec) !== key) return false;
  if (projectRec.type !== 'biweekly' && projectRec.type !== 'yearly') return true;
  // Same phase: the series' start is one of the project's own occurrences.
  const start = rec.startDate;
  const anchor = projectRec.startDate;
  if (!start || !anchor) return true;
  if (start < anchor) {
    return getOccurrencesInRange({ recurrence: { ...projectRec, startDate: start } }, anchor, anchor, 1).length === 1;
  }
  return getOccurrencesInRange({ recurrence: { ...projectRec, startDate: anchor } }, start, start, 1).length === 1;
}

/**
 * The first day on or after `fromStr` the cadence produces, anchored on its
 * own start (else on `fromStr`), and never before that start; the day it
 * would have started when it produces none.
 */
export function firstCadenceDate(projectRec, fromStr) {
  const anchor = projectRec.startDate || fromStr;
  // A cadence whose first day is still ahead starts there.
  const from = anchor > fromStr ? anchor : fromStr;
  const pattern = { ...projectRec, startDate: anchor };
  const [first] = getOccurrencesInRange({ recurrence: pattern }, from, shiftDateStr(from, LOOKAHEAD_DAYS), 1);
  return first || from;
}

/** The cadence a new series takes: the project's pattern, starting on its first day from `todayStr`. */
export function seriesRecurrenceFor(project, todayStr) {
  const rec = projectRecurrenceOf(project);
  if (!rec) return null;
  const { startDate: _anchor, ...pattern } = rec;
  return { ...pattern, startDate: firstCadenceDate(rec, todayStr) };
}

/**
 * A new task in a repeating project, as the series it is: `fields` are what
 * the project gives a task (projectTaskFields: title, colour, duration, notes,
 * subtasks, energy, users) plus anything the caller adds; the series is all
 * day. Null when the project does not repeat.
 */
export function repeatingProjectSeries(project, fields, { todayStr, newId = () => crypto.randomUUID(), now = new Date().toISOString() }) {
  const recurrence = seriesRecurrenceFor(project, todayStr);
  if (!recurrence) return null;
  const { completed: _c, priority: _p, projectOrder: _o, deadline: _d, date: _date, ...rest } = fields;
  return {
    notes: '',
    subtasks: [],
    ...rest,
    id: rest.id || newId(),
    startTime: '00:00',
    isAllDay: true,
    recurrence,
    completedDates: [],
    exceptions: {},
    projectId: project.id,
    lastModified: now,
  };
}

/**
 * The project's series after its cadence changes from `prevRec` to `nextRec`
 * (both as stored on the project, or null): each of `projectId`'s series that
 * followed `prevRec` takes `nextRec`'s pattern. Returns `recurringTasks`
 * itself when nothing moves. Turning the cadence off (`nextRec` null) or on
 * (`prevRec` null) moves nothing.
 */
export function retimedProjectSeries(recurringTasks, projectId, prevRec, nextRec, { todayStr, now = new Date().toISOString() }) {
  const before = normalizeProjectRecurrence(prevRec);
  const after = normalizeProjectRecurrence(nextRec);
  if (!before || !after || !Array.isArray(recurringTasks)) return recurringTasks;
  if (patternKey(before) === patternKey(after) && before.startDate === after.startDate) return recurringTasks;
  const { startDate: _anchor, ...pattern } = after;
  const from = firstCadenceDate(after, todayStr);
  let changed = false;
  const out = recurringTasks.map((series) => {
    if (series?.projectId !== projectId || series.archived || !followsCadence(series.recurrence, before)) return series;
    changed = true;
    const ends = {};
    if (series.recurrence?.endDate) ends.endDate = series.recurrence.endDate;
    if (series.recurrence?.maxOccurrences) ends.maxOccurrences = series.recurrence.maxOccurrences;
    return {
      ...series,
      recurrence: { ...pattern, ...ends, startDate: editedSeriesStart(pattern, series.recurrence?.startDate, from) },
      lastModified: now,
    };
  });
  return changed ? out : recurringTasks;
}
