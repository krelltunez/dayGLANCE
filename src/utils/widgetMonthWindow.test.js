import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  buildWidgetMonthWindow, buildMonthDay, monthWindowStart, monthWindowDates, resolveMonthWindow,
  WIDGET_MONTH_WINDOW_DAYS, WIDGET_MONTH_PAYLOAD_DAYS, WIDGET_ROUTINE_HEX,
  WIDGET_AGENDA_MAX_ROWS, WIDGET_AGENDA_MAX_TITLE, WIDGET_DO_NEUTRAL_HEX,
} from './widgetMonthWindow.js';
import { buildPastDayIndex, pastDayDisplay } from '../jobo/pastDay.js';
import { createDoRecord } from '../jobo/core.js';
import { WIDGET_PROJECTION_DAYS, WIDGET_SNAPSHOT_CAP_BYTES, WIDGET_SNAPSHOT_WARN_BYTES, guardSnapshotSize } from './widgetDayProjection.js';
import { computeRecurringExpansionRange } from './recurringExpansionRange.js';
import { expandRecurringTasks } from './expandRecurringTasks.js';
import { evaluateSnapshotPush } from './widgetSnapshotDedupe.js';
import { buildLiveWidgetSnapshot, liveFixtureTasks } from './widgetSnapshotFixture.js';
import { dateToString } from './taskUtils.js';

// Pinned zone: the payload window below crosses the 1 Nov 2026 DST change.
let prevTZ;
beforeAll(() => { prevTZ = process.env.TZ; process.env.TZ = 'America/Denver'; });
afterAll(() => { if (prevTZ === undefined) delete process.env.TZ; else process.env.TZ = prevTZ; });

const d = (y, m, day) => new Date(y, m - 1, day, 12);
const plus = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n, 12);
const WED = d(2026, 9, 23); // Wednesday
const str = (date) => dateToString(date);

const task = (over) => ({
  id: 't', title: 'Secret title #tag', color: 'bg-blue-500', startTime: '09:00', duration: 60,
  tags: ['tag'], completed: false, notes: 'private', projectId: 'p1', ...over,
});

const groupByDate = (list) => {
  const map = {};
  for (const t of list) (map[t.date] ||= []).push(t);
  return map;
};

/**
 * The app's path, minus React: range → expansion → per-date map → window.
 * `parkedOn` is where the user has navigated; the anchors must not care.
 */
function pipeline({ today, weekStartDay = 0, tasks = [], recurring = [], parkedOn = today, routinesForDate }) {
  const { rangeStart, rangeEnd } = computeRecurringExpansionRange({
    visibleDates: [parkedOn], selectedDate: parkedOn, schedDaysShown: 1, today, weekStartDay,
  });
  const instances = expandRecurringTasks(recurring, { rangeStart, rangeEnd, today: str(today) });
  const byDate = groupByDate([...tasks, ...instances]);
  return buildWidgetMonthWindow({
    today, weekStartDay, tasksForDate: (date) => byDate[str(date)] || [], routinesForDate,
  });
}

describe('window boundaries', () => {
  it.each([
    // [today, weekStartDay, expected first day]
    [WED, 0, '2026-09-20'],                // mid-week, Sunday weeks
    [WED, 1, '2026-09-21'],                // mid-week, Monday weeks
    [d(2026, 9, 20), 0, '2026-09-20'],     // today IS the first day of the week
    [d(2026, 9, 26), 0, '2026-09-20'],     // today is the LAST day of the week
    [d(2026, 9, 20), 1, '2026-09-14'],     // Sunday with Monday weeks: previous Monday
    [d(2026, 10, 1), 0, '2026-09-27'],     // week straddles a month boundary
    [d(2027, 1, 1), 1, '2026-12-28'],      // and a year boundary
  ])('today %s, weekStart %i → from %s', (today, weekStartDay, from) => {
    const w = buildWidgetMonthWindow({ today, weekStartDay });
    expect(w.from).toBe(from);
    expect(w.weekStart).toBe(weekStartDay);
    expect(w.days[0].date).toBe(from);
    expect(w.days).toHaveLength(WIDGET_MONTH_PAYLOAD_DAYS);
    // The 42-day grid contains today, in its first row.
    const idx = w.days.findIndex(x => x.date === str(today));
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(7);
  });

  it('is 42 grid days plus a 7-day tail, contiguous across the DST change', () => {
    expect(WIDGET_MONTH_WINDOW_DAYS).toBe(42);
    expect(WIDGET_MONTH_PAYLOAD_DAYS).toBe(49);
    const dates = monthWindowDates(WED, 0).map(str);
    expect(dates[0]).toBe('2026-09-20');
    expect(dates[41]).toBe('2026-10-31');
    expect(dates[48]).toBe('2026-11-07');
    expect(dates).toContain('2026-11-01'); // DST ends in Denver
    for (let i = 1; i < dates.length; i++) {
      const gap = (new Date(dates[i] + 'T12:00:00') - new Date(dates[i - 1] + 'T12:00:00')) / 86400000;
      expect(Math.round(gap), `${dates[i - 1]} → ${dates[i]}`).toBe(1);
    }
  });

  it('every grid starts on the configured weekday', () => {
    for (let i = 0; i < 14; i++) {
      for (const ws of [0, 1]) {
        expect(monthWindowStart(plus(WED, i), ws).getDay()).toBe(ws);
      }
    }
  });
});

