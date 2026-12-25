import { describe, it, expect } from 'vitest';
import i18next from 'i18next';
import en from '../../public/locales/en/translation.json';
import { pastWeekStats } from './pastWeekStats.js';
import { buildProductivityReport, productivityReportMarkdown, reportDates } from './productivityReport.js';

// Thursday 24 December 2026.
const TODAY = new Date(2026, 11, 24, 10, 0);
const TODAY_STR = '2026-12-24';

const i18n = i18next.createInstance();
i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } }, initImmediate: false, interpolation: { escapeValue: false } });
const text = {
  t: i18n.t.bind(i18n),
  formatDay: (date) => `DAY ${date}`,
  formatRange: (start, end) => `${start} to ${end}`,
  formatMinutes: (minutes) => `${minutes}m`,
};

const build = (input, period = 'past7') => buildProductivityReport({
  dates: reportDates(period, { today: TODAY, weekStartDay: 1 }),
  todayStr: TODAY_STR,
  nowMinutes: 10 * 60,
  ...input,
});
const day = (report, date) => report.days.find((d) => d.date === date);

describe('reportDates', () => {
  it('past 7 days is the review\'s own window, ending today', () => {
    const dates = reportDates('past7', { today: TODAY });
    expect(dates).toHaveLength(7);
    expect(dates[0]).toBe('2026-12-18');
    expect(dates[6]).toBe(TODAY_STR);
  });

  // MUTATION: run this week to its seventh day and Friday's plans are listed
  // as not completed on Thursday.
  it('this week starts on the user\'s first day and stops at today', () => {
    expect(reportDates('thisWeek', { today: TODAY, weekStartDay: 1 })).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    expect(reportDates('thisWeek', { today: TODAY, weekStartDay: 0 })[0]).toBe('2026-12-20');
    expect(reportDates('thisWeek', { today: TODAY, weekStartDay: 4 })).toEqual([TODAY_STR]);
  });

  it('last week is the seven days before this week', () => {
    const dates = reportDates('lastWeek', { today: TODAY, weekStartDay: 1 });
    expect(dates).toHaveLength(7);
    expect(dates[0]).toBe('2026-12-14');
    expect(dates[6]).toBe('2026-12-20');
  });
});

describe('buildProductivityReport', () => {
  const tasks = [
    { id: 1, title: 'Write the brief', date: '2026-12-22', startTime: '14:00', duration: 60, completed: true, projectId: 'p1', focusMinutes: 25 },
    { id: 2, title: 'Call the supplier', date: '2026-12-22', startTime: '09:00', duration: 30, completed: true },
    { id: 3, title: 'Review the budget', date: '2026-12-23', startTime: '11:00', duration: 45, completed: false },
    { id: 4, title: 'Team meeting', date: '2026-12-22', startTime: '10:00', duration: 60, imported: true },
    { id: 5, title: 'Old work', date: '2026-12-10', startTime: '10:00', duration: 60, completed: true },
    { id: 6, title: 'Later today', date: TODAY_STR, startTime: '15:00', duration: 30, completed: false },
    { id: 7, title: 'Earlier today', date: TODAY_STR, startTime: '08:00', duration: 30, completed: false },
  ];
  const projects = [{ id: 'p1', title: 'Launch' }];

  it('lists each task on its planned day, done and not, in the day\'s order', () => {
    const report = build({ tasks, projects });
    expect(day(report, '2026-12-22').done.map((r) => r.title)).toEqual(['Call the supplier', 'Write the brief']);
    expect(day(report, '2026-12-22').done[1]).toMatchObject({ project: 'Launch', minutes: 60 });
    expect(day(report, '2026-12-23').open.map((r) => r.title)).toEqual(['Review the budget']);
  });

  // The review's rules: a calendar event is no task, a day outside the period
  // is not in it, and a task of today that has not started is not missed.
  it('leaves out calendar events, other days and what has not started yet', () => {
    const report = build({ tasks, projects });
    const titles = report.days.flatMap((d) => [...d.done, ...d.open]).map((r) => r.title);
    expect(titles).not.toContain('Team meeting');
    expect(titles).not.toContain('Old work');
    expect(titles).not.toContain('Later today');
    expect(day(report, TODAY_STR).open.map((r) => r.title)).toEqual(['Earlier today']);
  });

  it('totals what the review totals', () => {
    expect(build({ tasks, projects }).totals).toEqual({
      scheduled: 4, scheduledDone: 2, rate: 50, extraDone: 0, minutesDone: 90, focusMinutes: 25,
    });
  });

  it('counts a recurring task once per occurrence, as that day\'s occurrence read', () => {
    const recurringTasks = [{
      id: 'r1', title: 'Standup', startTime: '09:00', duration: 15,
      recurrence: { type: 'daily', startDate: '2026-12-21' },
      completedDates: ['2026-12-21', '2026-12-22'],
      exceptions: { '2026-12-22': { title: 'Standup (long)', duration: 30 } },
    }];
    const report = build({ recurringTasks });
    expect(day(report, '2026-12-21').done.map((r) => r.title)).toEqual(['Standup']);
    expect(day(report, '2026-12-22').done[0]).toMatchObject({ title: 'Standup (long)', minutes: 30 });
    expect(day(report, '2026-12-23').open.map((r) => r.title)).toEqual(['Standup']);
    expect(day(report, '2026-12-20').done).toEqual([]);
    expect(report.totals).toMatchObject({ scheduled: 4, scheduledDone: 2, minutesDone: 45 });
  });

  // MUTATION: count these with the scheduled ones and the report's "done of
  // scheduled" no longer equals the review's.
  it('lists a completed Inbox task on the day it was completed, counted apart', () => {
    const unscheduledTasks = [
      { id: 'u1', title: 'Renew the licence', completed: true, completedAt: '2026-12-23T16:20:00-07:00', duration: 30, focusMinutes: 10 },
      { id: 'u2', title: 'Still open', completed: false },
      { id: 'u3', title: 'Done long ago', completed: true, completedAt: '2026-11-02T09:00:00-07:00' },
    ];
    const report = build({ tasks: [tasks[2]], unscheduledTasks });
    // After the day's scheduled rows, and with no time claimed for it.
    expect(day(report, '2026-12-23').done).toMatchObject([{ title: 'Renew the licence', minutes: 0 }]);
    expect(report.totals).toMatchObject({ scheduled: 1, scheduledDone: 0, extraDone: 1, minutesDone: 0, focusMinutes: 10 });
  });

  it('names no project it was not given', () => {
    expect(day(build({ tasks, projects: [] }), '2026-12-22').done[1].project).toBeNull();
  });
});

