// The deadline chips a day shows (#2553): the all-day strips, the month view,
// SCHED and the dial's deadline count all read this one list, through
// useDeadlinePriority's getDeadlineTasksForDate.
//
// A deadline is a marker of something still due, so a day shows the open
// Inbox tasks due on it (a scheduled task keeps its deadline hidden, and is on
// its own day instead), today or later (a past one is in the Overdue
// section). A completed task is no longer due: it leaves the day and stays in
// the Inbox, as done (utils/inboxFilter.js), like any other completed task.
// Ordered by priority, highest first; tasks of one priority keep their stored
// order.

import { notBucketed } from './bucketList.js';

export function deadlineTasksForDate(unscheduledTasks = [], dateStr, { todayStr, isVisibleForUser = () => true } = {}) {
  return unscheduledTasks
    .filter((t) =>
      notBucketed(t)
      && !t.completed
      && t.deadline === dateStr
      && t.deadline >= todayStr
      && isVisibleForUser(t))
    .sort((a, b) => (b.priority || 0) - (a.priority || 0));
}