describe('what a day carries', () => {
  const DAY = '2026-09-24';
  const build = (over = {}) => buildMonthDay({ dateStr: DAY, ...over });

  it('bars are {s, d, c} only; the agenda adds a cleaned title — never ids, tags, notes or projects', () => {
    const day = build({ dayTasks: [task({ date: DAY })] });
    expect(day).toEqual({
      date: DAY, bars: [{ s: 540, d: 60, c: '#3b82f6' }], allDay: [], deadlines: [],
      agenda: [{ t: 'Secret title', s: 540, d: 60, c: '#3b82f6' }], agendaMore: 0,
    });
    expect(JSON.stringify(day)).not.toMatch(/private|#tag|p1|"id"/);
  });

  it('bars are in start order and colors are resolved hex, native calendar color first', () => {
    const day = build({ dayTasks: [
      task({ startTime: '14:30', duration: 30, color: 'bg-rose-500' }),
      task({ startTime: '07:05', duration: 25, color: '#123456' }),
      task({ startTime: '11:00', duration: 45, color: 'bg-rose-500', nativeCalendarColor: '#abcdef' }),
    ] });
    expect(day.bars.map(b => b.s)).toEqual([425, 660, 870]);
    expect(day.bars.map(b => b.c)).toEqual(['#123456', '#abcdef', '#f43f5e']);
  });

  it('keeps completed blocks (shape of the day), drops examples, untimed and zero-length ones', () => {
    const day = build({ dayTasks: [
      task({ id: 'done', completed: true }),
      task({ id: 'ex', isExample: true, startTime: '10:00' }),
      task({ id: 'untimed', startTime: '' }),
      task({ id: 'zero', startTime: '12:00', duration: 0 }),
    ] });
    expect(day.bars).toEqual([{ s: 540, d: 60, c: '#3b82f6' }]);
  });

  it('all-day items and deadlines are per-day color lists, never bars', () => {
    const day = build({
      dayTasks: [
        task({ isAllDay: true, startTime: '', duration: 0, color: 'bg-amber-500' }),
        task({ isAllDay: true, startTime: '09:00', duration: 60, color: 'bg-green-500' }), // all-day wins over a stale time
        task({ isAllDay: true, completed: true, color: 'bg-red-500' }),
      ],
      deadlineTasks: [{ color: 'bg-red-500' }, { color: 'bg-red-500', completed: true }],
    });
    expect(day.bars).toEqual([]);
    expect(day.allDay).toEqual(['#f59e0b', '#22c55e']);
    expect(day.deadlines).toEqual(['#ef4444']);
  });

  it('a block past midnight is clipped, and its remainder opens the next day', () => {
    const late = task({ startTime: '23:00', duration: 150, color: 'bg-indigo-500' });
    expect(build({ dayTasks: [late] }).bars).toEqual([{ s: 1380, d: 60, c: '#6366f1' }]);
    expect(build({ prevDayTasks: [late] }).bars).toEqual([{ s: 0, d: 90, c: '#6366f1' }]);
  });

  it('carries into the FIRST day of the window from the day before it', () => {
    const byDate = { '2026-09-19': [task({ startTime: '22:00', duration: 180 })] };
    const w = buildWidgetMonthWindow({ today: WED, tasksForDate: (date) => byDate[str(date)] || [] });
    expect(w.days[0].bars).toEqual([{ s: 0, d: 60, c: '#3b82f6' }]);
  });

  it('routines are bars on the day the caller supplies them for, in the routine color, marked as routines', () => {
    const routine = { id: 'r', name: 'Stretch', startTime: '07:00', duration: 15 };
    const w = buildWidgetMonthWindow({
      today: WED,
      routinesForDate: (ds) => (ds === str(WED) ? [routine, { id: 'u', name: 'Unplaced' }] : []),
    });
    const withBars = w.days.filter(x => x.bars.length);
    expect(withBars.map(x => x.date)).toEqual([str(WED)]);
    expect(withBars[0].bars).toEqual([{ s: 420, d: 15, c: WIDGET_ROUTINE_HEX, k: 'r' }]);
  });
});

describe('lanes (the app month cell\'s packing)', () => {
  const DAY = '2026-09-24';
  const build = (over = {}) => buildMonthDay({ dateStr: DAY, ...over });
  const at = (startTime, duration, color = 'bg-blue-500') => task({ startTime, duration, color });

  it('puts overlapping bars side by side, and leaves a bar alone in its time as it was', () => {
    const day = build({ dayTasks: [at('09:00', 60), at('09:30', 60, 'bg-rose-500'), at('14:00', 30)] });
    expect(day.bars).toEqual([
      { s: 540, d: 60, c: '#3b82f6', n: 2 },
      { s: 570, d: 60, c: '#f43f5e', l: 1, n: 2 },
      { s: 840, d: 30, c: '#3b82f6' },
    ]);
    expect(day.barsHidden).toBeUndefined();
  });

  it('back-to-back bars share a lane', () => {
    expect(build({ dayTasks: [at('09:00', 60), at('10:00', 60)] }).bars.every((b) => !b.l && !b.n)).toBe(true);
  });

  it('sends three lanes at most and counts the bars past them', () => {
    const day = build({ dayTasks: [at('09:00', 120), at('09:15', 60), at('09:30', 60), at('09:45', 30), at('13:00', 30)] });
    expect(day.bars.map((b) => [b.s, b.l || 0, b.n || 1])).toEqual([[540, 0, 3], [555, 1, 3], [570, 2, 3], [780, 0, 1]]);
    expect(day.barsHidden).toBe(1);
  });

  it('gives routines no lane and never hides one: the app draws them as a rule', () => {
    const routines = [
      { id: 'a', name: 'A', startTime: '07:00', duration: 30 },
      { id: 'b', name: 'B', startTime: '07:10', duration: 30 },
      { id: 'c', name: 'C', startTime: '07:20', duration: 30 },
      { id: 'd', name: 'D', startTime: '07:25', duration: 30 },
    ];
    const day = build({ dayTasks: [at('07:00', 60), at('14:00', 60)], routines });
    expect(day.bars.filter((b) => b.k === 'r')).toHaveLength(4);
    expect(day.bars.filter((b) => b.k !== 'r').map((b) => [b.s, b.l || 0, b.n || 1])).toEqual([[420, 0, 1], [840, 0, 1]]);
    expect(day.barsHidden).toBeUndefined();
  });
});

describe('the agenda (the extra-large widget\'s list)', () => {
  const DAY = '2026-09-24';
  const build = (over = {}) => buildMonthDay({ dateStr: DAY, ...over });

  it('orders all-day, deadlines, then timed rows and routines by start, each with its kind', () => {
    const day = build({
      dayTasks: [
        task({ title: 'Late', startTime: '15:00', duration: 30, color: 'bg-rose-500' }),
        task({ title: 'Birthday', isAllDay: true, startTime: '', duration: 0, color: 'bg-amber-500' }),
        task({ title: 'Early [[Spec]] #deep', startTime: '08:00', duration: 45 }),
      ],
      deadlineTasks: [{ title: 'Invoice', color: 'bg-red-500' }],
      routines: [{ id: 'r', name: 'Stretch', startTime: '07:00', duration: 15, completed: true }],
    });
    expect(day.agenda).toEqual([
      { t: 'Birthday', c: '#f59e0b', k: 'a' },
      { t: 'Invoice', c: '#ef4444', k: 'l' },
      { t: 'Stretch', s: 420, d: 15, c: WIDGET_ROUTINE_HEX, k: 'r', x: 1 },
      { t: 'Early', s: 480, d: 45, c: '#3b82f6' }, // wikilinks and #tags stripped, as every widget row is
      { t: 'Late', s: 900, d: 30, c: '#f43f5e' },
    ]);
    expect(day.agendaMore).toBe(0);
  });

  it('keeps completed items, flagged — not dropped', () => {
    const day = build({ dayTasks: [task({ completed: true }), task({ isAllDay: true, completed: true, startTime: '' })] });
    expect(day.agenda.map(r => r.x)).toEqual([1, 1]);
  });

  it('caps at 12 rows and counts the rest; cuts titles to 48 characters', () => {
    const long = 'Quarterly planning — draft goals for the next two quarters and circulate';
    const dayTasks = Array.from({ length: 15 }, (_, i) => task({ title: i === 0 ? long : `Item ${i}`, startTime: `${String(6 + i).padStart(2, '0')}:00`, duration: 30 }));
    const day = build({ dayTasks });
    expect(day.agenda).toHaveLength(WIDGET_AGENDA_MAX_ROWS);
    expect(day.agendaMore).toBe(3);
    expect(day.agenda[0].t).toHaveLength(WIDGET_AGENDA_MAX_TITLE);
    expect(day.agenda[0].t.endsWith('…')).toBe(true);
  });

  it('routines appear only where the caller supplies them — today', () => {
    const w = buildWidgetMonthWindow({
      today: WED,
      routinesForDate: (ds) => (ds === str(WED) ? [{ id: 'r', name: 'Stretch', startTime: '07:00', duration: 15 }] : []),
    });
    expect(w.days.filter(d => d.agenda.some(r => r.k === 'r')).map(d => d.date)).toEqual([str(WED)]);
  });
});

describe('recurrence across the full window', () => {
  const daily = { id: 'daily', title: 'Standup', startTime: '09:30', duration: 15, color: 'bg-purple-500',
    recurrence: { type: 'daily', startDate: '2026-01-01' } };
  const weekly = { id: 'weekly', title: 'Gym', startTime: '18:00', duration: 60, color: 'bg-emerald-500',
    recurrence: { type: 'weekly', daysOfWeek: [2, 4], startDate: '2026-01-01' } };
  const monthly = { id: 'monthly', title: 'Rent', isAllDay: true, color: 'bg-red-500',
    recurrence: { type: 'monthly', monthDay: 1, startDate: '2026-01-01' } };
  const lateWeekly = { id: 'late', title: 'Night shift', startTime: '22:00', duration: 240, color: 'bg-indigo-500',
    recurrence: { type: 'weekly', daysOfWeek: [6], startDate: '2026-01-01' } };
  const recurring = [daily, weekly, monthly, lateWeekly];

  // Parked on last month: nothing the user is looking at reaches the window,
  // so every instance below exists only because of the month-window anchor.
  const w = pipeline({ today: WED, recurring, parkedOn: plus(WED, -35) });
  const byDate = Object.fromEntries(w.days.map(x => [x.date, x]));
  const hasBar = (ds, c, s) => byDate[ds].bars.some(b => b.c === c && b.s === s);

  it('a daily series has a bar on today and every day after it, through the last payload day', () => {
    const today = str(WED);
    for (const day of w.days.filter(x => x.date >= today)) {
      expect(hasBar(day.date, '#a855f7', 570), day.date).toBe(true);
    }
    expect(hasBar('2026-11-07', '#a855f7', 570)).toBe(true);
  });

  it('a weekly series lands on exactly its weekdays in all seven weeks', () => {
    const expected = w.days
      .filter(x => x.date >= str(WED))
      .filter(x => [2, 4].includes(new Date(x.date + 'T12:00:00').getDay()))
      .map(x => x.date);
    const actual = w.days.filter(x => hasBar(x.date, '#10b981', 1080)).map(x => x.date);
    expect(actual).toEqual(expected);
    expect(actual.at(-1)).toBe('2026-11-05'); // the rollover tail, not just the grid
  });

  it('a monthly all-day series lands in allDay on the 1st of each month in the window', () => {
    const firsts = w.days.filter(x => x.allDay.includes('#ef4444')).map(x => x.date);
    expect(firsts).toEqual(['2026-10-01', '2026-11-01']);
  });

  it('a recurring overnight block carries into the next day, including across the DST change', () => {
    // Saturdays 22:00 + 4h: Sunday gets 0–120.
    expect(byDate['2026-10-31'].bars).toContainEqual({ s: 1320, d: 120, c: '#6366f1' });
    expect(byDate['2026-11-01'].bars).toContainEqual({ s: 0, d: 120, c: '#6366f1' });
  });

  it('past days of the current week follow the app: completed instances show, missed ones do not', () => {
    const doneMonday = { ...daily, completedDates: ['2026-09-21'] };
    const w2 = pipeline({ today: WED, recurring: [doneMonday] });
    const bars = (ds) => w2.days.find(x => x.date === ds).bars;
    expect(bars('2026-09-20')).toEqual([]);                            // missed, in the past
    expect(bars('2026-09-21')).toEqual([{ s: 570, d: 15, c: '#a855f7' }]); // done
    expect(bars('2026-09-23')).toEqual([{ s: 570, d: 15, c: '#a855f7' }]); // today
  });

  it('honours skipped exceptions and per-instance overrides', () => {
    const edited = { ...daily, exceptions: {
      '2026-10-14': { skipped: true },
      '2026-10-15': { startTime: '11:00', color: 'bg-amber-500' },
    } };
    const w2 = pipeline({ today: WED, recurring: [edited] });
    const bars = (ds) => w2.days.find(x => x.date === ds).bars;
    expect(bars('2026-10-14')).toEqual([]);
    expect(bars('2026-10-15')).toEqual([{ s: 660, d: 15, c: '#f59e0b' }]);
  });
});

describe('rollover', () => {
  // A push made at `pushDay` and never refreshed: what does the widget draw
  // on each later local day, and does it match what a fresh push would say?
  const tasks = [];
  for (let i = -10; i < 70; i++) {
    const ds = str(plus(WED, i));
    tasks.push(task({ id: `t${i}`, date: ds, startTime: `${String(6 + (i % 12 + 12) % 12).padStart(2, '0')}:00` }));
  }
  const recurring = [{ id: 'w', startTime: '18:00', duration: 60, color: 'bg-emerald-500',
    recurrence: { type: 'weekly', daysOfWeek: [1], startDate: '2026-01-01' } }];

  it('a stale push resolves to the SAME 42 days a fresh build would, for every day up to the projection horizon', () => {
    for (let p = 0; p < 7; p++) {                 // push on each weekday
      for (const weekStartDay of [0, 1]) {
        const pushDay = plus(WED, p);
        const stored = pipeline({ today: pushDay, weekStartDay, tasks, recurring });
        for (let k = 0; k <= WIDGET_PROJECTION_DAYS; k++) {
          const later = plus(pushDay, k);
          const drawn = resolveMonthWindow(stored, str(later));
          expect(drawn, `push ${str(pushDay)} ws${weekStartDay}, drawn on ${str(later)}`).not.toBeNull();
          const fresh = pipeline({ today: later, weekStartDay, tasks, recurring });
          // Past days in a fresh build drop missed recurring instances that the
          // stale push still has; compare from the later day on, and the dates
          // everywhere.
          expect(drawn.map(x => x.date)).toEqual(fresh.days.slice(0, 42).map(x => x.date));
          const from = drawn.findIndex(x => x.date === str(later));
          expect(drawn.slice(from)).toEqual(fresh.days.slice(from, 42));
        }
      }
    }
  });

  it('covers every grid through the end of the week after the push: 13 − (weekday offset) days', () => {
    for (const weekStartDay of [0, 1]) {
      for (let k = 0; k < 7; k++) {
        const w0 = monthWindowStart(WED, weekStartDay);
        const pushDay = plus(w0, k);
        const stored = pipeline({ today: pushDay, weekStartDay });
        let live = 0;
        while (resolveMonthWindow(stored, str(plus(pushDay, live)))) live++;
        expect(live - 1, `ws${weekStartDay}, push on day ${k} of the week`).toBe(13 - k);
        expect(str(plus(pushDay, live))).toBe(str(plus(w0, 14)));
      }
    }
  });

  it('crossing a week boundary moves the grid down a row, served from the tail', () => {
    const stored = pipeline({ today: d(2026, 9, 26), weekStartDay: 0, tasks }); // Saturday
    expect(resolveMonthWindow(stored, '2026-09-26')[0].date).toBe('2026-09-20');
    const sunday = resolveMonthWindow(stored, '2026-09-27');
    expect(sunday[0].date).toBe('2026-09-27');
    expect(sunday[41].date).toBe('2026-11-07'); // last tail day
  });

  it('without the tail, that same rollover would leave the bottom row empty', () => {
    const stored = pipeline({ today: d(2026, 9, 26), weekStartDay: 0, tasks });
    const truncated = { ...stored, days: stored.days.slice(0, WIDGET_MONTH_WINDOW_DAYS) };
    expect(resolveMonthWindow(truncated, '2026-09-27')).toBeNull();
  });

  it('too old or before the window: null, so the widget shows its stale state', () => {
    const stored = pipeline({ today: WED, tasks });
    expect(resolveMonthWindow(stored, '2026-10-04')).toBeNull(); // two week-boundaries later
    expect(resolveMonthWindow(stored, '2026-09-19')).toBeNull(); // before `from`
    expect(resolveMonthWindow(null, '2026-09-23')).toBeNull();
  });

  it('a fresh build on the new day is a new window (the foreground path)', () => {
    const sat = pipeline({ today: d(2026, 9, 26), tasks });
    const sun = pipeline({ today: d(2026, 9, 27), tasks });
    expect(sat.from).toBe('2026-09-20');
    expect(sun.from).toBe('2026-09-27');
  });
});

describe('gate rule: monthWindow is hot across all of it', () => {
  const base = () => ({
    date: '2026-09-23',
    sections: [],
    days: [{ date: '2026-09-24', x: 1 }, { date: '2026-09-25', x: 1 }, { date: '2026-09-26', x: 1 }],
    monthWindow: pipeline({ today: WED, tasks: [task({ date: '2026-09-23' })] }),
    updatedAt: 1,
  });
  const first = evaluateSnapshotPush(base(), '');

  it.each([0, 20, 41, 48])('a change on payload day %i pushes AND reloads', (i) => {
    const s = base();
    s.monthWindow.days[i].bars.push({ s: 600, d: 30, c: '#000000' });
    const r = evaluateSnapshotPush(s, first.fingerprint);
    expect(r).toMatchObject({ push: true, reload: true });
  });

  it('an all-day or deadline change deep in the window reloads too', () => {
    const s = base();
    s.monthWindow.days[35].deadlines.push('#ef4444');
    expect(evaluateSnapshotPush(s, first.fingerprint)).toMatchObject({ push: true, reload: true });
  });

  it('a rolled window (new `from`) reloads', () => {
    const s = base();
    s.monthWindow = pipeline({ today: d(2026, 9, 27) });
    expect(evaluateSnapshotPush(s, first.fingerprint)).toMatchObject({ push: true, reload: true });
  });

  it('the existing rule is intact: days[2] alone is stored without a reload', () => {
    const s = base();
    s.days[2].x = 2;
    expect(evaluateSnapshotPush(s, first.fingerprint)).toMatchObject({ push: true, reload: false });
  });

  it('an unchanged window with a new updatedAt does not push', () => {
    const s = base();
    s.updatedAt = 999;
    expect(evaluateSnapshotPush(s, first.fingerprint)).toMatchObject({ push: false, reload: false });
  });
});

describe('size against the 400 KB App Group cap', () => {
  // A realistic busy six weeks: the live fixture's seven blocks every day
  // (one of them completed), a daily standup and a Tue/Thu series on top,
  // an all-day item every few days and a deadline twice a week.
  const busyTasks = [];
  for (let i = -8; i < 60; i++) {
    const ds = str(plus(WED, i));
    busyTasks.push(...liveFixtureTasks(ds).map(t => ({ ...t, date: ds })));
    if (i % 3 === 0) busyTasks.push(task({ id: `ad${i}`, date: ds, isAllDay: true, startTime: '', duration: 0, color: 'bg-amber-500' }));
  }
  const busyRecurring = [
    { id: 'su', startTime: '10:00', duration: 15, color: 'bg-purple-500', recurrence: { type: 'daily', startDate: '2026-01-01' } },
    { id: 'gy', startTime: '17:30', duration: 60, color: 'bg-emerald-500', recurrence: { type: 'weekly', daysOfWeek: [2, 4], startDate: '2026-01-01' } },
  ];
  const deadlines = (ds) => ([1, 4].includes(new Date(ds + 'T12:00:00').getDay()) ? [{ color: 'bg-red-500' }] : []);

  const busyWindow = () => {
    const { rangeStart, rangeEnd } = computeRecurringExpansionRange({ selectedDate: WED, today: WED });
    const byDate = groupByDate([...busyTasks, ...expandRecurringTasks(busyRecurring, { rangeStart, rangeEnd, today: str(WED) })]);
    return buildWidgetMonthWindow({ today: WED, tasksForDate: (date) => byDate[str(date)] || [], deadlinesForDate: deadlines });
  };
  const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;

  it('the busy window alone is small, and the whole snapshot stays under the warning line', () => {
    const monthWindow = busyWindow();
    const windowBytes = bytes(monthWindow);
    const snapshot = { ...buildLiveWidgetSnapshot(), monthWindow };
    const total = bytes(snapshot);
    // Bars measured 2026-09-23 at 15.7 KB for this month; the agenda's
    // titles (capped at 12 rows and 48 characters a day) roughly double it.
    // Still a small fraction of the cap; the total is asserted below.
    expect(windowBytes).toBeLessThan(45_000);
    expect(total).toBeLessThan(WIDGET_SNAPSHOT_WARN_BYTES);
    expect(guardSnapshotSize(snapshot, { log: { warn: () => {}, error: () => {} } }).dropped).toBe(false);
  });

  it('even a 30-block-a-day window fits well under the cap', () => {
    const heavy = [];
    for (let i = -8; i < 60; i++) {
      const ds = str(plus(WED, i));
      for (let k = 0; k < 30; k++) {
        heavy.push(task({ date: ds, startTime: `${String(6 + Math.floor(k / 2)).padStart(2, '0')}:${k % 2 ? '30' : '00'}`, duration: 25, color: '#a1b2c3' }));
      }
    }
    const byDate = groupByDate(heavy);
    const w = buildWidgetMonthWindow({ today: WED, tasksForDate: (date) => byDate[str(date)] || [] });
    expect(bytes(w)).toBeLessThan(WIDGET_SNAPSHOT_CAP_BYTES / 4);
  });
});

describe('guardSnapshotSize with a month window', () => {
  const quiet = { warn: () => {}, error: () => {} };
  it('sheds monthWindow before days', () => {
    const snap = { date: 'x', days: [{ pad: 'a'.repeat(40) }], monthWindow: { days: [{ pad: 'b'.repeat(200) }] } };
    const r = guardSnapshotSize(snap, { cap: 150, warn: 100, log: quiet });
    expect(r.droppedFields).toEqual(['monthWindow']);
    expect(JSON.parse(r.json)).toEqual({ date: 'x', days: [{ pad: 'a'.repeat(40) }] });
  });

  it('sheds both when one is not enough', () => {
    const snap = { date: 'x', days: [{ pad: 'a'.repeat(200) }], monthWindow: { days: [{ pad: 'b'.repeat(200) }] } };
    const r = guardSnapshotSize(snap, { cap: 100, warn: 50, log: quiet });
    expect(r.droppedFields).toEqual(['monthWindow', 'days']);
    expect(JSON.parse(r.json)).toEqual({ date: 'x' });
  });
});

describe("a past day's recorded work (JOBO on, the app's past-day rule)", () => {
  // WED is today; Tuesday is a past day in the window's first week.
  const TUE = str(plus(WED, -1));
  const stamp = `${TUE}T18:00:00.000Z`;
  const report = { id: 't1', title: 'Write the report', date: TUE, startTime: '09:00', duration: 60, color: 'bg-blue-500', completed: true };
  const call = { id: 't2', title: 'Call the bank', date: TUE, startTime: '14:00', duration: 15, color: 'bg-rose-500', completed: false };
  const record = (over = {}) => createDoRecord({
    id: 'manual:1', taskId: 't1', title: 'Write the report', source: 'manual', progress: 'completed',
    timing: 'timed', date: TUE, startTime: '09:30', endDate: TUE, endTime: '10:15',
    planSnapshot: { date: TUE, startTime: '09:00', duration: 60 },
    createdAt: stamp, updatedAt: stamp, observedAt: stamp, ...over,
  });
  const unlinked = record({ id: 'manual:u', taskId: null, title: 'Unplanned call', planSnapshot: null, startTime: '16:00', endTime: '16:30' });
  const windowWith = (records, byDate) => {
    const index = records ? buildPastDayIndex({ records, taskLookup: [report, call] }) : null;
    return buildWidgetMonthWindow({
      today: WED,
      tasksForDate: (date) => byDate[str(date)] || [],
      displayForDate: (dateStr, dayTasks) => pastDayDisplay({ dateStr, todayStr: str(WED), dayTasks, index }),
    });
  };
  const day = (w, ds) => w.days.find((x) => x.date === ds);

  it('draws the Do where it was recorded, striped (k: d), in place of the done task\'s plan', () => {
    const w = windowWith([record(), unlinked], { [TUE]: [report, call] });
    expect(day(w, TUE).bars).toEqual([
      { s: 570, d: 45, c: '#3b82f6', k: 'd' },
      { s: 840, d: 15, c: '#f43f5e' },
      // Unlinked work: the app cell's neutral gray.
      { s: 960, d: 30, c: WIDGET_DO_NEUTRAL_HEX, k: 'd' },
    ]);
    // The agenda keeps the day's words as it holds.
    expect(day(w, TUE).agenda.map((r) => r.t)).toEqual(['Write the report', 'Call the bank']);
  });

  it('draws the plan as before with JOBO off, and on today and later days', () => {
    expect(day(windowWith(null, { [TUE]: [report, call] }), TUE).bars.map((b) => b.s)).toEqual([540, 840]);
    const todayRecord = record({ date: str(WED), endDate: str(WED) });
    const onToday = { ...report, date: str(WED) };
    expect(day(windowWith([todayRecord], { [str(WED)]: [onToday] }), str(WED)).bars).toEqual([{ s: 540, d: 60, c: '#3b82f6' }]);
  });

  it('packs a Do in the lanes with the rest, as the app cell does', () => {
    const overlapping = { ...call, startTime: '09:45', duration: 30 };
    const bars = day(windowWith([record()], { [TUE]: [report, overlapping] }), TUE).bars;
    expect(bars).toEqual([
      { s: 570, d: 45, c: '#3b82f6', n: 2, k: 'd' },
      { s: 585, d: 30, c: '#f43f5e', l: 1, n: 2 },
    ]);
  });
});

// A repeating project set to one chip a day, or not on the calendar, is
// summed up per project in every other view; the month widgets listed each
// occurrence under ALL DAY. Walked through the app's own rules: the live
// modes, the summaries and the dial's chips, as App.jsx hands them in.
describe("a repeating project's series (summed up, as every other view sums it)", () => {
  const recurrence = { type: 'daily', startDate: '2026-09-01' };
  const projects = [
    { id: 'herbs', title: 'Herbs', color: 'bg-green-500', recurrence, seriesOnCalendar: 'summary' },
    { id: 'habits', title: 'Daily Habits', color: 'bg-amber-500', recurrence, seriesOnCalendar: 'hidden' },
    { id: 'each', title: 'Each one', color: 'bg-blue-500', recurrence },
  ];
  const occ = (id, projectId, completed = false) => ({
    id, title: `${id} task`, color: 'bg-green-500', isAllDay: true, isRecurring: true, projectId, completed,
  });
  const dayRows = [
    occ('water', 'herbs', true), occ('prune', 'herbs'),
    occ('stretch', 'habits'), occ('read', 'habits'),
    occ('own', 'each'),
    { id: 'holiday', title: 'Holiday', color: 'bg-red-500', isAllDay: true, completed: false },
    task({ id: 'meet', title: 'Meeting', startTime: '10:00', duration: 30, projectId: null }),
  ];

  const wiring = async (rows = dayRows, list = projects) => {
    const { liveSeriesModes, seriesSummaries, isSeriesOffCalendar, SERIES_OFF_AGENDA } = await import('./calendarFilter.js');
    const { dialSeriesChips } = await import('./dayDial.js');
    const modes = liveSeriesModes(list);
    return buildWidgetMonthWindow({
      today: WED, weekStartDay: 0,
      tasksForDate: (date) => (str(date) === str(WED) ? rows : []),
      seriesOff: (t) => isSeriesOffCalendar(t, modes),
      seriesForDay: (dayTasks) => {
        const summaries = seriesSummaries(dayTasks, modes, list, { include: SERIES_OFF_AGENDA });
        return dialSeriesChips(summaries, []).map((chip, i) => ({ ...chip, mode: summaries[i].mode }));
      },
    }).days.find((day) => day.date === str(WED));
  };

  it('one agenda row per project, with what is done, first in the list', async () => {
    const day = await wiring();
    expect(day.agenda.slice(0, 2)).toEqual([
      { t: 'Daily Habits', c: '#f59e0b', k: 'p', n: 0, m: 2 },
      { t: 'Herbs', c: '#22c55e', k: 'p', n: 1, m: 2 },
    ]);
    const titles = day.agenda.map((r) => r.t);
    for (const gone of ['water task', 'prune task', 'stretch task', 'read task']) expect(titles).not.toContain(gone);
    // A project set to each task, and everything else, is listed as before.
    expect(titles).toEqual(['Daily Habits', 'Herbs', 'own task', 'Holiday', 'Meeting']);
  });

  it('a summed-up project marks the all-day colours while open; one not on the calendar adds none', async () => {
    const day = await wiring();
    // own task, Holiday, and Herbs' one mark; none for Daily Habits or each occurrence.
    expect(day.allDay).toEqual(['#22c55e', '#ef4444', '#22c55e']);
    const done = await wiring(dayRows.map((t) => (t.projectId === 'herbs' ? { ...t, completed: true } : t)));
    expect(done.allDay).toEqual(['#22c55e', '#ef4444']);
    expect(done.agenda.find((r) => r.t === 'Herbs')).toEqual({ t: 'Herbs', c: '#22c55e', k: 'p', n: 2, m: 2, x: 1 });
  });

  it('a project that stops repeating, or is archived, shows its series again', async () => {
    const stopped = await wiring(dayRows, projects.map((p) => (p.id === 'herbs' ? { ...p, recurrence: null } : p)));
    expect(stopped.agenda.map((r) => r.t)).toEqual(expect.arrayContaining(['water task', 'prune task']));
    expect(stopped.agenda.map((r) => r.t)).not.toContain('Herbs');
    const archived = await wiring(dayRows, projects.map((p) => (p.id === 'habits' ? { ...p, status: 'archived' } : p)));
    expect(archived.agenda.map((r) => r.t)).toEqual(expect.arrayContaining(['stretch task', 'read task']));
  });

  it('a series occurrence with its own time stays a bar and a timed row', async () => {
    const day = await wiring([...dayRows, { ...occ('timed', 'herbs'), isAllDay: false, startTime: '08:00', duration: 15 }]);
    expect(day.bars.some((b) => b.s === 480 && b.d === 15)).toBe(true);
    expect(day.agenda.map((r) => r.t)).toContain('timed task');
  });

  it('without the callbacks, the day is listed as it holds (older callers)', () => {
    const day = buildMonthDay({ dateStr: str(WED), dayTasks: dayRows });
    expect(day.agenda.map((r) => r.t)).toContain('water task');
    expect(day.agenda.some((r) => r.k === 'p')).toBe(false);
  });
});
