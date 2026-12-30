// What a project's box on the Aspire fan says about its inside: how many of
// its tasks are done, today's repeating ones, and the nearest date it has to
// meet. Pure, and it owns no rule: the counts are the project card's
// (components/projects/ProjectCard.jsx), the deadlines the Projects tab's
// strip's (utils/projectDeadlineStrip.js), so no number here can differ from
// the one the project shows when it is opened.

import { projectDayProgress } from './projectProgress.js';
import { projectTargetDateInfo, PROJECT_TARGET_DATE_SOON_DAYS } from './projectTargetDate.js';
import { upcomingProjectDeadlines, deadlineRelativeLabel, DEADLINE_STRIP_HORIZON_DAYS } from './projectDeadlineStrip.js';
import { projectRecurrenceOf } from './repeatingProject.js';
import { isOnHold } from './projectStatus.js';
import { getNextOccurrence } from './recurrenceEngine.js';

/**
 * The nearest date an open project has to meet: its own target date or the
 * soonest deadline among its open Inbox tasks, whichever comes first (its
 * own, on a tie), no further out than the strip looks. A completed or paused
 * project asks for nothing, as on its card.
 * @returns {{ date: string, task: object|null, kind: string, days: number,
 *   urgent: boolean, soon: boolean }|null}  `kind` words it (deadlineRelativeLabel)
 */
export function fanProjectDue(project, { unscheduledTasks = [], todayStr, isVisibleForUser }) {
  if (!todayStr || project.status === 'completed' || isOnHold(project)) return null;
  const [task] = upcomingProjectDeadlines({ unscheduledTasks, projects: [project], todayStr, isVisibleForUser });
  const own = projectTargetDateInfo(project, todayStr);
  const ownDate = own && own.days <= DEADLINE_STRIP_HORIZON_DAYS ? project.targetDate : null;
  if (!task && !ownDate) return null;
  const byTask = !!task && (!ownDate || task.deadline < ownDate);
  const date = byTask ? task.deadline : ownDate;
  const label = deadlineRelativeLabel(date, todayStr);
  return { date, task: byTask ? task : null, ...label, soon: !label.urgent && label.days <= PROJECT_TARGET_DATE_SOON_DAYS };
}

/**
 * @returns {{ count: { done: number, total: number }|null,
 *   today: { done: number, total: number }|null, due: object|null }}
 *   `count` is null where the card leaves it out: a project whose only work
 *   is a repeating series has no "0/0 tasks". `today` is its repeating tasks
 *   for the day, null when none falls on it.
 */
export function fanProjectFacts(project, { tasks = [], unscheduledTasks = [], recurringTasks = [], todayStr, isVisibleForUser = () => true }) {
  const mine = (task) => task.projectId === project.id && !task.archived && isVisibleForUser(task);
  const own = [...tasks, ...unscheduledTasks].filter(mine);
  const seriesOnly = own.length === 0 && recurringTasks.some((s) => mine(s) && getNextOccurrence(s) !== null);
  const day = todayStr
    ? projectDayProgress(project.id, recurringTasks, todayStr, isVisibleForUser, projectRecurrenceOf(project) ? { tasks } : undefined)
    : null;
  return {
    count: seriesOnly ? null : { done: own.filter((task) => task.completed).length, total: own.length },
    today: day ? { done: day.done, total: day.total } : null,
    due: fanProjectDue(project, { unscheduledTasks, todayStr, isVisibleForUser }),
  };
}
