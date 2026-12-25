// Month-grid data for the widget snapshot: a rolling six-week window of day
// summaries, just enough to draw bars in a calendar grid. Rides the snapshot
// as `monthWindow`, ALONGSIDE `days` (widgetDayProjection.js) — the existing
// widgets keep reading what they read; nothing here replaces anything.
//
// ── The window ─────────────────────────────────────────────────────────────
// The week containing today (by the user's weekStartDay) plus five more: 42
// days, the six rows of a month grid. Past days of the current week are in it,
// so they draw with what the app itself shows for them.
//
// ── Why the payload carries 49 days, not 42 ───────────────────────────────
// The window is BAKED AT WRITE TIME. Neither platform runs JS at midnight:
// Android's MidnightRolloverReceiver and iOS's midnight timeline entry only
// re-render from the stored snapshot (WidgetFreshness.kt / .swift). With the
// app open, the memo in App.jsx is keyed on the day and midnightRefresh.js
// reloads at 00:00:30, so a foregrounded app republishes a rolled window on
// its own; a backgrounded one does not. Within the same week that costs
// nothing — the grid is unchanged and only the "today" cell moves, which the
// widget knows from its own clock. Crossing a week boundary moves the whole
// grid down a row, and the new bottom row is seven days past a 42-day window.
// So the payload carries a ROLLOVER TAIL of one week, which covers the grid of
// every day through the end of the week AFTER the push's: 13 days past a push
// on the first day of the week, 7 past one on the last. The iOS month widget
// renders for exactly that long — coverage, not the day-keyed `days` horizon,
// decides when it goes stale (MonthGridModel.swift). resolveMonthWindow() is
// the reference for how a widget picks its 42.
//
// ── A bar ──────────────────────────────────────────────────────────────────
// {s, d, c}: start minutes from local midnight, duration in minutes, resolved
// hex. Timed tasks and timed recurring instances, completed ones included (a
// bar is the day's shape, as on the dial), in start order. A block that runs
// past midnight is clipped at 1440 and its remainder drawn at 0 on the next
// day, so a late show still occupies the small hours it really occupies.
// TODAY's placed routines are bars too, marked `k: 'r'`: routines are a
// today-only construct (useRoutines rolls them at midnight; see agenda-core's
// routineBlocks.js), so no other day can have one. The widgets draw a routine
// as the app's month cell does, a thin rule at its start that takes no lane
// and is never counted. Zero-length and example tasks are not bars.
//
// ── Lanes ─────────────────────────────────────────────────────────────────
// The other bars are packed side by side the way the app's month cell packs
// them (intervalLanes.js assignLanes, at most MONTH_CELL_MAX_LANES across):
// `l` the lane, `n` the lanes its overlap needs, both left out for a bar
// alone in its time (lane 0 of 1). A bar that needs a fourth lane is not
// sent; the day's `barsHidden` counts it, and the widgets draw that as `+N`.
// So the widgets place what they are given and decide nothing, and a day
// packs the same in the app and on the home screen.
//
// ── A past day's recorded work ───────────────────────────────────────────
// With JOBO on, a day before today draws what was DONE where any was
// recorded, as the app's MONTH does (src/jobo/pastDay.js pastDayDisplay,
// handed in by the caller as `displayForDate`): a completed task whose Do
// was recorded gives way to it, and each timed Do slice is a bar marked
// `k: 'd'`, in its task's colour or a neutral gray for unlinked work, that
// the widgets draw striped as the app does. Only the bars read it; the
// agenda's words stay the day as it holds. Today and later draw the plan.
//
// ── A repeating project's series ─────────────────────────────────────────
// A repeating project set to one chip a day, or not on the calendar, has its
// all-day series summed up per project everywhere else: the app's MONTH
// draws one mark, SCHED and the day widget one row with what is done. So
// here too: those occurrences (the caller's `seriesOff`) are left out of the
// all-day colours and the agenda, and each project is one agenda row,
// `k: 'p'` with `n` done of `m`, first in the list as SCHED puts its pill
// under the date (the caller's `seriesForDay`: GLANCE's and the dial's
// summaries, every series the agenda leaves out). A project summed up in a
// chip adds its colour to `allDay` while any of it is open, as MONTH marks
// it; a project not on the calendar adds none. A renderer that does not know
// `k: 'p'` leaves the row out or draws its title alone.
//
// ── A skipped calendar event ──────────────────────────────────────────────
// Marked `o: 1` (off) on its bar and its agenda row (#2554): the widgets draw
// the bar at half strength, as MONTH does, and the row struck through and
// labelled. Left out for every other, and a renderer that does not know it
// draws the event as before.
//
// ── A missed task ─────────────────────────────────────────────────────────
// Its record (#2261) is on the day it was planned for, never among its tasks,
// so the caller hands it over beside them (`missedForDate`). The same `o: 1`,
// drawn the same; its agenda row adds `u: 1` (undone), which only changes the
// label to "Missed". An all-day one is a row and no `allDay` colour: that mark
// says something is still open, which a miss, as a done item, is not.
//
// ── What is not a bar ──────────────────────────────────────────────────────
// All-day items and deadlines have no time, so they cannot be placed on a
// time axis; they get two per-day arrays of hex colors, `allDay` and
// `deadlines`, one entry per item — enough to draw a strip or dots and to
// count. A flag on a bar would have needed a fake s/d, and a count alone
// would lose the color.
//
// No titles, notes, ids, tags or projects: this is for drawing bars, not an
// agenda. Anything that needs words reads `days`.

