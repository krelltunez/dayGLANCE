// The Weekly Review's productivity report: the period's tasks by name, as
// Markdown to paste into a work report. No AI and nothing sent anywhere: it
// is the review's own figures written out, with the tasks they count.
//
// The rules are the review's (WeeklyReviewModal.jsx), so the two agree:
//   - a scheduled task counts on the day it is planned for, calendar events
//     (imported) never, and a task of today that has not started yet is
//     neither done nor missed;
//   - a recurring task counts once per occurrence in the period;
//   - an Inbox or project task that was never scheduled has no planned day,
//     so it is listed, when completed, on the day it was completed, and
//     counted apart from "done of scheduled";
//   - what was missed (a one-off task logged as missed, a skipped occurrence)
//     was planned and not done, so it is counted and listed as not completed,
//     like any other. Never with its reason: that is the user's own note, and
//     this text is written to be handed to someone else.
// A day after today is never in a period: what is planned is not unfinished.

import { shiftDateStr } from '@glance-apps/agenda-core';
import { getOccurrencesInRange } from './recurrenceEngine.js';
import { recurringTaskInstance } from './expandRecurringTasks.js';
import { dateToString, stripWikilinks } from './taskUtils.js';
import { countedMisses } from './pastWeekStats.js';
import { skippedOccurrences } from '../jobo/skipOccurrence.js';

export const REPORT_PERIODS = ['past7', 'thisWeek', 'lastWeek'];

/**
 * The dates a period covers, oldest first, none after today.
 * @param period       'past7' (the review's own seven days) | 'thisWeek' | 'lastWeek'
 * @param opts.today        Date (local)
 * @param opts.weekStartDay 0 (Sunday) … 6
 */
export function reportDates(period, { today = new Date(), weekStartDay = 0 } = {}) {
  const todayStr = dateToString(today);
  const run = (start, length) => Array.from({ length }, (_, i) => shiftDateStr(start, i));
  if (period === 'past7') return run(shiftDateStr(todayStr, -6), 7);
  const sinceWeekStart = (new Date(todayStr + 'T12:00:00').getDay() - weekStartDay + 7) % 7;
  const weekStart = shiftDateStr(todayStr, -sinceWeekStart);
  if (period === 'lastWeek') return run(shiftDateStr(weekStart, -7), 7);
  return run(weekStart, sinceWeekStart + 1);
}

const minutesOf = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

// One line of a title: a line break would end the list item it is written in.
const oneLine = (title) => stripWikilinks(String(title || '')).replace(/\s+/g, ' ').trim();

/**
 * @param input.tasks, recurringTasks, unscheduledTasks  the user's own (already scoped)
 * @param input.missedOneOffs  jobo-core's missedOneOffRows, already the user's
 * @param input.joboRecords    the ledger, as the review reads it
 * @param input.projects   for the project's name beside a task; [] names none
 * @param input.dates      from reportDates
 * @param input.todayStr   'YYYY-MM-DD'
 * @param input.nowMinutes minutes since midnight, for today's tasks not started yet
 * @returns {{ dates, days: Array<{date, done, open}>, totals }}
 */
