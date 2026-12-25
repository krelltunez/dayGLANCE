import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import en from '../public/locales/en/translation.json';
import { missedRowsReader } from '@glance-apps/jobo-core/src/missedRows.js';
import { skipOccurrence } from './jobo/skipOccurrence.js';
import { buildLauncherSnapshot, launcherSnapshotFingerprint, DEVICE_EVENT_WINDOW } from './utils/launcherSnapshot.js';
import { buildStreamDeckState } from './utils/streamDeckPayload.js';
import { fitTrmnlPayload, gatherTrmnlData, payloadBytes } from './trmnl.js';

// What was missed, as the clients released on their own get it (#2261,
// docs/missed-tasks-log.md, "One rule for every surface"). An older launcher,
// Stream Deck or plugin must not take a miss for a task to do, so it goes in a
// list of its own; and the reason never leaves the app this way. The Obsidian
// sidebar's half is dayglance-obsidian-plugin/test/missedTasks.test.ts.

const TODAY = '2026-11-07';
const YESTERDAY = '2026-11-06';
const STAMP = `${TODAY}T20:00:00.000Z`;
const at = (hhmm) => new Date(`${TODAY}T${hhmm}:00`);
const task = (id, startTime, over = {}) => ({ id, title: id, date: TODAY, startTime, duration: 60, color: 'bg-blue-500', completed: false, ...over });
const miss = (taskId, startTime, over = {}) => ({
  taskId, date: TODAY, title: `${taskId} [[Note]]`, color: 'bg-red-500', projectId: null, reason: 'SECRET',
  plan: { startTime, duration: 30, isAllDay: !startTime }, at: STAMP, updatedAt: STAMP, ...over,
});
const series = (id, over = {}) => skipOccurrence({
  id, title: id, startTime: '10:00', duration: 45, color: 'bg-green-500', completedDates: [], exceptions: {},
  recurrence: { type: 'daily', interval: 1, startDate: '2026-11-01' }, ...over,
}, TODAY, { at: STAMP, reason: 'SECRET' });
const reader = (misses = [], recurringTasks = [], tasks = []) => missedRowsReader({
  missedTasks: Object.fromEntries(misses.map((m) => [`${m.taskId}|${m.date}`, m])), tasks, recurringTasks, cutoff: '2026-01-01',
});

let t;
beforeAll(async () => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
  t = i18n.t.bind(i18n);
});
afterEach(() => vi.useRealTimers());

describe('the Stream Deck', () => {
  const tasks = [task('report', '12:00'), task('done', '08:00', { completed: true })];
  const build = (missedRowsOf) => buildStreamDeckState({
    currentTime: at('10:05'), todayAgenda: [], todayHGSessions: [], tasks, unscheduledTasks: [], expandedRecurringTasks: [], missedRowsOf,
  });
  const rowsOf = reader([miss('plants', '09:00'), miss('errand', null, { fromInbox: true }), miss('old', '09:00', { date: YESTERDAY })], [series('run')]);

  it("gets today's in a list of their own, and only today's", () => {
    const { payload } = build(rowsOf);
    expect(payload.missedTasks.map((m) => [m.title, m.startTime, m.duration, m.isAllDay])).toEqual([
      ['errand', null, 30, true], ['plants', '09:00', 30, false], ['run', '10:00', 45, false],
    ]);
    expect(payload.missedTasks[1].colorHex).toBe('#ef4444');
    expect(JSON.stringify(payload)).not.toContain('SECRET');
  });

  it('what an older plugin reads is unchanged but for the total, which holds them as planned and not done', () => {
    const { payload: { missedTasks: _m, today, ...rest }, badgeCount } = build(rowsOf);
    const { payload: { missedTasks: none, today: before, ...restBefore }, badgeCount: badgeBefore } = build();
    expect(none).toEqual([]);
    expect(rest).toEqual(restBefore);
    expect(badgeCount).toBe(badgeBefore);
    // The errand was an Inbox task, and the day counts none.
    expect([before, today].map((d) => [d.completed, d.total])).toEqual([[1, 2], [1, 4]]);
  });
});