import { dateToString, stripWikilinksAndTags } from './taskUtils.js';
import { taskColorToHex } from './colorUtils.js';
import { assignLanes } from './intervalLanes.js';
import { MONTH_CELL_MAX_LANES } from '../constants/monthView.js';

/** Six grid rows of seven days. */
export const WIDGET_MONTH_WINDOW_DAYS = 42;
/** One extra week so a week-boundary rollover without the app still fits. */
export const WIDGET_MONTH_ROLLOVER_TAIL_DAYS = 7;
/** Days actually carried in `monthWindow.days`. */
export const WIDGET_MONTH_PAYLOAD_DAYS = WIDGET_MONTH_WINDOW_DAYS + WIDGET_MONTH_ROLLOVER_TAIL_DAYS;
/** Agenda rows a day carries (the extra-large widget's list); the rest are counted. */
export const WIDGET_AGENDA_MAX_ROWS = 12;
/** Agenda titles are cut to this many characters, ellipsis included. */
export const WIDGET_AGENDA_MAX_TITLE = 48;
/** The dial's routine colour (DayDial.jsx ROUTINE_COLOR, teal-300). */
export const WIDGET_ROUTINE_HEX = '#5eead4';

const DAY_MINUTES = 1440;

const timeToMinutes = (time) => {
  if (!time) return 0;
  const [h, m] = String(time).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

const noonOf = (date, plusDays = 0) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + plusDays, 12, 0, 0, 0);

/** First day of the week containing `today`, as a local Date at noon. */
export function monthWindowStart(today, weekStartDay = 0) {
  const back = (today.getDay() - weekStartDay + 7) % 7;
  return noonOf(today, -back);
}

/**
 * Every date the payload carries: window start … start + 48, as local Dates
 * at noon (DST-safe). Exported for the recurring-expansion anchor.
 */
export function monthWindowDates(today, weekStartDay = 0, days = WIDGET_MONTH_PAYLOAD_DAYS) {
  const start = monthWindowStart(today, weekStartDay);
  const out = [];
  for (let i = 0; i < days; i++) out.push(noonOf(start, i));
  return out;
}

/**
 * Every day buildWidgetMonthWindow reads, as 'YYYY-MM-DD': the day before
 * the window (its late blocks carry into the first cell) and the payload's
 * days. The widget's device-calendar fetch (useWidgetNativeEvents) fetches
 * exactly these, so the two cannot drift. The day-keyed projection (today …
 * today+3, and the day before each) is inside it too.
 */
export function monthWindowFetchDates(today, weekStartDay = 0) {
  const dates = monthWindowDates(today, weekStartDay);
  return [dateToString(noonOf(dates[0], -1)), ...dates.map(dateToString)];
}

/** The app month cell's colour for unlinked recorded work (gray-500, DO_NEUTRAL_FILL). */
export const WIDGET_DO_NEUTRAL_HEX = '#6b7280';

