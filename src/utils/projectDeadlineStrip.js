// The Projects tab's "upcoming deadlines" strip: which tasks it lists, in what
// order, and how each one's deadline reads. Pure, so the rules are tested
// without the dashboard around them.
//
// A deadline task is an Inbox task (a task has a deadline or a schedule,
// never both: scheduling one strips its deadline), so the strip reads the
// unscheduled list alone, and a task that gets scheduled leaves it at once.

import { dateToString } from './taskUtils.js';

/** How far ahead the strip looks: deadlines on or before today + this many days. */
export const DEADLINE_STRIP_HORIZON_DAYS = 28;

// Noon, so a daylight-saving change never moves the date or the day count.
const atNoon = (dateStr) => new Date(`${dateStr}T12:00:00`);

const addDays = (dateStr, days) => {
  const d = atNoon(dateStr);
  d.setDate(d.getDate() + days);
  return dateToString(d);
};

/** Whole days from `fromStr` to `toStr` (negative when `toStr` is earlier). */
export const daysBetween = (fromStr, toStr) => Math.round((atNoon(toStr) - atNoon(fromStr)) / 86400000);

/**
 * The strip's tasks: open deadline tasks of the given projects, due on or
 * before the horizon (overdue ones included), soonest first.
 *
 * `projects` are the ones on the board (the selected status tab, after the
 * text filter), so every task listed has a card to scroll to. A project's
 * card lists its unarchived tasks the current user can see, and the strip
 * keeps to the same two rules for the same reason.
 *
 * @param {{ unscheduledTasks: object[], projects: object[], todayStr: string,
 *   isVisibleForUser?: (task: object) => boolean, horizonDays?: number }} a
 */
export function upcomingProjectDeadlines({
  unscheduledTasks, projects, todayStr, isVisibleForUser = () => true, horizonDays = DEADLINE_STRIP_HORIZON_DAYS,
}) {
  if (!todayStr || !projects?.length || !unscheduledTasks?.length) return [];
  const onBoard = new Set(projects.map((p) => p.id));
  const horizon = addDays(todayStr, horizonDays);
  return unscheduledTasks
    .filter((task) => task.projectId && onBoard.has(task.projectId)
      && typeof task.deadline === 'string' && task.deadline && task.deadline <= horizon
      && !task.completed && !task.archived && isVisibleForUser(task))
    // Array.prototype.sort is stable: tasks due the same day keep the order
    // the user gave them.
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
}

/**
 * How a deadline reads on a strip card, relative to today:
 *   overdue  → days overdue (urgent)
 *   today    → "Today" (urgent)
 *   tomorrow → "Tomorrow"
 *   weekday  → the weekday, within the next 6 days
 *   date     → a short date, further out
 * `days` is the signed distance from today; the component words it.
 */
export function deadlineRelativeLabel(deadline, todayStr) {
  const days = daysBetween(todayStr, deadline);
  if (days < 0) return { kind: 'overdue', days, urgent: true };
  if (days === 0) return { kind: 'today', days, urgent: true };
  if (days === 1) return { kind: 'tomorrow', days, urgent: false };
  if (days <= 6) return { kind: 'weekday', days, urgent: false };
  return { kind: 'date', days, urgent: false };
}
