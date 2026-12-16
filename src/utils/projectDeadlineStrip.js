// The Projects tab's "upcoming deadlines" strip: which tasks it lists, in what
// order, and how each one's deadline reads. Pure, so the rules are tested
// without the dashboard around them.
//
// A deadline task is an Inbox task: a scheduled task keeps its deadline but
// hides it until it returns to the Inbox (#2553), so the strip reads the
// unscheduled list alone, and a task that gets scheduled leaves it at once.

import { dateToString } from './taskUtils.js';
import { sortProjectInbox } from './projectOrder.js';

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
 * before the horizon (overdue ones included), soonest first. Tasks due the
 * same day come in the order the board shows them: by project, as the board
 * lays its cards out, then by the task's place on its project card
 * (utils/projectOrder.js). The Inbox array's own order means nothing on this
 * screen, and reads as shuffled against the cards right under the strip.
 *
 * `projects` are the ones on the board (the selected status tab, after the
 * text filter), in the board's order, so every task listed has a card to
 * scroll to. A project's card lists its unarchived tasks the current user
 * can see, and the strip keeps to the same two rules for the same reason.
 *
 * @param {{ unscheduledTasks: object[], projects: object[], todayStr: string,
 *   isVisibleForUser?: (task: object) => boolean, horizonDays?: number }} a
 */
export function upcomingProjectDeadlines({
  unscheduledTasks, projects, todayStr, isVisibleForUser = () => true, horizonDays = DEADLINE_STRIP_HORIZON_DAYS,
}) {
  if (!todayStr || !projects?.length || !unscheduledTasks?.length) return [];
  const horizon = addDays(todayStr, horizonDays);
  // A project's card lists its unarchived Inbox tasks the user can see, in
  // sortProjectInbox's order under the project's own task order. Walking the
  // projects in board order numbers every candidate by where the board has it.
  const boardRank = new Map();
  const due = [];
  for (const project of projects) {
    const onCard = unscheduledTasks.filter((task) => task.projectId === project.id && !task.archived && isVisibleForUser(task));
    for (const task of sortProjectInbox(onCard, project.taskSort)) {
      if (task.completed || typeof task.deadline !== 'string' || !task.deadline || task.deadline > horizon) continue;
      if (boardRank.has(task.id)) continue;
      boardRank.set(task.id, boardRank.size);
      due.push(task);
    }
  }
  return due.sort((a, b) => a.deadline.localeCompare(b.deadline) || boardRank.get(a.id) - boardRank.get(b.id));
}

/**
 * The red of a deadline that needs attention now: the strip's "3d overdue"
 * and "Today", and an overdue date on a project card's task row. One token,
 * so the strip and the board under it cannot come to disagree. (SCHED's
 * "Deadline" label wears the same red.)
 */
export const DEADLINE_URGENT_TEXT_CLASS = 'text-red-400';

/**
 * Whether a deadline is behind us: before today, never today itself. The
 * strip's "Xd overdue" and the board's red date both ask this, through
 * deadlineRelativeLabel below, so a date is overdue on both or on neither.
 */
export const isDeadlineOverdue = (deadline, todayStr) => typeof deadline === 'string' && !!deadline && !!todayStr
  && deadlineRelativeLabel(deadline, todayStr).kind === 'overdue';

/**
 * How a deadline reads on a strip card, relative to today:
 *   overdue  → days overdue (urgent)
 *   today    → "Today" (urgent)
 *   tomorrow → "Tomorrow"
 *   weekday  → the weekday and the short date, within the next 6 days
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
