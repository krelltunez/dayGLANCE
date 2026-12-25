// JOBO on the read surface (#1726): a day's record against its plan, and
// where the time went over a range of days. Pure, and read-only: nothing
// here writes a record, and there is no MCP tool that does.
//
// IT ANSWERS WITH JOBO'S OWN RULES (@glance-apps/jobo-core), the ones the
// JOBO view and the Check draw from: the day model (buildJoboDayModel), the
// day's figures (summarizeJoboDayModel) and the index of measured time
// (buildPastDaySlices). So a label, a minute or a count here is the one the
// user sees in the app.
//
// THREE ANSWERS THAT ARE NOT THE SAME, and the caller is told which:
//   - JOBO is off on this device (`jobo_enabled: false`): nothing is read.
//     The switch gates what is read, as Aspire's does; only `true` is on, so
//     a host that never said so reads nothing.
//   - JOBO is on and the ledger has not loaded (`loaded: false`): no figures.
//     Not loaded is not empty, and not zero.
//   - JOBO is on and loaded: the figures, where an absent one is `null`
//     (unknown), never 0.
//
// ONLY MEASURED TIME IS TIME. A completion with no interval has no length,
// and an interval inferred from a plan's length is not a fact: the first is
// listed apart, the second marked `estimated` and left out of every sum.
// Another member's task's record is left out whole (isVisibleForUser), and a
// record whose task is gone stays, as history with no task.

import {
  buildJoboDayModel, summarizeJoboDayModel, buildPastDaySlices, buildJoboTaskResolver, groupSessionCount,
  daySkips,
} from '@glance-apps/jobo-core';
import { shiftDateStr } from '@glance-apps/agenda-core';
import { rowsForDate } from './dayRows.js';
import { missedOneOffsOf } from './missed.js';
import { wishesOf, wishOfGoal } from './wishes.js';

/** The longest range one call sums: a year and a day, both ends inside. */
export const JOBO_MAX_RANGE_DAYS = 367;
/** The default range, as the Aspire fan's: the last 28 days, today included. */
export const JOBO_DEFAULT_RANGE_DAYS = 28;

/**
 * The range a time summary covers, from what the caller gave: `to` defaults
 * to today, `from` to the default range ending on `to`. Dates are already
 * known to be real local dates. `{ from, to }`, or `{ invalid }` with the
 * reason, never a range silently cut short.
 */
export function joboRange({ from, to } = {}, today) {
  const last = to ?? today;
  const first = from ?? shiftDateStr(last, -(JOBO_DEFAULT_RANGE_DAYS - 1));
  if (first > last) return { invalid: `from (${first}) is after to (${last})` };
  if (shiftDateStr(first, JOBO_MAX_RANGE_DAYS - 1) < last) {
    return { invalid: `the range ${first} to ${last} is longer than ${JOBO_MAX_RANGE_DAYS} days; ask for a shorter one` };
  }
  return { from: first, to: last };
}

const OFF = Object.freeze({ jobo_enabled: false, loaded: false });
const clock = (minute) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const idOf = (value) => (value == null ? null : String(value));
const SNAKE = { withinPlan: 'within_plan', notStarted: 'not_started', onTime: 'on_time', onEstimate: 'on_estimate' };
const snake = (key) => SNAKE[key] ?? key;
const snakeKeys = (counts) => Object.fromEntries(Object.entries(counts).map(([k, v]) => [snake(k), v]));

/** Whether the ledger can be read at all: the switch, then the load. */
function ledgerOf(state) {
  if (state?.joboEnabled !== true) return null;
  return Array.isArray(state.joboRecords) ? state.joboRecords : undefined;
}

// The task a record or a plan names, on the wire: a recurring occurrence is
// named by its series, which is what every task tool takes.
const taskIdOf = (task, fallback = null) => idOf(task?.recurringTemplateId ?? task?.id ?? fallback);

function planItem(item) {
  const measured = item.comparisonMeta?.measured;
  return {
    task_id: taskIdOf(item.sourceTask, item.task?.id),
    title: item.task?.title ?? '',
    start_time: item.plan.startTime,
    end_time: clock(item.endMinute),
    duration_minutes: item.plan.duration,
    // As the task stands now; a plan whose task is gone, moved or renamed
    // since is history (`historical`) and says nothing of completion.
    ...(item.currentTask ? { completed: item.currentTask.completed === true } : {}),
    historical: item.historical === true,
    labels: item.labels.map(snake),
    progress: item.latestProgress ?? null,
    sessions: item.attempts.length ? groupSessionCount(item) : 0,
    // Measured minutes of the whole execution, which can run past this day.
    recorded_minutes: measured?.timedSessionCount ? measured.recordedMinutes : null,
  };
}