describe('the launcher', () => {
  const build = (over) => buildLauncherSnapshot({
    now: at('10:05'), todayStr: TODAY, timezone: 'UTC', updatedAt: 1, goalsProjectsEnabled: true, tasks: [task('report', '12:00')],
    frameInstancesForDate: () => [{ frameId: 'f', start: '09:00', end: '13:00', label: 'Work', color: 'bg-blue-500' }], ...over,
  });

  it('gets them in a collection of their own over the days its month grid draws', () => {
    const far = '2026-08-01';
    const { missed } = build({ missedRowsOf: reader([miss('plants', '09:00'), miss('errand', null), miss('old', '07:00', { date: YESTERDAY }), miss('far', '07:00', { date: far })], [series('run')]) });
    expect(missed.map((m) => [m.id, m.date, m.startTime, m.duration, m.isAllDay])).toEqual([
      [`missed-old|${YESTERDAY}`, YESTERDAY, '07:00', 30, false],
      [`missed-errand|${TODAY}`, TODAY, null, 30, true],
      [`missed-plants|${TODAY}`, TODAY, '09:00', 30, false],
      [`missed-recurring-run-${TODAY}`, TODAY, '10:00', 45, false],
    ]);
    expect(DEVICE_EVENT_WINDOW.daysBefore).toBeGreaterThanOrEqual(37);
    expect(Object.keys(missed[1]).sort()).toEqual(['colorHex', 'date', 'duration', 'id', 'isAllDay', 'projectId', 'startTime', 'title']);
    expect(JSON.stringify(missed)).not.toContain('SECRET');
  });

  it('nothing else in the snapshot moves: no task row, no taken time', () => {
    const { missed: _a, ...withThem } = build({ missedRowsOf: reader([miss('plants', '09:00')], [series('run')]) });
    const { missed: none, ...without } = build();
    expect(none).toEqual([]);
    expect(withThem).toEqual(without);
  });

  it("leaves out an occurrence of a repeating project the calendar does not draw task by task", () => {
    const project = { id: 'herbs', title: 'Herbs', status: 'active', recurrence: { type: 'daily', interval: 1, startDate: '2026-11-01' } };
    const herbs = series('water', { projectId: 'herbs', isAllDay: true, startTime: null });
    const ids = (seriesOnCalendar) => build({ projects: [{ ...project, seriesOnCalendar }], missedRowsOf: reader([], [herbs]) }).missed.length;
    expect([ids(undefined), ids('summary'), ids('hidden')]).toEqual([1, 0, 0]);
  });

  it('one logged is a change to push', () => {
    expect(launcherSnapshotFingerprint(build({ missedRowsOf: reader([miss('plants', '09:00')]) }))).not.toBe(launcherSnapshotFingerprint(build()));
  });
});

describe('TRMNL', () => {
  const tasks = [task('done', '08:00', { completed: true }), task('report', '12:00')];
  const gather = (missed, over = {}) => {
    vi.useFakeTimers(); vi.setSystemTime(at('08:30'));
    return gatherTrmnlData({ tasks, selectedDate: TODAY, use24HourClock: true, t, language: 'en', missed, ...over });
  };
  const rows = () => reader([miss('plants', '09:00'), miss('errand', null, { fromInbox: true })])(TODAY);

  it('lists each at its planned time, its title saying so', () => {
    const data = gather(rows());
    expect(data.schedule.map((r) => [r.time, r.title, r.missed, r.done, r.allDay])).toEqual([
      ['', 'Missed: errand', true, false, true], ['08:00', 'done', undefined, true, false],
      ['09:00', 'Missed: plants', true, false, false], ['12:00', 'report', undefined, false, false],
    ]);
    expect(JSON.stringify(data)).not.toContain('SECRET');
  });

  it('counts it as planned and not done, never as overdue or next', () => {
    const before = gather([]);
    const data = gather(rows());
    expect([before.total, before.completed, before.pct]).toEqual([2, 1, 50]);
    expect([data.total, data.completed, data.pct]).toEqual([3, 1, 33]);
    expect(data.time_planned).not.toBe(before.time_planned);
    expect(data.next_task.title).toBe('report');
    expect(data.upcoming).toEqual(before.upcoming);
    vi.setSystemTime(at('11:00'));
    expect(gatherTrmnlData({ tasks, selectedDate: TODAY, use24HourClock: true, t, language: 'en', missed: rows() }).overdue).toBe(0);
  });

  it('spends their rows first on a day that does not fit', () => {
    const data = gather(rows());
    const titles = (cut) => fitTrmnlPayload(data, cut).schedule.map((r) => r.title);
    expect(titles(payloadBytes(data) - 1)).toEqual(['done', 'Missed: plants', 'report']);
    const twoLess = payloadBytes({ ...data, schedule: data.schedule.filter((r) => !r.missed) });
    expect(titles(twoLess)).toEqual(['done', 'report']);
    expect(titles(twoLess - 1)).toEqual(['report']);
  });
});
