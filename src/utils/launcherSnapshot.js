// The GLANCElauncher's snapshot of this app's data, served read-only by the
// Android LauncherProvider (dayglance-android/.../launcher/LauncherProvider.kt)
// and described in docs/launcher-integration.md. Built beside the widget
// snapshot (utils/widgetSnapshot.js) on the same trigger, but shaped for the
// launcher's models rather than for widgets: every row keeps its id and the
// fields the launcher's planning and dial need, and nothing is pre-rendered.
//
// Pure apart from the helpers it is handed: nothing here reads storage, the
// clock or the DOM. `now` is the instant the snapshot describes; the sun
// times come from the coordinates the dial already stores.

import { taskColorToHex } from './colorUtils.js';
import { deriveBlockEnergy } from './energyAxis.js';
import { getSunTimes } from './solar.js';
import { dateToString } from './taskUtils.js';
import { computeAvailableSlots } from './dayOccupancy.js';
import { shiftDateStr } from '@glance-apps/agenda-core';
import { isSkippedKey, normalizeSkippedEvents, skippedEventKey } from '@glance-apps/dayglance-vault';
import { sortProjectsByOrder } from './projectOrder.js';
import { isSeriesOffCalendar, liveSeriesModes, seriesSummaries, SERIES_OFF_AGENDA } from './calendarFilter.js';
import { dialSeriesChips } from './dayDial.js';

export const LAUNCHER_SNAPSHOT_VERSION = 1;

/** Frame instances are listed per day over this window around today. */
export const FRAME_WINDOW = { daysBefore: 7, daysAfter: 34 };

/**
 * Device-calendar events are listed over this window. The launcher's month
 * grid draws today's whole month, so the window reaches every cell of it
 * whatever the day: 37 days back is the grid's first cell when today is the
 * 31st (30 days to the 1st, up to 6 more to the start of its week), and 42
 * days ahead is past its last cell when today is the 1st. A shorter window
 * left the grid looking like a quiet month: every phone-calendar event
 * outside it simply was not there. The Android provider reads the window in
 * one range query (LauncherDeviceEvents.kt), so its length costs rows, not
 * reads. The window also covers an event last night that runs past
 * midnight: it is yesterday's row, and the launcher draws its piece on today
 * (#2278, docs/launcher-integration.md).
 */
export const DEVICE_EVENT_WINDOW = { daysBefore: 37, daysAfter: 42 };

/**
 * What the Android shell needs to read the device calendar itself
 * (dayglance-android/.../launcher/LauncherDeviceEvents.kt): the calendars
 * shown, the user's edits to device events, and the window. The provider
 * re-reads the calendar on every query with these, so an event added in
 * another app reaches the launcher while this app is closed, which no
 * snapshot can do. Its rows must equal the ones built here from the same
 * events; dayglance-ios/TestFixtures/launcherDeviceEvents.vectors.json holds
 * both sides to that.
 *
 * Overrides keep only the fields nativeResultsToTasks applies, with the colour
 * resolved to hex (a device event's own colour still wins, as in taskRow).
 *
 * `skipped` is the user's skipped occurrences (skippedOccurrenceKeys), so an
 * event the provider reads itself is marked as this app marks it.
 */
export function launcherDeviceCalendar({ filter = [], overrides = {} } = {}, skipped = []) {
  const out = {};
  for (const [id, o] of Object.entries(overrides || {})) {
    if (!o || typeof o !== 'object') continue;
    const entry = {};
    for (const key of ['date', 'startTime', 'duration', 'title', 'notes']) {
      if (o[key] !== undefined) entry[key] = o[key];
    }
    if (o.color !== undefined) entry.colorHex = taskColorToHex(o.color);
    out[String(id)] = entry;
  }
  return {
    filter: Array.isArray(filter) ? filter.map(String) : [],
    overrides: out,
    skipped,
    daysBefore: DEVICE_EVENT_WINDOW.daysBefore,
    daysAfter: DEVICE_EVENT_WINDOW.daysAfter,
  };
}

/**
 * The occurrences this user marked as skipped (#2554), as keys with no member
 * scope (`date|HH:MM|title`), sorted so a merge's order is not a change.
 * Under multi-user only the marks ending with `scopeId` are this user's
 * (skippedEventKey); the suffix is dropped here, so the provider matches a row
 * by its date, start and title and needs to know nothing about members.
 */