function doItem(item) {
  const { record } = item;
  return {
    id: record.id,
    task_id: taskIdOf(item.task, record.taskId),
    title: record.title,
    start_time: clock(item.startMinute),
    end_time: item.endMinute >= 1440 ? '24:00' : clock(item.endMinute),
    minutes: item.durationMinutes,
    ...(item.clippedStart ? { continues_from_previous_day: true } : {}),
    ...(item.clippedEnd ? { continues_next_day: true } : {}),
    source: record.source,
    progress: record.progress,
    planned: record.planSnapshot != null,
    ...(record.timingBasis === 'planDuration' ? { estimated: true } : {}),
    labels: item.labels.map(snake),
  };
}

const untimedItem = (item) => ({
  id: item.record.id,
  task_id: taskIdOf(item.task, item.record.taskId),
  title: item.record.title,
  time: item.time,
  source: item.record.source,
  progress: item.record.progress,
  planned: item.record.planSnapshot != null,
});

// An occurrence skipped from the Check, with the plan it had when skipped.
// `state`: "skipped", or "worked" (time was recorded on it after) or
// "completed" (it was completed after), which no longer count as skipped; or
// "missed", a one-off task logged as missed, which counts as a skip does.
const skipItem = (task) => ({
  task_id: task.missedKind === 'task' ? idOf(task.taskId) : taskIdOf(task),
  title: task.title ?? '',
  all_day: task.isAllDay === true,
  start_time: task.isAllDay ? null : task.startTime ?? null,
  duration_minutes: task.isAllDay ? null : Number(task.duration) || 0,
  skipped_at: task.skippedAt,
  reason: task.skipReason || null,
  state: task.missedKind === 'task' ? 'missed' : task.skipState,
});

/**
 * One day of JOBO: its timed plan, what was recorded, and the day's figures.
 * `params.date` is a local 'YYYY-MM-DD' (the tool resolves the default).
 */