/** Raw [startMin, endMin, hex, kind, off] spans for one day's items, unclipped; kind 'r' routine, 'd' recorded Do; off a skipped event. */
function spansFor(dayTasks, routines, isEventSkipped) {
  const spans = [];
  for (const t of dayTasks || []) {
    if (!t || t.isExample || t.isAllDay || !t.startTime) continue;
    const dur = Number(t.duration) || 0;
    if (dur <= 0) continue;
    const s = timeToMinutes(t.startTime);
    if (t.joboDo) {
      spans.push([s, s + dur, t.color ? taskColorToHex(t.color) : WIDGET_DO_NEUTRAL_HEX, 'd']);
      continue;
    }
    spans.push([s, s + dur, taskColorToHex(t.color, t.nativeCalendarColor), undefined, isEventSkipped(t)]);
  }
  for (const r of routines || []) {
    if (!r || r.isAllDay || !r.startTime) continue;
    const dur = Number(r.duration) || 0;
    if (dur <= 0) continue;
    const s = timeToMinutes(r.startTime);
    spans.push([s, s + dur, WIDGET_ROUTINE_HEX, 'r']);
  }
  return spans;
}

const isTimed = (row) => !row.isAllDay && !!row.startTime;

const agendaTitle = (title) => {
  const clean = stripWikilinksAndTags(title || '').trim();
  return clean.length > WIDGET_AGENDA_MAX_TITLE ? `${clean.slice(0, WIDGET_AGENDA_MAX_TITLE - 1).trimEnd()}…` : clean;
};

/**
 * The day's agenda for the extra-large widget: what the bars are, with words.
 * One row per item — { t: title, c: hex } plus, by kind:
 *   timed task / event   s, d (start and duration in minutes)
 *   routine              s, d, k: 'r'  (today only, as the caller supplies)
 *   all-day item         k: 'a'
 *   deadline             k: 'l'
 * and x: 1 when completed, o: 1 for a skipped event or a missed task (the
 * latter with u: 1 too) — completed items stay in the list, drawn the way
 * SCHED draws them, not dropped. Order: all-day, deadlines, then the timed
 * rows by start. At most WIDGET_AGENDA_MAX_ROWS; `more` counts the rest.
 */
function buildAgenda(dayTasks, deadlineTasks, routines, series, isEventSkipped, missed) {
  const rows = [];
  for (const p of series || []) {
    if (!p || !(p.total > 0)) continue;
    rows.push({ t: agendaTitle(p.title), c: p.colorHex, k: 'p', n: p.done, m: p.total, ...(p.done >= p.total ? { x: 1 } : {}) });
  }
  const live = (dayTasks || []).filter(t => t && !t.isExample);
  for (const t of live.filter(t => t.isAllDay)) {
    rows.push({ t: agendaTitle(t.title), c: taskColorToHex(t.color, t.nativeCalendarColor), k: 'a', ...(t.completed ? { x: 1 } : {}) });
  }
  const off = { o: 1, u: 1 };
  for (const t of missed.filter(t => !isTimed(t))) {
    rows.push({ t: agendaTitle(t.title), c: taskColorToHex(t.color), k: 'a', ...off });
  }
  for (const t of (deadlineTasks || []).filter(t => t && !t.isExample && !t.completed)) {
    rows.push({ t: agendaTitle(t.title), c: taskColorToHex(t.color, t.nativeCalendarColor), k: 'l' });
  }
  const timed = [];
  for (const t of live.filter(t => !t.isAllDay && t.startTime)) {
    timed.push({ t: agendaTitle(t.title), s: timeToMinutes(t.startTime), d: Number(t.duration) || 0,
      c: taskColorToHex(t.color, t.nativeCalendarColor), ...(t.completed ? { x: 1 } : {}), ...(isEventSkipped(t) ? { o: 1 } : {}) });
  }
  for (const t of missed.filter(isTimed)) {
    timed.push({ t: agendaTitle(t.title), s: timeToMinutes(t.startTime), d: Number(t.duration) || 0, c: taskColorToHex(t.color), ...off });
  }
  for (const r of (routines || []).filter(r => r && !r.isAllDay && r.startTime)) {
    timed.push({ t: agendaTitle(r.name), s: timeToMinutes(r.startTime), d: Number(r.duration) || 0,
      c: WIDGET_ROUTINE_HEX, k: 'r', ...(r.completed ? { x: 1 } : {}) });
  }
  timed.sort((a, b) => a.s - b.s || b.d - a.d);
  rows.push(...timed);
  return { agenda: rows.slice(0, WIDGET_AGENDA_MAX_ROWS), more: Math.max(0, rows.length - WIDGET_AGENDA_MAX_ROWS) };
}