export function skippedOccurrenceKeys(skippedEvents, scopeId = null) {
  const map = normalizeSkippedEvents(skippedEvents);
  const suffix = scopeId ? `|@${scopeId}` : '';
  return Object.keys(map)
    .filter(key => isSkippedKey(map, key) && key.endsWith(suffix))
    .map(key => (suffix ? key.slice(0, -suffix.length) : key))
    .sort();
}

const timeToMinutes = (time) => {
  if (!time || typeof time !== 'string') return null;
  const [h, m] = time.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

const RECURRING_ID = /^recurring-(.+)-\d{4}-\d{2}-\d{2}$/;

// A device event's row is also built by the Android provider's own read
// (launcherDeviceCalendar below); a change to the fields regenerates the shared fixture.
function taskRow(t, source, skippedKeys) {
  const isEvent = !!t.imported && !t.isTaskCalendar;
  const recurring = typeof t.id === 'string' ? RECURRING_ID.exec(t.id) : null;
  return {
    id: String(t.id),
    title: t.title || '',
    date: source === 'inbox' ? null : (t.date || null),
    startTime: !t.isAllDay && t.startTime ? t.startTime : null,
    duration: Number.isFinite(t.duration) ? t.duration : 0,
    isAllDay: !!t.isAllDay,
    completed: !!t.completed,
    completedAt: t.completedAt || null,
    colorHex: taskColorToHex(t.color, t.nativeCalendarColor),
    priority: t.priority ?? 0,
    notes: t.notes || '',
    projectId: t.projectId || null,
    // An Inbox task's; a scheduled task's is hidden while it is scheduled (#2553).
    deadline: source === 'inbox' ? (t.deadline || null) : null,
    source: isEvent ? 'calendar' : 'dayglance',
    energy: deriveBlockEnergy(t),
    clientId: t.clientId || null,
    recurringId: recurring ? recurring[1] : null,
    // A device-calendar event (CalendarContract), read live and never stored:
    // a headless refresh cannot read it, so the shell carries these rows over.
    native: !!t._native,
    // A calendar event the user marked as skipped (#2554), as isEventSkipped
    // (hooks/useSkippedEvents.js) has it: timed events only.
    skipped: isEvent && skippedKeys.has(skippedEventKey(t)),
  };
}

/**
 * A repeating project's day, as one row: the project's all-day occurrences
 * that day which the app does not draw task by task (its "On the calendar"
 * setting is one chip a day, `summary`, or not on the calendar, `hidden`;
 * utils/calendarFilter.js). Built with the rule the app's Day Dial, GLANCE's
 * Repeating projects and the widgets use (seriesSummaries over
 * SERIES_OFF_AGENDA, then dialSeriesChips for the title and colour), from the
 * held day, never the calendar filter: the launcher's rows are not filtered
 * either.
 *
 * Grouped over exactly the task rows this snapshot sends, so every such
 * occurrence among them is in one group, and every id a group names is a row.
 * The rows stay in `tasks` (the launcher ticks an occurrence by its id); the
 * group is how the launcher draws them, in place of the rows one by one.
 * Ordered by date, then the project's title.
 */
function seriesGroupRows(kept, { projects, goals, enabled }) {
  const modes = liveSeriesModes(projects, { enabled });
  if (!modes.size) return [];
  const byDate = new Map();
  for (const t of kept) {
    if (!t.date) continue;
    if (!byDate.has(t.date)) byDate.set(t.date, []);
    byDate.get(t.date).push(t);
  }
  const out = [];
  for (const date of [...byDate.keys()].sort()) {
    const summaries = seriesSummaries(byDate.get(date), modes, projects, { include: SERIES_OFF_AGENDA });
    dialSeriesChips(summaries, goals).forEach((chip, i) => {
      out.push({
        id: `${chip.projectId}:${date}`,
        projectId: chip.projectId,
        date,
        title: chip.title,
        colorHex: chip.colorHex,
        mode: summaries[i].mode,
        done: chip.done,
        total: chip.total,
        taskIds: chip.tasks.map(t => String(t.id)),
      });
    });
  }
  return out;
}

/**
 * The tasks missed on each date (#2261, docs/missed-tasks-log.md), as rows for
 * the launcher to draw in their place. A collection of its own, never rows in
 * `tasks`: an older launcher would list one as a task to do and call it
 * overdue. An occurrence of a repeating project the calendar does not draw
 * task by task is left out, as the app's views leave it out. No reason: a
 * home screen is read by others.
 */
function missedTaskRows(dates, missedRowsOf, { projects, enabled }) {
  const modes = liveSeriesModes(projects, { enabled });
  return dates.flatMap(date => missedRowsOf(date))
    .filter(row => !isSeriesOffCalendar(row, modes))
    .map(row => ({
      id: String(row.id),
      title: row.title || '',
      date: row.date,
      startTime: !row.isAllDay && row.startTime ? row.startTime : null,
      duration: Number.isFinite(row.duration) ? row.duration : 0,
      isAllDay: !!row.isAllDay,
      colorHex: taskColorToHex(row.color),
      projectId: row.projectId || null,
    }));
}

const keep = (t, isVisibleForUser) => t && !t.archived && !t.isExample && isVisibleForUser(t);

/**
 * @param {object} input
 * @param {Date} input.now                 the instant described; its date is "today"
 * @param {string} input.todayStr          today's YYYY-MM-DD, as the app derives it
 * @param {Array} input.tasks              scheduled tasks
 * @param {Array} input.unscheduledTasks   the Inbox
 * @param {Array} input.expandedRecurringTasks  recurring occurrences over the app's expansion range
 * @param {Array} input.projects @param {Array} input.goals
 * @param {boolean} input.goalsProjectsEnabled
 * @param {Function} input.isVisibleForUser
 * @param {?number} [input.inboxCount]  the Inbox count as the app shows it, with its filters and
 *   user lens (utils/inboxFilter.js); the launcher's Inbox complication shows it. Null: left out.
 * @param {Array} input.todayRoutines @param {object} input.routineCompletions  id → the date completed
 * @param {boolean} input.routinesEnabled
 * @param {Function} input.frameInstancesForDate  (Date) → frame instances (agenda-core's frameInstances.js)
 * @param {Function} input.getDayWindow    (dateStr) → { start, stop } as 'HH:MM' | null, or null
 * @param {?{lat:number, lon:number}} input.weatherCoords
 * @param {?object} input.weatherHourlyByDate  useWeather's hourlyByDate: { 'YYYY-MM-DD': { hour: {temp, code, uv} } }
 * @param {string} [input.weatherTempUnit]  'fahrenheit' | 'celsius', the unit the temps are in
 * @param {?{on:boolean, fromMin:number}} [input.dialAlarm]  the dial's alarm-mark prefs (utils/dialPrefs.js)
 * @param {?object} [input.dialLayers]  the dial's layer toggles (utils/dialPrefs.js loadDialLayers), which
 *   the launcher's dial follows; null leaves them out (every layer on).
 * @param {boolean} input.use24Hour
 * @param {string} input.timezone
 * @param {number} input.updatedAt         the push's own stamp (excluded from the fingerprint)
 * @param {Array} input.handledWrites      the launcher-write ledger (intents/launcherWrites.js)
 * @param {Function} [input.sunTimes]      (Date, lat, lon) → { sunriseMin, sunsetMin }; the real one by default
 * @param {?{dates:Set<string>, byDate:object}} [input.deviceEvents]  the device-calendar fetch
 *   (utils/widgetNativeEvents.js groupWidgetNativeEvents), independent of the day on screen.
 *   When given, it replaces the `_native` rows in `tasks` (which cover only the days the app
 *   is drawing) over DEVICE_EVENT_WINDOW. Null: the app's own `_native` rows, whatever they cover.
 * @param {boolean} [input.carryDeviceEvents]  this snapshot could not read the device calendar
 *   (the headless refresh): the shell keeps the previous snapshot's native rows.
 * @param {?{filter:string[], overrides:object}} [input.deviceCalendar]  the calendar filter and
 *   'day-planner-native-time-overrides', for the shell's own read (launcherDeviceCalendar).
 *   Null on a device without a device calendar.
 * @param {?object} [input.skippedEvents]  the skipped-event marks (useSkippedEvents' map)
 * @param {?string} [input.skippedScopeId]  the member's sync id under multi-user, else null
 * @param {Function} [input.missedRowsOf]  (dateStr) → what the day shows of the tasks missed on it
 *   (jobo-core's missedRowsReader), already the user's; asked for over DEVICE_EVENT_WINDOW
 */
export function buildLauncherSnapshot({
  now, todayStr,
  tasks = [], unscheduledTasks = [], expandedRecurringTasks = [],
  projects = [], goals = [], goalsProjectsEnabled = false, isVisibleForUser = () => true,
  inboxCount = null,
  todayRoutines = [], routineCompletions = {}, routinesEnabled = true,
  frameInstancesForDate = () => [], getDayWindow = () => null,
  weatherCoords = null, weatherHourlyByDate = null, weatherTempUnit = 'fahrenheit', dialAlarm = null, dialLayers = null,
  use24Hour = false, timezone, updatedAt,
  handledWrites = [],
  sunTimes = getSunTimes,
  deviceEvents = null,
  carryDeviceEvents = false,
  deviceCalendar = null,
  skippedEvents = null,
  skippedScopeId = null,
  missedRowsOf = () => [],
}) {
  const skipped = skippedOccurrenceKeys(skippedEvents, skippedScopeId);
  const skippedKeys = new Set(skipped);
  const seen = new Set();
  const rows = [];
  // The tasks behind the dated rows, for the series groups.
  const kept = [];
  const push = (t, source) => {
    if (!keep(t, isVisibleForUser)) return;
    const row = taskRow(t, source, skippedKeys);
    if (seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
    if (row.date) kept.push(t);
  };
  const eventDates = [];
  const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  for (let d = -DEVICE_EVENT_WINDOW.daysBefore; d <= DEVICE_EVENT_WINDOW.daysAfter; d++) {
    const date = new Date(noon);
    date.setDate(noon.getDate() + d);
    eventDates.push(dateToString(date));
  }
  for (const t of tasks) {
    if (deviceEvents && t?._native) continue;
    push(t, 'scheduled');
  }
  if (deviceEvents) {
    for (const date of eventDates) {
      for (const t of deviceEvents.byDate?.[date] || []) push(t, 'scheduled');
    }
  }
  for (const t of unscheduledTasks) push(t, 'inbox');
  for (const t of expandedRecurringTasks) push(t, 'recurring');

  const goalRows = goalsProjectsEnabled
    ? goals.map(g => ({
      id: String(g.id), title: g.title || '', description: g.description || '',
      colorHex: taskColorToHex(g.color), targetDate: g.targetDate || null, status: g.status || 'active',
    }))
    : [];
  // In the order the Goals & Projects space draws them (sortProjectsByOrder):
  // the launcher lists them as sent. One stable sort over every project keeps
  // each group's own order, since sortOrder is numbered per group.
  const projectRows = goalsProjectsEnabled
    ? sortProjectsByOrder(projects).map(p => ({
      id: String(p.id), title: p.title || '', goalId: p.goalId || null,
      colorHex: taskColorToHex(p.color), description: p.description || '', status: p.status || 'active',
      // The project's own target date (#2160), the same field and form a goal
      // row carries: a local YYYY-MM-DD, or null.
      targetDate: p.targetDate || null,
    }))
    : [];

  const routineRows = routinesEnabled
    ? todayRoutines.map(r => ({
      id: String(r.id), name: r.name || '',
      startTime: !r.isAllDay && r.startTime ? r.startTime : null,
      duration: Number.isFinite(r.duration) ? r.duration : null,
      isAllDay: !!r.isAllDay || !r.startTime,
      completed: routineCompletions[r.id] === todayStr,
    }))
    : [];

  // Each frame's free time, as the app's dial reads it (App.jsx dialFrameSlots):
  // computeAvailableSlots over the day's timed rows (the ones the launcher
  // draws) and today's routines, with no now floor, so the launcher takes
  // "still available" at its own minute. A row without a duration counts the
  // default 30 minutes, as the app's occupancy does. A skipped event takes
  // none of it (#2554), as in useDayReads.
  const timedByDate = new Map();
  for (const r of rows) {
    if (!r.date || !r.startTime || r.skipped) continue;
    if (!timedByDate.has(r.date)) timedByDate.set(r.date, []);
    timedByDate.get(r.date).push(r.duration > 0 ? r : { ...r, duration: undefined });
  }
  const routineState = {
    routines: todayRoutines, routinesDate: todayStr, routineCompletions, routinesEnabled, todayDate: todayStr,
  };
  const frameRows = [];
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  for (let d = -FRAME_WINDOW.daysBefore; d <= FRAME_WINDOW.daysAfter; d++) {
    const date = new Date(base);
    date.setDate(base.getDate() + d);
    const dateStr = dateToString(date);
    const dayFrames = frameInstancesForDate(date);
    for (const f of dayFrames) {
      const slots = computeAvailableSlots(f, {
        state: routineState, tasks: timedByDate.get(dateStr) || [], dayFrames, dateStr, todayStr: dateStr, nowMinutes: 0,
        // The night before's rows still running after midnight are busy here
        // too (#2278), as the app's own frame availability counts them.
        prevDayTasks: timedByDate.get(shiftDateStr(dateStr, -1)) || [],
      });
      frameRows.push({
        id: `${f.frameId}:${dateStr}`, frameId: String(f.frameId), date: dateStr,
        start: f.start, end: f.end, name: f.label || '', colorHex: taskColorToHex(f.color),
        slots: slots.map(x => ({ start: x.start, end: x.end })),
        // Time spoken for elsewhere: its slots are empty, and this says why.
        ...(f.busy ? { busy: true } : {}),
      });
    }
  }

  const window = getDayWindow(todayStr) || {};
  const sun = weatherCoords && Number.isFinite(weatherCoords.lat) && Number.isFinite(weatherCoords.lon)
    ? sunTimes(now, weatherCoords.lat, weatherCoords.lon)
    : null;
  const hasCoords = !!sun;
  const dayShape = {
    dayStartMin: timeToMinutes(window.start),
    dayStopMin: timeToMinutes(window.stop),
    sunriseMin: sun?.sunriseMin ?? null,
    sunsetMin: sun?.sunsetMin ?? null,
    use24HourClock: !!use24Hour,
    // The weather location, for the launcher's moon and solar elevation.
    lat: hasCoords ? weatherCoords.lat : null,
    lon: hasCoords ? weatherCoords.lon : null,
    // The dial's alarm-mark prefs, so the launcher shows the mark as the app does.
    dialAlarm: dialAlarm ? { on: dialAlarm.on !== false, fromMin: Number.isFinite(dialAlarm.fromMin) ? dialAlarm.fromMin : 18 * 60 } : null,
    // The dial's layer toggles, so the launcher's dial draws what the app's does. Only the
    // layers the launcher draws; focus is the app's alone. A missing key reads as on.
    ...(dialLayers ? { dialLayers: {
      solar: dialLayers.solar !== false, weather: dialLayers.weather !== false,
      calendars: dialLayers.calendars !== false, routines: dialLayers.routines !== false,
      frames: dialLayers.frames !== false,
    } } : {}),
  };

  // Hourly weather per forecast date, as the dial's weather ring reads it: one
  // row per date, hours in order, temps already in the user's unit. Only dates
  // the forecast covers exist; the launcher drops the layer for any other.
  const weatherRows = [];
  for (const date of Object.keys(weatherHourlyByDate || {}).sort()) {
    const byHour = weatherHourlyByDate[date] || {};
    const hours = [];
    for (let h = 0; h < 24; h++) {
      const e = byHour[h];
      if (!e) continue;
      hours.push({
        hour: h,
        temp: Number.isFinite(e.temp) ? e.temp : null,
        code: Number.isFinite(e.code) ? e.code : null,
        uv: Number.isFinite(e.uv) ? Math.round(e.uv * 10) / 10 : null,
      });
    }
    if (hours.length) weatherRows.push({ id: date, date, unit: weatherTempUnit === 'celsius' ? 'celsius' : 'fahrenheit', hours });
  }

  return {
    version: LAUNCHER_SNAPSHOT_VERSION,
    updatedAt,
    timezone,
    today: todayStr,
    ...(Number.isFinite(inboxCount) ? { inboxCount } : {}),
    tasks: rows,
    goals: goalRows,
    projects: projectRows,
    routines: routineRows,
    frames: frameRows,
    dayShape,
    weather: weatherRows,
    seriesGroups: seriesGroupRows(kept, { projects, goals, enabled: goalsProjectsEnabled }),
    missed: missedTaskRows(eventDates, missedRowsOf, { projects, enabled: goalsProjectsEnabled }),
    ...(carryDeviceEvents ? { carryDeviceEvents: true } : {}),
    ...(deviceCalendar ? { deviceCalendar: launcherDeviceCalendar(deviceCalendar, skipped) } : {}),
    handledWrites: handledWrites.map(h => ({ clientId: h.clientId, taskId: h.taskId ?? null, action: h.action, at: h.at })),
  };
}

/** Content fingerprint: the snapshot minus its own stamp, so an unchanged day is not re-pushed. */
export function launcherSnapshotFingerprint(snapshot) {
  return JSON.stringify({ ...snapshot, updatedAt: 0 });
}
