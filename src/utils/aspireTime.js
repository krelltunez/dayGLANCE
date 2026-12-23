// Where the time went, for the Aspire fan (#1686): the minutes JOBO recorded
// on each project, summed up to its goal and that goal's wish. Pure: the
// fan's view draws these figures and decides nothing.
//
// IT READS THE LEDGER THROUGH JOBO'S OWN INDEX (jobo/pastDay.js), so a
// record means here what it means in the JOBO view: only measured time (an
// interval inferred from a plan's length is not a fact, and an untimed
// completion has no length), cut to the days it fell on, and resolved to its
// task as the task stands. Nothing here writes, and no figure is stored.
//
// WHAT IS NOT KNOWN IS NOT GUESSED. A record whose task is gone, or whose
// task has no project, or whose project hangs from no goal on the fan, is
// counted as time outside these goals, never shared out among them. A fan
// drawn with no ledger (JOBO off, or the ledger not loaded) has no figures
// at all, which is not the same as zero.

import { NO_WISH } from './aspireFan.js';

export const FAN_RANGES = ['weeks4', 'year'];
export const DEFAULT_FAN_RANGE = 'weeks4';

const DAY_MS = 86_400_000;
const addDays = (dateStr, days) => new Date(Date.parse(`${dateStr}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The days a range covers, both ends inside: the last 28 days, or this calendar year so far. */
export function fanRangeDates(range, todayStr) {
  if (range === 'year') return { from: `${todayStr.slice(0, 4)}-01-01`, to: todayStr };
  return { from: addDays(todayStr, -27), to: todayStr };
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
 * The fan's time.
 *
 * @param index     JOBO's past-day index ({ slicesByDate, resolveTask }), or
 *                  null when there is no ledger to read
 * @param fan       buildFan's result: the goals drawn, their wishes and projects
 * @param from, to  'YYYY-MM-DD', both inside
 * @param isVisibleForUser  another member's task's time is left out whole
 * @returns null with no index, else {
 *   projects: { [id]: minutes }, goals: { [id]: minutes },   (ids as strings)
 *   wishes: { [id | NO_WISH]: minutes },
 *   outside: minutes recorded on nothing the fan draws,
 *   total: every minute counted (the three levels each sum to total - outside),
 *   max: the largest goal's minutes, the threads' scale,
 * }
 */
export function fanTime({ index, fan, from, to, isVisibleForUser }) {
  if (!index?.slicesByDate || typeof index.resolveTask !== 'function') return null;
  const goalOfProject = new Map();
  const wishOfGoal = new Map();
  for (const row of fan.bands.flatMap((b) => b.goals)) {
    wishOfGoal.set(String(row.goal.id), row.wishId);
    for (const p of row.projects) goalOfProject.set(String(p.id), String(row.goal.id));
  }
  const visible = (task) => !task || typeof isVisibleForUser !== 'function' || isVisibleForUser(task);

  // One list of intervals per day and task (or per record with no task), so
  // overlapping records of one task are counted once.
  const projects = {};
  let outside = 0;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const groups = new Map();
    for (const slice of index.slicesByDate.get(date) || []) {
      const task = index.resolveTask(slice.record);
      if (!visible(task)) continue;
      const key = task ? `t:${task.id}` : `r:${slice.record.id}`;
      if (!groups.has(key)) groups.set(key, { projectId: task?.projectId ?? null, intervals: [] });
      groups.get(key).intervals.push([slice.startMinute, slice.endMinute]);
    }
    for (const { projectId, intervals } of groups.values()) {
      const minutes = unionMinutes(intervals);
      if (projectId != null && goalOfProject.has(String(projectId))) projects[projectId] = (projects[projectId] || 0) + minutes;
      else outside += minutes;
    }
  }

  const goals = {};
  const wishes = {};
  let onGoals = 0;
  for (const [projectId, minutes] of Object.entries(projects)) {
    const goalId = goalOfProject.get(projectId);
    goals[goalId] = (goals[goalId] || 0) + minutes;
    const wishId = wishOfGoal.get(goalId) ?? NO_WISH;
    wishes[wishId] = (wishes[wishId] || 0) + minutes;
    onGoals += minutes;
  }
  return { projects, goals, wishes, outside, total: onGoals + outside, max: Math.max(0, ...Object.values(goals)) };
}

/**
 * A thread's width from its minutes. With no figures (null) every thread is
 * `plain`. With figures, a thread with no time is a hairline, and the rest
 * grow in proportion to the largest goal, so two widths compare as their
 * hours do.
 */
export const THREAD = Object.freeze({ plain: 3, plainProject: 2, none: 1.25, min: 2.5, max: 14 });
export function threadWidth(minutes, max, kind = 'wish') {
  if (minutes == null) return kind === 'wish' ? THREAD.plain : THREAD.plainProject;
  if (!(minutes > 0) || !(max > 0)) return THREAD.none;
  return Math.round((THREAD.min + (THREAD.max - THREAD.min) * Math.min(1, minutes / max)) * 10) / 10;
}