export function buildJoboDay(state, params = {}) {
  const records = ledgerOf(state);
  if (records === null) return { ...OFF };
  const { date } = params;
  if (records === undefined) return { jobo_enabled: true, loaded: false, date };

  const { concrete, recurring } = rowsForDate(state, date, false);
  const dayTasks = [...concrete, ...recurring].filter((t) => !t.isAllDay && t.startTime);
  const today = state.todayDate;
  const model = buildJoboDayModel({
    date,
    tasks: dayTasks,
    taskLookup: [...(state.tasks ?? []), ...(state.unscheduledTasks ?? []), ...recurring],
    recurringTasks: state.recurringTasks ?? [],
    records,
    isVisibleForUser: state.isVisibleForUser,
    // "Not started" is only said of a plan that has ended: the model needs
    // the clock for that, and has none for a host that gave none.
    ...(today && Number.isFinite(state.nowMinutes) ? { now: { date: today, time: clock(state.nowMinutes) } } : {}),
  });
  // Occurrences skipped from the Check on this date, and one-off tasks logged
  // as missed. Neither is on the day, so they are not in `plan`; they were still planned, so they
  // stay in the day's count as planned and not done (jobo-core's
  // skipOccurrence.js), exactly as the app's own figures count them.
  const skips = daySkips(state.recurringTasks ?? [], date, {
    records, isVisibleForUser: state.isVisibleForUser, oneOffs: missedOneOffsOf(state),
  });
  const stats = summarizeJoboDayModel(model, { skips });
  const byStart = (a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute;
  return {
    jobo_enabled: true,
    loaded: true,
    date,
    plan: [...model.plans].sort(byStart).map(planItem),
    done: [...model.timedRecords].sort(byStart).map(doItem),
    completed_without_time: model.untimedRecords.map(untimedItem),
    skipped: skips.map(skipItem),
    summary: {
      planned_tasks: stats.native.total,
      planned_completed: stats.native.completed,
      planned_minutes: stats.native.plannedMinutes,
      // Of planned_tasks, the timed occurrences skipped and still not done.
      skipped: stats.native.skipped,
      // Measured, overlaps counted once, cut to this day. null: nothing measured.
      recorded_minutes: stats.recordedMinutes,
      compared: stats.comparison.comparableCount,
      start: snakeKeys(stats.comparison.start),
      finish: snakeKeys(stats.comparison.finish),
      duration: snakeKeys(stats.comparison.duration),
    },
    // Records this build cannot read (a newer app's, or damaged). With any,
    // the comparisons are withheld rather than drawn from part of the ledger.
    unreadable_records: model.invalidRecordCount,
  };
}

// Covered minutes, counted once: a focus session inside a longer manual
// record of the same task is the same time, not more of it.
function unionMinutes(intervals) {
  let minutes = 0;
  let end = -Infinity;
  for (const [start, stop] of [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    minutes += Math.max(0, stop - Math.max(start, end));
    end = Math.max(end, stop);
  }
  return minutes;
}

/**
 * Where the measured time went from `from` to `to` (local dates, both
 * inside): by project, and by the goal each project hangs from.
 *
 * Time that cannot be placed is said, never shared out: `no_project_minutes`
 * is a task with no project, `no_task_minutes` a record whose task is gone
 * or that never named one. A project with no goal is listed with
 * `goal_id: null`, and its minutes are in no goal's.
 *
 * WITH ASPIRE ON, the same minutes are summed once more, by the wish each
 * goal answers (#1686): every wish this user holds, one with no time at 0,
 * and `no_wish_minutes` for goals that answer none. With Aspire off the
 * answer has neither key: nothing of the notebook is read (wishes.js).
 */
export function buildJoboTimeSummary(state, params = {}) {
  const records = ledgerOf(state);
  if (records === null) return { ...OFF };
  const { from, to } = params;
  if (records === undefined) return { jobo_enabled: true, loaded: false, from, to };

  const { slicesByDate, liveRecords } = buildPastDaySlices(records);
  const resolveTask = buildJoboTaskResolver({
    records: liveRecords,
    taskLookup: [...(state.tasks ?? []), ...(state.unscheduledTasks ?? [])],
    recurringTasks: state.recurringTasks ?? [],
  });
  const visible = (task) => !task || typeof state.isVisibleForUser !== 'function' || state.isVisibleForUser(task);

  const minutesByProject = new Map();
  let noProject = 0;
  let noTask = 0;
  let days = 0;
  for (let date = from; date <= to && days < JOBO_MAX_RANGE_DAYS; date = shiftDateStr(date, 1)) {
    days += 1;
    // One list of intervals per day and task (or per record with no task),
    // so overlapping records of one task are counted once.
    const groups = new Map();
    for (const slice of slicesByDate.get(date) || []) {
      const task = resolveTask(slice.record);
      if (!visible(task)) continue;
      const key = task ? `t:${task.id}` : `r:${slice.record.id}`;
      if (!groups.has(key)) groups.set(key, { task, intervals: [] });
      groups.get(key).intervals.push([slice.startMinute, slice.endMinute]);
    }
    for (const { task, intervals } of groups.values()) {
      const minutes = unionMinutes(intervals);
      if (!task) noTask += minutes;
      else if (task.projectId == null) noProject += minutes;
      else minutesByProject.set(String(task.projectId), (minutesByProject.get(String(task.projectId)) || 0) + minutes);
    }
  }

  const projectById = new Map((state.projects ?? []).map((p) => [String(p.id), p]));
  const goalById = new Map((state.goals ?? []).map((g) => [String(g.id), g]));
  const byMinutes = (a, b) => b.minutes - a.minutes || String(a.title).localeCompare(String(b.title));
  const projects = [];
  const minutesByGoal = new Map();
  for (const [projectId, minutes] of minutesByProject) {
    const project = projectById.get(projectId);
    // A project this user cannot see, or one that is gone: its time is said
    // as time on no project, and its name is not.
    if (!project || !visible(project)) { noProject += minutes; continue; }
    const goal = project.goalId == null ? null : goalById.get(String(project.goalId));
    const goalId = goal && visible(goal) ? String(goal.id) : null;
    projects.push({ project_id: projectId, title: project.title ?? '', goal_id: goalId, minutes });
    if (goalId) minutesByGoal.set(goalId, (minutesByGoal.get(goalId) || 0) + minutes);
  }
  const goals = [...minutesByGoal].map(([goalId, minutes]) => ({ goal_id: goalId, title: goalById.get(goalId).title ?? '', minutes }));
  const onProjects = projects.reduce((sum, p) => sum + p.minutes, 0);

  // By wish, only with Aspire on. wishesOf is [] with it off, and then the
  // answer says nothing of wishes at all, not a list of none.
  let byWish = {};
  if (state.aspireEnabled === true) {
    const held = wishesOf(state);
    const minutesByWish = new Map();
    let noWish = 0;
    for (const [goalId, minutes] of minutesByGoal) {
      const wish = wishOfGoal(goalById.get(goalId), state, held);
      if (wish) minutesByWish.set(wish.wish_id, (minutesByWish.get(wish.wish_id) || 0) + minutes);
      else noWish += minutes;
    }
    // Largest first; the sort is stable, so wishes with equal time (those
    // with none, above all) keep the order the user ranked them in.
    const wishes = held.map((w) => ({ wish_id: w.id, text: w.text, minutes: minutesByWish.get(w.id) || 0 }))
      .sort((a, b) => b.minutes - a.minutes);
    byWish = { wishes, no_wish_minutes: noWish };
  }
  return {
    jobo_enabled: true,
    loaded: true,
    from,
    to,
    total_minutes: onProjects + noProject + noTask,
    projects: projects.sort(byMinutes),
    goals: goals.sort(byMinutes),
    ...byWish,
    no_project_minutes: noProject,
    no_task_minutes: noTask,
  };
}