export function buildProductivityReport({
  tasks = [], recurringTasks = [], unscheduledTasks = [], missedOneOffs = [], joboRecords, projects = [], dates = [], todayStr, nowMinutes = 0,
}) {
  const inPeriod = new Set(dates);
  const projectName = new Map(projects.map((p) => [String(p.id), p.title || p.name || '']));
  const days = new Map(dates.map((date) => [date, { date, done: [], open: [] }]));
  const notStarted = (date, row) => {
    if (date !== todayStr || row.isAllDay) return false;
    const start = minutesOf(row.startTime);
    return start !== null && start > nowMinutes;
  };
  const item = (row, extra = {}) => ({
    title: oneLine(row.title),
    project: row.projectId != null ? (projectName.get(String(row.projectId)) || null) : null,
    minutes: row.duration || 0,
    sort: row.isAllDay ? -1 : (minutesOf(row.startTime) ?? -1),
    ...extra,
  });

  let scheduled = 0;
  let scheduledDone = 0;
  let minutesDone = 0;
  let focusMinutes = 0;
  const place = (date, row) => {
    scheduled++;
    if (row.completed) {
      scheduledDone++;
      minutesDone += row.duration || 0;
      days.get(date).done.push(item(row));
    } else {
      days.get(date).open.push(item(row));
    }
  };

  for (const task of tasks) {
    if (task.imported || !inPeriod.has(task.date) || notStarted(task.date, task)) continue;
    place(task.date, task);
    if (task.completed) focusMinutes += task.focusMinutes || 0;
  }

  if (dates.length) {
    for (const template of recurringTasks) {
      for (const date of getOccurrencesInRange(template, dates[0], dates[dates.length - 1])) {
        if (!inPeriod.has(date)) continue;
        // The occurrence as the user saw it: that date's exception over the series.
        const occurrence = recurringTaskInstance(template, date);
        if (notStarted(date, occurrence)) continue;
        place(date, occurrence);
      }
    }
  }

  // Gone from the lists and hidden by the engine, and still planned.
  for (const row of countedMisses(missedOneOffs)) if (inPeriod.has(row.date)) place(row.date, row);
  for (const date of dates) {
    for (const row of skippedOccurrences(recurringTasks, date, { records: joboRecords ?? [] })) place(date, row);
  }

  let extraDone = 0;
  for (const task of unscheduledTasks) {
    const date = task.completed && typeof task.completedAt === 'string' ? task.completedAt.slice(0, 10) : null;
    if (!date || !inPeriod.has(date)) continue;
    extraDone++;
    focusMinutes += task.focusMinutes || 0;
    // Its length is an estimate that was never put on a day: not time spent.
    days.get(date).done.push(item(task, { minutes: 0, sort: 24 * 60 }));
  }

  const ordered = [...days.values()].map((day) => ({
    date: day.date,
    done: day.done.sort((a, b) => a.sort - b.sort),
    open: day.open.sort((a, b) => a.sort - b.sort),
  }));
  return {
    dates,
    days: ordered,
    totals: {
      scheduled,
      scheduledDone,
      rate: scheduled > 0 ? Math.round((scheduledDone / scheduled) * 100) : 0,
      extraDone,
      minutesDone,
      focusMinutes,
    },
  };
}

// A title is the user's text and is written as it is, but for the characters
// that would start Markdown of their own inside a list item.
const escapeTitle = (text) => text.replace(/([\\`*_[\]<>|])/g, '\\$1');

/**
 * The report as Markdown.
 * @param text.t             the app's translator
 * @param text.formatDay     'YYYY-MM-DD' → "Thursday, Dec 24"
 * @param text.formatRange   (start, end) → "Dec 18 – Dec 24, 2026"
 * @param text.formatMinutes minutes → "1h 30m"
 */
export function productivityReportMarkdown(report, { t, formatDay, formatRange, formatMinutes }) {
  const { dates, days, totals } = report;
  const lines = [`# ${t('weeklyReview.report.title')}`, ''];
  if (dates.length) lines.push(`**${formatRange(dates[0], dates[dates.length - 1])}**`, '');

  lines.push(`## ${t('weeklyReview.report.summary')}`, '');
  lines.push(`- ${t('weeklyReview.report.scheduledDone', { done: totals.scheduledDone, total: totals.scheduled, rate: totals.rate })}`);
  if (totals.extraDone > 0) lines.push(`- ${t('weeklyReview.report.extraDone', { count: totals.extraDone })}`);
  lines.push(`- ${t('weeklyReview.report.timeSpent', { time: formatMinutes(totals.minutesDone) })}`);
  if (totals.focusMinutes > 0) lines.push(`- ${t('weeklyReview.report.focusTime', { time: formatMinutes(totals.focusMinutes) })}`);
  lines.push('');

  const section = (heading, key, box) => {
    lines.push(`## ${heading}`, '');
    const withRows = days.filter((day) => day[key].length);
    if (!withRows.length) {
      lines.push(t('weeklyReview.report.none'), '');
      return;
    }
    for (const day of withRows) {
      lines.push(`### ${formatDay(day.date)}`, '');
      for (const row of day[key]) {
        let line = `- [${box}] ${escapeTitle(row.title)}`;
        if (row.project) line += ` (${escapeTitle(oneLine(row.project))})`;
        if (row.minutes > 0) line += ` · ${formatMinutes(row.minutes)}`;
        lines.push(line);
      }
      lines.push('');
    }
  };
  section(t('weeklyReview.report.completed'), 'done', 'x');
  section(t('weeklyReview.report.notCompleted'), 'open', ' ');

  return lines.join('\n').trimEnd() + '\n';
}
