// The Weekly Review's figures for the days behind (WeeklyReviewModal.jsx), as
// one pure module. What counts:
//
//   - a scheduled task on the day it is planned for; calendar events never;
//   - a recurring task once per occurrence;
//   - a task of today that has not started yet neither way.
//
// WHAT WAS MISSED COUNTS AS PLANNED AND NOT DONE (docs/missed-tasks-log.md,
// "Reviews and AI"), though it is out of the lists the rest is counted from:
// the recurrence engine hides a skipped occurrence, and a one-off task logged
// as missed is in the Recycle Bin. Left out, logging a miss would raise the
// week's completion rate. A skipped occurrence that was completed after all is
// done, and one that was worked on is incomplete; neither is a miss.
//
// An Inbox task missed on its deadline day is listed and not counted: the
// review counts no Inbox task, done or not, so counting only the missed ones
// would lower the rate for a kind of task that can never raise it.

import { getOccurrencesInRange } from './recurrenceEngine.js';
import { tagsIn } from './taskUtils.js';
import { skippedOccurrences } from '../jobo/skipOccurrence.js';

const minutesOf = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};
const total = (rows, read) => rows.reduce((sum, row) => sum + (Number(read(row)) || 0), 0);
const byDay = (a, b) => a.date.localeCompare(b.date) || String(a.startTime || '').localeCompare(String(b.startTime || ''));

/** The one-off misses the review's figures count: those that were on a day. */
export const countedMisses = (missedOneOffs = []) => missedOneOffs.filter((row) => !row.fromInbox);

/**
 * @param input.tasks, recurringTasks, unscheduledTasks  the user's own (already scoped)
 * @param input.missedOneOffs  jobo-core's missedOneOffRows, already the user's
 * @param input.joboRecords    the ledger, which tells a skip that was worked on
 * @param input.dates          the days, oldest first
 * @param input.todayStr       'YYYY-MM-DD'
 * @param input.nowMinutes     minutes since midnight
 */
export function pastWeekStats({
  tasks = [], recurringTasks = [], unscheduledTasks = [], missedOneOffs = [], joboRecords, dates = [], todayStr, nowMinutes = 0,
}) {
  const [first, last] = [dates[0], dates[dates.length - 1]];
  const inWeek = new Set(dates);
  const notStarted = (date, startTime) => {
    const start = date === todayStr ? minutesOf(startTime) : null;
    return start !== null && start > nowMinutes;
  };

  const regular = tasks.filter((t) => !t.imported && inWeek.has(t.date) && !notStarted(t.date, t.startTime));
  // Every occurrence counted, one row each, whichever list it came from.
  const occurrences = [];
  for (const t of recurringTasks) {
    const done = new Set(t.completedDates || []);
    for (const date of getOccurrencesInRange(t, first, last)) {
      const startTime = t.exceptions?.[date]?.startTime || t.startTime;
      if (notStarted(date, startTime)) continue;
      occurrences.push({
        id: `recurring-${t.id}-${date}`, title: t.title, date, startTime, color: t.color, duration: t.duration || 0,
        isRecurring: true, state: done.has(date) ? 'completed' : 'open',
      });
    }
  }
  const skips = dates.flatMap((date) => skippedOccurrences(recurringTasks, date, { records: joboRecords ?? [] }))
    .map((row) => ({
      id: row.id, title: row.title, date: row.date, startTime: row.isAllDay ? null : row.startTime, isAllDay: row.isAllDay === true,
      color: row.color, duration: row.duration || 0, isRecurring: true, missedReason: row.skipReason ?? '',
      state: row.skipState === 'skipped' ? 'missed' : row.skipState === 'completed' ? 'completed' : 'open',
    }));
  const recurring = [...occurrences, ...skips];
  const recurringDone = recurring.filter((row) => row.state === 'completed');
  const missedInWeek = missedOneOffs.filter((row) => inWeek.has(row.date));
  const counted = countedMisses(missedInWeek);

  const regularDone = regular.filter((t) => t.completed);
  const scheduled = regular.length + recurring.length + counted.length;
  const completed = regularDone.length + recurringDone.length;

  let bestDay = null;
  let bestDayCount = 0;
  const perDay = new Map();
  for (const { date } of [...regularDone, ...recurringDone]) perDay.set(date, (perDay.get(date) || 0) + 1);
  for (const [date, count] of perDay) if (count > bestDayCount) [bestDay, bestDayCount] = [date, count];

  const tags = {};
  for (const t of [...regular, ...counted]) {
    for (const tag of tagsIn(t.title)) {
      tags[tag] ??= { total: 0, completed: 0 };
      tags[tag].total += 1;
      if (t.completed) tags[tag].completed += 1;
    }
  }

  return {
    scheduled,
    completed,
    completionRate: scheduled > 0 ? Math.round((completed / scheduled) * 100) : 0,
    recurringScheduled: recurring.length,
    recurringCompleted: recurringDone.length,
    timeSpent: total(regularDone, (t) => t.duration) + total(recurringDone, (t) => t.duration),
    timePlanned: total(regular, (t) => t.duration) + total(recurring, (t) => t.duration) + total(counted, (t) => t.duration),
    focusMinutes: total(regularDone, (t) => t.focusMinutes)
      + total(unscheduledTasks.filter((t) => t.completed && t.completedAt && t.completedAt >= first && t.completedAt <= `${last}T99`), (t) => t.focusMinutes),
    bestDay,
    bestDayCount,
    incomplete: [
      ...regular.filter((t) => !t.completed).map((t) => ({ ...t, isRecurring: false })),
      ...recurring.filter((row) => row.state === 'open'),
    ].sort((a, b) => a.date.localeCompare(b.date)),
    missed: [...missedInWeek, ...skips.filter((row) => row.state === 'missed')].sort(byDay),
    tagBreakdown: Object.entries(tags).map(([tag, s]) => ({ tag, ...s })).sort((a, b) => b.total - a.total).slice(0, 8),
    // Planned in the week and on no list any more: a frame's use adds them.
    offDay: [...counted, ...skips].filter((row) => !row.isAllDay && row.startTime),
  };
}

/** What the AI texts are told of a miss: what, when, and the user's own why. */
export const missForAi = (row, title) => ({
  title,
  date: row.date,
  time: row.isAllDay ? null : row.startTime || null,
  recurring: row.isRecurring === true || row.missedKind === 'occurrence',
  reason: String(row.missedReason || '').replace(/\s+/g, ' ').trim(),
});