/**
 * One day's summary. Pure.
 *
 * @param opts.dateStr       'YYYY-MM-DD'.
 * @param opts.dayTasks      getTasksForDate(date) for the day.
 * @param opts.prevDayTasks  The day before, for the overnight carry.
 * @param opts.deadlineTasks Inbox tasks due that day (caller-filtered).
 * @param opts.routines      Placed routines for the day — non-empty for
 *                           today only (the caller applies the date guard).
 * @param opts.prevRoutines  Routines of the day before (yesterday's are gone
 *                           by construction, so normally empty).
 * @param opts.seriesOff     (task) => true for an occurrence of a repeating
 *                           project's series summed up or not on the calendar.
 * @param opts.series        The day's repeating-project rows, one per project:
 *                           {title, colorHex, done, total, mode}.
 * @param opts.shownTasks    What the day's bars draw, when it differs from
 *                           dayTasks: a past day's display (recorded Do).
 * @param opts.prevShownTasks The same for the day before, for the carry.
 * @param opts.isEventSkipped (task) => true for a calendar event marked as
 *                           skipped (hooks/useSkippedEvents.js).
 * @param opts.missed        The day's missed tasks (#2261), and
 * @param opts.prevMissed    the day before's, for the carry.
 * @returns {{date, bars: Array<{s, d, c, l?, n?, k?, o?}>, barsHidden?: number,
 *            allDay: string[], deadlines: string[],
 *            agenda: Array<{t, c, s?, d?, k?, x?, o?, u?}>, agendaMore: number}}
 */
export function buildMonthDay({
  dateStr, dayTasks = [], prevDayTasks = [], deadlineTasks = [], routines = [], prevRoutines = [],
  shownTasks = dayTasks, prevShownTasks = prevDayTasks,
  seriesOff = () => false, series = [], isEventSkipped = () => false, missed = [], prevMissed = [],
}) {
  const isOff = (t) => !!t.missed || isEventSkipped(t);
  const raw = [];
  // Carry-in first: the part of yesterday's late blocks that falls today.
  for (const [s, e, c, kind, off] of spansFor([...prevShownTasks, ...prevMissed], prevRoutines, isOff)) {
    if (e > DAY_MINUTES) raw.push({ s: 0, d: Math.min(e - DAY_MINUTES, DAY_MINUTES), c, kind, off });
  }
  for (const [s, e, c, kind, off] of spansFor([...shownTasks, ...missed], routines, isOff)) {
    if (s >= DAY_MINUTES) continue;
    raw.push({ s, d: Math.min(e, DAY_MINUTES) - s, c, kind, off });
  }
  // Start order; on a tie the longer first, as the app's cell packs them.
  raw.sort((a, b) => a.s - b.s || b.d - a.d);

  const bars = [];
  let barsHidden = 0;
  const packed = assignLanes(raw.filter((b) => b.kind !== 'r').map((b) => ({ ...b, startMin: b.s, endMin: b.s + b.d })));
  for (const { s, d, c, kind, off, lane, laneCount } of packed) {
    if (lane >= MONTH_CELL_MAX_LANES) { barsHidden += 1; continue; }
    const n = Math.min(laneCount, MONTH_CELL_MAX_LANES);
    bars.push({ s, d, c, ...(lane ? { l: lane } : {}), ...(n > 1 ? { n } : {}), ...(kind === 'd' ? { k: 'd' } : {}), ...(off ? { o: 1 } : {}) });
  }
  for (const { s, d, c } of raw.filter((b) => b.kind === 'r')) bars.push({ s, d, c, k: 'r' });
  bars.sort((a, b) => a.s - b.s || b.d - a.d || (a.l || 0) - (b.l || 0));

  const listed = (dayTasks || []).filter(t => t && !seriesOff(t));
  const allDay = listed
    .filter(t => !t.isExample && t.isAllDay && !t.completed)
    .map(t => taskColorToHex(t.color, t.nativeCalendarColor));
  for (const p of series || []) {
    if (p?.mode === 'summary' && p.done < p.total) allDay.push(p.colorHex);
  }
  const deadlines = (deadlineTasks || [])
    .filter(t => t && !t.isExample && !t.completed)
    .map(t => taskColorToHex(t.color, t.nativeCalendarColor));

  const { agenda, more } = buildAgenda(listed, deadlineTasks, routines, series, isEventSkipped, missed);
  return { date: dateStr, bars, ...(barsHidden ? { barsHidden } : {}), allDay, deadlines, agenda, agendaMore: more };
}

