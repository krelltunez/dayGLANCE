/**
 * TRMNL e-ink dashboard integration for dayGLANCE.
 *
 * Gathers the current day's planner data and pushes it to a TRMNL
 * private-plugin webhook so it can be rendered on an 800×480 e-ink display.
 *
 * TRMNL docs: https://docs.usetrmnl.com/go/private-plugins/webhooks
 */

import { attendedRows } from './utils/attendedRows.js';
import { countedMisses } from './utils/pastWeekStats.js';
import { getOccurrencesInRange } from './utils/recurrenceEngine.js';
import { notBucketed } from './utils/bucketList.js';
import { stripWikilinks } from './utils/taskUtils.js';
import { formatDuration } from './utils/formatDuration.js';
import { activeLocale } from './utils/localeFormatting.js';
import { parseRetryAfter } from './utils/trmnlPushPolicy.js';

// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------

/** Format "HH:MM" 24-h string into display time */
const fmtTime = (t, use24h, translate) => {
  if (!t) return '';
  const [hh, mm] = t.split(':').map(Number);
  if (use24h) return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const ampm = translate(hh >= 12 ? 'common.pm' : 'common.am');
  const h12 = hh % 12 || 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${ampm}`;
};

/** Priority label */
const PRIORITY_KEYS = ['', 'task.lowPriority', 'task.mediumPriority', 'task.highPriority'];
const priorityLabel = (p, translate) => (PRIORITY_KEYS[p] ? translate(PRIORITY_KEYS[p]) : '');

/**
 * TRMNL rejects an oversized payload with a 422 rather than truncating it, so
 * the schedule is trimmed to fit before it is sent.
 *
 * Measured against the real webhook: 6076 bytes came back
 * "Large payload received (6076 bytes), should be less than 5kb". TRMNL counts
 * the merge_variables object, not the request body around it, which is what
 * `payloadBytes` measures. The budget sits below 5 kB either way it is read,
 * decimal or binary, and leaves room for a locale whose strings are longer
 * than the ones measured here.
 *
 * A byte budget rather than a row cap on purpose: the same day is 5050 bytes
 * at 28 tasks in Ukrainian and needs 39 to reach that in English, so any fixed
 * count is either wasteful in one language or broken in another.
 */
export const TRMNL_PAYLOAD_BUDGET_BYTES = 4600;

export const payloadBytes = (payload) => new TextEncoder().encode(JSON.stringify(payload)).length;

/**
 * Drop schedule rows until the payload fits, least useful first: missed, then
 * completed or skipped, then past, then the furthest ahead. What survives keeps
 * its order.
 *
 * `total`, `completed` and `overdue` are counted from the whole day and are
 * deliberately left alone, so the device still reports the day honestly even
 * when it cannot draw every row.
 */
export function fitTrmnlPayload(payload, budget = TRMNL_PAYLOAD_BUDGET_BYTES) {
  if (payloadBytes(payload) <= budget) return payload;

  const rows = [...(payload.schedule || [])];
  // Indices in the order they may be sacrificed. Completed and past rows are
  // spent oldest-first; what is left goes from the end, so the next thing due
  // is the last to be dropped.
  const over = (r) => r.done || r.skipped || r.missed;
  const order = [
    ...rows.map((r, i) => (r.missed ? i : -1)).filter((i) => i >= 0),
    ...rows.map((r, i) => (over(r) && !r.missed ? i : -1)).filter((i) => i >= 0),
    ...rows.map((r, i) => (!over(r) && r.past ? i : -1)).filter((i) => i >= 0),
    ...rows.map((r, i) => (!over(r) && !r.past ? i : -1)).filter((i) => i >= 0).reverse(),
  ];

  const dropped = new Set();
  let out = payload;
  for (const i of order) {
    dropped.add(i);
    out = { ...payload, schedule: rows.filter((_r, j) => !dropped.has(j)) };
    if (payloadBytes(out) <= budget) return out;
  }
  return out;
}

/** Convert "HH:MM" to total minutes since midnight */
const toMinutes = (t) => {
  if (!t) return -1;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

// ---------------------------------------------------------------------------
// Gather planner data for TRMNL
// ---------------------------------------------------------------------------

/**
 * Collect a snapshot of today's planner data suitable for TRMNL merge variables.
 *
 * @param {Object} opts
 * @param {Array}  opts.tasks          - Scheduled tasks array
 * @param {Array}  opts.unscheduledTasks - Inbox tasks array
 * @param {string} opts.selectedDate   - "YYYY-MM-DD"
 * @param {boolean} opts.use24HourClock
 * @param {Array}  opts.habits         - Habit definitions
 * @param {Object} opts.habitLogs      - { "YYYY-MM-DD": { habitId: count } }
 * @param {string} opts.weatherSummary - (unused, kept for backward compat)
 * @param {Object} opts.dailyNotes     - { "YYYY-MM-DD": { text } }
 * @param {Array}  opts.recurringTasks  - Recurring task templates
 * @param {Array}  opts.todayRoutines  - Today's routine chips
 * @param {boolean} opts.routinesEnabled - Whether routines feature is on
 * @param {Function} [opts.isEventSkipped] - hooks/useSkippedEvents.js
 * @param {Array} [opts.missed]        - What the day still shows of the tasks missed on it (jobo-core's missedRowsReader)
 * @param {Function} opts.t            - i18next translator for the labels
 * @param {string} [opts.language]     - Locale for the weekday and date
 * @returns {Object} merge_variables payload, trimmed to TRMNL_PAYLOAD_BUDGET_BYTES
 */
export function gatherTrmnlData({
  tasks = [],
  unscheduledTasks = [],
  recurringTasks = [],
  selectedDate,
  use24HourClock = false,
  habits = [],
  habitLogs = {},
  weatherSummary = '',
  dailyNotes = {},
  todayRoutines = [],
  routinesEnabled = false,
  isEventSkipped,
  missed = [],
  // Named `translate` here: this module already uses `t` for tasks.
  t: translate,
  language = activeLocale(),
}) {
  const today = selectedDate || new Date().toISOString().slice(0, 10);
  const now = new Date();
  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const nowMins = now.getHours() * 60 + now.getMinutes();

  // Expand recurring task templates that fall on today
  const recurringInstances = [];
  for (const template of recurringTasks) {
    if (template.isExample) continue;
    const occs = getOccurrencesInRange(template, today, today);
    if (occs.length === 0) continue;
    const exception = template.exceptions?.[today];
    const completed = (template.completedDates || []).includes(today);
    recurringInstances.push({
      id: `recurring-${template.id}-${today}`,
      title: exception?.title ?? template.title,
      startTime: exception?.startTime ?? template.startTime,
      duration: exception?.duration ?? template.duration,
      color: exception?.color ?? template.color,
      completed,
      isAllDay: exception?.isAllDay ?? template.isAllDay ?? false,
      date: today,
      isRecurring: true,
    });
  }

  // Today's scheduled tasks (regular + recurring), sorted by start time
  const todayTasks = [...tasks.filter((t) => t.date === today), ...recurringInstances]
    .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

  // Build compact task list (keep payload small)
  // Add `past` flag for calendar events whose time has passed
  // A missed task (#2261) is a row among them, for reading only: it is in no
  // list the figures' done, the overdue count or the next task come from.
  const listed = missed.length
    ? [...todayTasks, ...missed].sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''))
    : todayTasks;
  const schedule = listed.map((t) => {
    const isEvent = !!(t.imported && !t.isTaskCalendar);
    const startMins = toMinutes(t.startTime);
    const endMins = startMins >= 0 ? startMins + (t.duration || 0) : -1;
    // A skipped calendar event (#2554) says so in its title: the layout is the
    // recipe on TRMNL's side, and a row must read as skipped in one that does
    // not know `skipped`, which is there for one that does.
    const skipped = !!isEventSkipped?.(t);
    const title = stripWikilinks(t.title).slice(0, 40);
    // So does a missed task, for the same reason. The reason it was missed is
    // not sent: a display on the wall is read by others.
    if (t.missed) {
      return {
        time: t.isAllDay ? '' : fmtTime(t.startTime, use24HourClock, translate),
        dur: formatDuration(t.duration, translate),
        title: `${translate('missedLog.label')}: ${title}`,
        missed: true, done: false, pri: '', allDay: !!t.isAllDay, past: false,
      };
    }
    return {
      time: fmtTime(t.startTime, use24HourClock, translate),
      dur: formatDuration(t.duration, translate),
      title: skipped ? `${translate('timeline.skippedEvent')}: ${title}` : title,
      ...(skipped ? { skipped: true } : {}),
      done: !!t.completed,
      pri: priorityLabel(t.priority, translate),
      // Tasks carry `isAllDay`. `allDay` is the native calendar's name for it,
      // converted at that boundary (nativeCalendar.js in, taskMutations.js out),
      // so it is never set on a task here. Reading it left every all-day row
      // with allDay false, so the template fell through to an empty time.
      allDay: !!t.isAllDay,
      past: isEvent && !t.isAllDay && startMins >= 0 && endMins <= nowMins,
    };
  });

  // Stats — only count app tasks and task calendar items (not calendar events)
  const countable = todayTasks.filter((t) => !(t.imported && !t.isTaskCalendar));
  // What was missed was planned and not done (#2261): left out, logging a miss
  // would raise the day's rate.
  const counted = countedMisses(missed);
  const total = countable.length + counted.length;
  const completed = countable.filter((t) => t.completed).length;
  const overdue = countable.filter(
    (t) => !t.completed && t.startTime && t.startTime < currentTime && !t.isAllDay
  ).length;
  const totalMinutes = [...countable, ...counted].reduce((s, t) => s + (t.duration || 0), 0);

  // Upcoming (next 3 uncompleted tasks from now, no skipped event, #2554)
  const upcoming = attendedRows(todayTasks, isEventSkipped)
    .filter((t) => !t.completed && t.startTime && t.startTime >= currentTime && !t.isAllDay)
    .slice(0, 3)
    .map((t) => ({
      time: fmtTime(t.startTime, use24HourClock, translate),
      title: stripWikilinks(t.title).slice(0, 32),
    }));

  // Next task
  const nextTask = upcoming[0] || null;

  // Inbox count — standalone tasks only (exclude those tied to a project)
  const inboxCount = unscheduledTasks.filter((t) => notBucketed(t) && !t.completed && !t.projectId).length;

  // Habits summary
  const todayLogs = habitLogs[today] || {};
  const habitItems = habits.slice(0, 5).map((h) => {
    const count = todayLogs[h.id] || 0;
    const target = h.target || 1;
    return {
      name: (h.name || '').slice(0, 20),
      count,
      target,
      pct: Math.min(100, Math.round((count / target) * 100)),
    };
  });

  // Daily note snippet
  const noteSnippet = (dailyNotes[today]?.text || '').slice(0, 80);

  // Routines — today's scheduled routine chips with time slots
  // Hide routines whose end time has already passed
  const routineItems = routinesEnabled
    ? todayRoutines
        .filter((r) => {
          if (r.isAllDay) return true;
          const rStart = toMinutes(r.startTime);
          if (rStart < 0) return true;
          const rEnd = rStart + (r.duration || 0);
          return rEnd > nowMins;
        })
        .sort((a, b) => {
          // All-day routines first, then by startTime
          if (a.isAllDay && !b.isAllDay) return -1;
          if (!a.isAllDay && b.isAllDay) return 1;
          return (a.startTime || '').localeCompare(b.startTime || '');
        })
        .slice(0, 8)
        .map((r) => ({
          name: (r.name || '').slice(0, 30),
          time: r.isAllDay ? translate('task.allDay') : fmtTime(r.startTime, use24HourClock, translate),
          dur: r.isAllDay ? '' : formatDuration(r.duration, translate),
        }))
    : [];

  // Friendly date
  const dateObj = new Date(today + 'T12:00:00');
  const dayName = dateObj.toLocaleDateString(language, { weekday: 'long' });
  const dateLabel = dateObj.toLocaleDateString(language, {
    month: 'short',
    day: 'numeric',
  });

  return fitTrmnlPayload({
    date: today,
    day_name: dayName,
    date_label: dateLabel,
    current_time: fmtTime(currentTime, use24HourClock, translate),
    weather: '',
    schedule,
    total,
    completed,
    overdue,
    pct: total > 0 ? Math.round((completed / total) * 100) : 0,
    time_planned: formatDuration(totalMinutes, translate),
    upcoming,
    next_task: nextTask,
    inbox_count: inboxCount,
    habits: habitItems,
    routines: routineItems,
    note: noteSnippet,
  });
}

// ---------------------------------------------------------------------------
// Push data to TRMNL webhook
// ---------------------------------------------------------------------------

/**
 * Send merge_variables to a TRMNL private-plugin webhook.
 *
 * @param {Object} config
 * @param {string} config.webhookUrl - Full TRMNL webhook URL
 * @param {string} [config.apiKey]   - Optional Bearer token
 * @param {Object} mergeVars         - The merge_variables payload
 * @returns {{ success: boolean, error?: string }}
 */
export async function pushToTrmnl({ webhookUrl, apiKey }, mergeVars) {
  if (!webhookUrl) return { success: false, error: 'No webhook URL configured' };

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ merge_variables: mergeVars }),
    });

    if (res.status === 429) {
      // TRMNL may say how long to wait; the caller's backoff never waits less.
      const retryAfterSeconds = parseRetryAfter(res.headers?.get?.('Retry-After'));
      return { success: false, error: 'Rate limited — try again later', rateLimited: true, retryAfterSeconds };
    }
    // TRMNL explains a rejection in the body, and its payload-too-large message
    // names the limit and the tier that lifts it. `HTTP 422` tells a user
    // nothing; the server's own sentence tells them what to do.
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      let message = '';
      try { message = JSON.parse(detail)?.message || ''; } catch { message = ''; }
      const tooLarge = res.status === 422 && /payload/i.test(message);
      return {
        success: false,
        error: message ? `${message}` : `HTTP ${res.status}`,
        ...(tooLarge ? { payloadTooLarge: true } : {}),
      };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message || 'Network error' };
  }
}