describe('productivityReportMarkdown', () => {
  it('writes the period, the totals and the tasks as Markdown', () => {
    const report = build({
      tasks: [
        { id: 1, title: 'Write the brief', date: '2026-12-22', startTime: '14:00', duration: 60, completed: true, projectId: 'p1', focusMinutes: 25 },
        { id: 3, title: 'Review the budget', date: '2026-12-23', startTime: '11:00', duration: 45, completed: false },
      ],
      projects: [{ id: 'p1', title: 'Launch' }],
    });
    expect(productivityReportMarkdown(report, text)).toBe([
      '# Productivity report',
      '',
      '**2026-12-18 to 2026-12-24**',
      '',
      '## Summary',
      '',
      '- Scheduled tasks done: 1 of 2 (50%)',
      '- Time on completed tasks: 60m',
      '- Focus time: 25m',
      '',
      '## Completed',
      '',
      '### DAY 2026-12-22',
      '',
      '- [x] Write the brief (Launch) · 60m',
      '',
      '## Not completed',
      '',
      '### DAY 2026-12-23',
      '',
      '- [ ] Review the budget · 45m',
      '',
    ].join('\n'));
  });

  it('says when a section has nothing, and leaves out the lines with nothing to say', () => {
    const md = productivityReportMarkdown(build({}), text);
    expect(md).toContain('## Completed\n\nNone.');
    expect(md).toContain('## Not completed\n\nNone.');
    expect(md).not.toContain('Focus time');
    expect(md).not.toContain('Also completed');
  });

  // MUTATION: write the title as it is and "*urgent*" becomes emphasis, and a
  // line break in a title ends its list item.
  it('keeps a title one line of plain text', () => {
    const report = build({ tasks: [
      { id: 1, title: 'Ship *v2* [[Release notes]]\nnow', date: '2026-12-22', startTime: '09:00', completed: true },
    ] });
    const line = productivityReportMarkdown(report, text).split('\n').find((l) => l.startsWith('- [x]'));
    expect(line).toContain('Ship \\*v2\\*');
    expect(line).toContain('now');
    expect(line).not.toContain('[[');
  });
});

// MUTATION: leave either kind out and logging a miss raises the rate; write
// the reason and "overslept" goes to the user's manager.
describe('what was missed', () => {
  const at = '2026-12-23T09:00:00.000Z';
  const series = {
    id: 'run', title: 'Morning run', startTime: '07:00', duration: 30, recurrence: { type: 'daily', startDate: '2026-12-22', endDate: '2026-12-23' }, completedDates: ['2026-12-22'],
    exceptions: { '2026-12-23': { skipped: true, skip: { at, plan: { startTime: '07:00', duration: 30, isAllDay: false }, reason: 'overslept' } } },
  };
  const missedOneOffs = [
    { id: 'missed-a', title: 'Call the bank', date: '2026-12-23', startTime: '14:00', duration: 15, missed: true, missedKind: 'task', missedReason: 'no time' },
    { id: 'missed-b', title: 'File the form', date: '2026-12-23', isAllDay: true, fromInbox: true, missed: true, missedKind: 'task', missedReason: '' },
  ];

  it('is counted and listed as not completed, with no reason', () => {
    const report = build({ recurringTasks: [series], missedOneOffs });
    expect(report.totals).toMatchObject({ scheduled: 3, scheduledDone: 1, rate: 33 });
    expect(day(report, '2026-12-23').open.map((row) => row.title)).toEqual(['Morning run', 'Call the bank']);
    expect(productivityReportMarkdown(report, text)).not.toMatch(/overslept|no time/);
  });

  it('agrees with the Weekly Review\'s own figures', () => {
    const past = pastWeekStats({ recurringTasks: [series], missedOneOffs, dates: reportDates('past7', { today: TODAY }), todayStr: TODAY_STR, nowMinutes: 600 });
    const { totals } = build({ recurringTasks: [series], missedOneOffs });
    expect([past.scheduled, past.completed, past.completionRate]).toEqual([totals.scheduled, totals.scheduledDone, totals.rate]);
  });
});
