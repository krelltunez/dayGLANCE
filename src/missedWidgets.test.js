import { beforeAll, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import en from '../public/locales/en/translation.json';
import { buildTodayAgenda } from './utils/todayAgenda.js';
import { buildProjectedDay } from './utils/widgetDayProjection.js';
import { buildWidgetMonthWindow, buildMonthDay } from './utils/widgetMonthWindow.js';
import { buildWidgetSnapshot } from './utils/widgetSnapshot.js';
import { evaluateSnapshotPush } from './utils/widgetSnapshotDedupe.js';

// The home-screen widgets draw a missed task (#2261) on its day, from marks in
// the payload. It is drawn and nothing else: with every miss taken out of the
// drawn lists, the payload is the one a day without them pushes.

const TODAY = '2026-12-16';
const YESTERDAY = '2026-12-15';
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const task = (id, startTime, duration = 60) => ({ id, title: id, date: TODAY, startTime, duration, color: 'bg-blue-500', completed: false });
const miss = (id, startTime, over = {}) => ({ id: `missed-${id}`, title: `${id} #home`, date: TODAY, startTime, duration: 60, isAllDay: !startTime, color: 'bg-red-500', missed: true, missedKind: 'task', missedReason: 'overslept', ...over });
const REPORT = task('report', '12:00');
const MISSED = [miss('garden', null), miss('letter', '10:00')];
const LATE = miss('party', '23:00', { date: YESTERDAY, duration: 120 });
const missedOn = (date) => ({ [TODAY]: MISSED, [YESTERDAY]: [LATE] })[iso(date)] || [];

let t;
beforeAll(async () => {
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  t = inst.t.bind(inst);
});

const snapshot = (extra = {}, now = '10:30', tasks = [REPORT]) => buildWidgetSnapshot({
  now: new Date(`${TODAY}T${now}:00`), todayStr: TODAY, overdueTasks: [], tasks, unscheduledTasks: [],
  todayAgenda: buildTodayAgenda({ todayStr: TODAY, nowMinutes: 630, tasks, expandedRecurringTasks: [], unscheduledTasks: [], isVisibleForUser: () => true }),
  projects: [], goals: [], goalsProjectsEnabled: false, isVisibleForUser: () => true, isEventSkipped: () => false,
  habitsEnabled: false, activeHabits: [], getTodayHabitCount: () => 0, todayRoutines: [], routineCompletions: {}, hgVisibleProjects: [],
  glanceAhead: { dayLabel: 'Thursday', taskCount: 1, eventCount: 0, deadlineCount: 0, firstStartTime: null, committedMinutes: 0, isEmpty: false },
  steps: -1, use24Hour: true, liveActivityEnabled: true, projectedDays: [], monthWindow: null, weatherCoords: null,
  dialAlarm: null, timezone: 'UTC', updatedAt: 1, listEndOfDayTime: null,
  getFrameInstancesForDate: () => [], computeAvailableSlots: () => [], getTasksForDate: (d) => tasks.filter((x) => x.date === iso(d)),
  getDayWindow: () => ({ start: '08:00', stop: '18:00' }), dialFramesForDate: () => [], formatTime: (x) => x, t, ...extra,
});
const rows = (d) => d.sections.flatMap((s) => s.tasks);

describe('the pushed day', () => {
  it('lists each in its place, marked, with no tag and no reason', () => {
    const s = snapshot({ getMissedForDate: missedOn });
    expect(s.allDay).toEqual([expect.objectContaining({ id: 'missed-garden', title: 'garden', skipped: true, missed: true })]);
    expect(rows(s).map((r) => [r.id, r.startTime, r.skipped, r.missed])).toEqual([
      ['missed-letter', '10:00', true, true], ['report', '12:00', undefined, undefined],
    ]);
    // A home screen is seen by others: the reason stays in the app.
    expect(JSON.stringify(s)).not.toContain('overslept');
  });

  it('draws them on the dial, the night before\'s part included', () => {
    const { dial } = snapshot({ getMissedForDate: missedOn });
    expect(dial.blocks.filter((b) => b.skipped).map((b) => [b.id, b.type, b.startMin, b.durationMin])).toEqual([
      ['missed-party', 'task', 0, 60], ['missed-letter', 'task', 600, 60],
    ]);
    expect(dial.allDay).toEqual([expect.objectContaining({ id: 'missed-garden', missed: true, completed: false })]);
  });

  // MUTATION: build Up Next or the day-is-done rule from the listed agenda and
  // a miss is announced, or holds the day open.
  it('changes nothing else: what is next, the totals and the day ahead', () => {
    const rest = (s) => {
      const { allDay: _a, sections: _s, dial, ...others } = s;
      return { ...others, totals: dial.totals, frames: dial.frames };
    };
    expect(rest(snapshot({ getMissedForDate: missedOn }))).toEqual(rest(snapshot()));
    const alone = snapshot({ getMissedForDate: missedOn }, '09:00', []);
    expect(alone).toMatchObject({ nextTask: null, upcomingTasks: [], nextUpNext: null });
    expect(alone.glanceAhead).not.toBeNull();
  });

  it('is the payload it always was without one, and is pushed when one is logged', () => {
    expect(JSON.stringify(snapshot())).not.toMatch(/"missed"|"skipped"/);
    const before = evaluateSnapshotPush(snapshot(), null).fingerprint;
    expect(evaluateSnapshotPush(snapshot({ getMissedForDate: missedOn }), before)).toMatchObject({ push: true, reload: true });
  });

  it('lists one inside its frame, whose free time does not move', () => {
    const frame = { frameId: 'f', label: 'Morning', start: '09:00', end: '12:00', color: 'bg-blue-500' };
    const s = snapshot({ getMissedForDate: missedOn, getFrameInstancesForDate: () => [frame], computeAvailableSlots: () => [{ minutes: 180 }] });
    expect(s.sections[0]).toMatchObject({ type: 'frame', availableMinutes: 180, tasks: [{ id: 'missed-letter', missed: true }] });
  });
});

describe('a projected day', () => {
  const project = (extra) => buildProjectedDay({ date: new Date(`${TODAY}T12:00:00`), dateStr: TODAY, dateLabel: '', dayTasks: [REPORT], ...extra });
  it('lists and draws them, and is never told to do one next', () => {
    const day = project({ missed: MISSED, prevMissed: [LATE] });
    expect(day.allDay.map((r) => [r.id, r.missed])).toEqual([['missed-garden', true]]);
    expect(rows(day).map((r) => [r.id, r.missed])).toEqual([['missed-letter', true], ['report', undefined]]);
    expect(day.dial.blocks.filter((b) => b.skipped).map((b) => b.id)).toEqual(['missed-party', 'missed-letter']);
    expect([day.nextTask.id, day.upcomingTasks]).toEqual(['report', []]);
    expect(day.dial.totals).toEqual(project({}).dial.totals);
    expect(JSON.stringify(project({}))).not.toMatch(/"missed"|"skipped"/);
  });
});

describe('the month window', () => {
  it('marks its bar and row, the morning after too, and an all-day one is a row and no pip', () => {
    const day = buildMonthDay({ dateStr: TODAY, dayTasks: [REPORT], missed: MISSED, prevMissed: [LATE] });
    expect(day.bars.map((b) => [b.s, b.d, b.o])).toEqual([[0, 60, 1], [600, 60, 1], [720, 60, undefined]]);
    expect(day.agenda.map((r) => [r.t, r.k, r.s, r.o, r.u])).toEqual([
      ['garden', 'a', undefined, 1, 1], ['letter', undefined, 600, 1, 1], ['report', undefined, 720, undefined, undefined],
    ]);
    expect(day.allDay).toEqual([]);
  });

  it('asks for each day\'s own, the day before the window included', () => {
    const { days } = buildWidgetMonthWindow({ today: new Date(`${TODAY}T12:00:00`), weekStartDay: 3, missedForDate: missedOn });
    // A window that opens today: yesterday's is outside it, its small hours are not.
    expect(days[0].date).toBe(TODAY);
    expect(days[0].bars.map((b) => [b.s, b.o])).toEqual([[0, 1], [600, 1]]);
    expect(days.slice(1).every((d) => d.bars.length === 0 && d.agenda.length === 0)).toBe(true);
  });

  it('stays beside a past day\'s recorded work', () => {
    const day = buildMonthDay({ dateStr: TODAY, dayTasks: [], shownTasks: [{ joboDo: true, startTime: '08:00', duration: 30 }], missed: [MISSED[1]] });
    expect(day.bars.map((b) => [b.s, b.k, b.o])).toEqual([[480, 'd', undefined], [600, undefined, 1]]);
  });
});