/**
 * The snapshot's `monthWindow` field. Pure: every per-day lookup arrives as a
 * callback resolved by the caller (the App.jsx helpers are closures).
 *
 * @param opts.today          Local Date inside today.
 * @param opts.weekStartDay   0 = Sunday, 1 = Monday (the app setting).
 * @param opts.tasksForDate   (Date) => the day's tasks + recurring instances,
 *                            visibility-filtered, no tag filter.
 * @param opts.deadlinesForDate (dateStr) => inbox tasks due that day.
 * @param opts.routinesForDate  (dateStr) => placed routines for the day;
 *                            the caller returns [] for any day but today.
 * @param opts.seriesOff     (task) => an occurrence summed up or not on the
 *                            calendar (a repeating project's series).
 * @param opts.seriesForDay   (dayTasks) => the day's repeating-project rows,
 *                            {title, colorHex, done, total, mode}.
 * @param opts.displayForDate (dateStr, dayTasks) => what the day's bars
 *                            draw: a past day's display with JOBO on
 *                            (pastDayDisplay), else dayTasks unchanged.
 * @param opts.isEventSkipped (task) => true for a calendar event marked as skipped.
 * @param opts.missedForDate  (Date) => the day's missed tasks (#2261).
 * @returns {{from: string, weekStart: number, days: Array}}
 */
export function buildWidgetMonthWindow({
  today, weekStartDay = 0,
  tasksForDate = () => [], deadlinesForDate = () => [], routinesForDate = () => [],
  displayForDate = (dateStr, dayTasks) => dayTasks,
  seriesOff = () => false, seriesForDay = () => [], isEventSkipped = () => false,
  missedForDate = () => [],
}) {
  const dates = monthWindowDates(today, weekStartDay);
  const first = dates[0];
  const prevOfFirst = noonOf(first, -1);
  let prevTasks = tasksForDate(prevOfFirst);
  let prevShown = displayForDate(dateToString(prevOfFirst), prevTasks);
  let prevRoutines = routinesForDate(dateToString(prevOfFirst));
  let prevMissed = missedForDate(prevOfFirst);
  const days = dates.map((date) => {
    const dateStr = dateToString(date);
    const dayTasks = tasksForDate(date);
    const shownTasks = displayForDate(dateStr, dayTasks);
    const routines = routinesForDate(dateStr);
    const missed = missedForDate(date);
    const day = buildMonthDay({
      dateStr, dayTasks, prevDayTasks: prevTasks, shownTasks, prevShownTasks: prevShown,
      deadlineTasks: deadlinesForDate(dateStr), routines, prevRoutines,
      seriesOff, series: seriesForDay(dayTasks), isEventSkipped, missed, prevMissed,
    });
    prevTasks = dayTasks;
    prevShown = shownTasks;
    prevRoutines = routines;
    prevMissed = missed;
    return day;
  });
  return { from: dateToString(first), weekStart: weekStartDay, days };
}

/**
 * The 42 days a widget should draw on local day `todayStr`, or null when the
 * stored window does not cover that day's grid (the push is too old — the
 * widget shows its stale state, as for `days`). The reference for the native
 * side's resolution: grid start is the week containing the WIDGET's today,
 * by the pushed weekStart; the days are looked up by date, never by index
 * from "now".
 *
 * @param monthWindow  The snapshot's `monthWindow`.
 * @param todayStr     'YYYY-MM-DD', the device's local day.
 */
export function resolveMonthWindow(monthWindow, todayStr) {
  if (!monthWindow || !Array.isArray(monthWindow.days) || !todayStr) return null;
  const today = new Date(todayStr + 'T12:00:00');
  const startStr = dateToString(monthWindowStart(today, monthWindow.weekStart || 0));
  const i = monthWindow.days.findIndex(d => d.date === startStr);
  if (i < 0 || i + WIDGET_MONTH_WINDOW_DAYS > monthWindow.days.length) return null;
  return monthWindow.days.slice(i, i + WIDGET_MONTH_WINDOW_DAYS);
}
