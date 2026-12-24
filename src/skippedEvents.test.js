import { beforeAll, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import en from '../public/locales/en/translation.json';
import { attendedRows } from './utils/attendedRows.js';
import { agendaNowAndNext, agendaNowInSections, buildAgendaNowMarker, buildTodayAgenda } from './utils/todayAgenda.js';
import { computeDaySummary } from './utils/daySummary.js';
import {
  canStartFocusFromBlock, computeDialFrames, computeDialModel, findDialFocusBlock, projectDialSnapshot,
} from './utils/dayDial.js';
import { focusBlockAt, focusModeAvailableAt } from './utils/focusBlock.js';
import { buildStreamDeckState, buildTrayCurrentTask } from './utils/streamDeckPayload.js';
import { buildProjectedDay } from './utils/widgetDayProjection.js';
import { buildWidgetSnapshot } from './utils/widgetSnapshot.js';
import { buildMonthDay } from './utils/widgetMonthWindow.js';
import { evaluateSnapshotPush } from './utils/widgetSnapshotDedupe.js';
import { fitTrmnlPayload, gatherTrmnlData, payloadBytes } from './trmnl.js';
import { reminderPointsToday } from './hooks/useReminderEngine.js';

// A calendar event marked as skipped (#2554) is one the user will not attend.
// The day still draws it; nothing counts it, announces it or starts on it.
// One rule across every reader that is not a drawing, so one file.

const TODAY = '2026-11-07';
const YESTERDAY = '2026-11-06';
const min = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const at = (hhmm) => new Date(`${TODAY}T${hhmm}:00`);
const task = (id, startTime, duration = 60, over = {}) => ({ id, title: id, date: TODAY, startTime, duration, color: 'bg-blue-500', completed: false, ...over });
const event = (id, startTime, duration = 60, over = {}) => task(id, startTime, duration, { imported: true, ...over });
// Keyed as the hook keys it, on date, start and title: a copy moved to
// another start does not match.
const skips = (...events) => {
  const keys = new Set(events.map((e) => `${e.date}|${e.startTime}|${e.title}`));
  return (t) => !!t?.imported && !t.isTaskCalendar && !t.isAllDay && keys.has(`${t.date}|${t.startTime}|${t.title}`);
};
const agenda = (tasks, now) => buildTodayAgenda({
  todayStr: TODAY, nowMinutes: min(now), tasks, expandedRecurringTasks: [], unscheduledTasks: [], isVisibleForUser: () => true,
});

let t;
beforeAll(async () => {
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  t = inst.t.bind(inst);
});

describe('attendedRows', () => {
  it('leaves out only the skipped events, and everything stays without a reader', () => {
    const lesson = event('lesson', '09:00');
    const rows = [task('a', '08:00'), lesson, event('call', '10:00')];
    expect(attendedRows(rows, skips(lesson)).map((r) => r.id)).toEqual(['a', 'call']);
    expect(attendedRows(rows)).toBe(rows);
    expect(attendedRows(null)).toEqual([]);
  });
});

describe('reminders', () => {
  const lesson = event('lesson', '10:00');
  const reminderSettings = { morningReminderTime: '08:00', categories: { calendarEvents: { before15: true, atStart: true, atEnd: true, ahead720: true } } };
  it('a skipped event sends none, today or tomorrow, and un-skipped sends them again', () => {
    const read = (isEventSkipped) => reminderPointsToday({ todayTasks: [lesson], tomorrowTasks: [lesson], reminderSettings, isEventSkipped }).map((p) => p.key);
    expect(read(skips(lesson))).toEqual([]);
    expect(read(skips())).toEqual(['b15-lesson', 'start-lesson', 'end-lesson', 'a720-lesson']);
  });
});

describe('what runs now and what is next', () => {
  const lesson = event('lesson', '10:00');
  const isEventSkipped = skips(lesson);

  it('passes over it, running or ahead', () => {
    const list = agenda([lesson, task('report', '12:00')], '10:30');
    expect(agendaNowAndNext(list, min('10:30'), { isEventSkipped })).toMatchObject({ current: null, next: { task: { id: 'report' } } });
    expect(agendaNowAndNext(list, min('09:00'), { isEventSkipped }).next.task.id).toBe('report');
  });

  it('the night before\'s too, whose piece starts at 00:00 today', () => {
    const party = event('party', '23:00', 120, { date: YESTERDAY });
    const list = agenda([party, task('report', '12:00')], '00:30');
    expect(agendaNowAndNext(list, 30).current.task.id).toBe('party');
    expect(agendaNowAndNext(list, 30, { isEventSkipped: skips(party) }).current).toBeNull();
  });

  it('the tray and the Stream Deck name neither', () => {
    const tasks = [lesson, task('report', '12:00')];
    const todayAgenda = agenda(tasks, '10:30');
    const input = { currentTime: at('10:30'), todayAgenda, todayHGSessions: [], tasks, unscheduledTasks: [], expandedRecurringTasks: [], isEventSkipped };
    expect(buildTrayCurrentTask(input)).toBeNull();
    const { payload } = buildStreamDeckState(input);
    expect(payload.currentTask).toBeNull();
    expect(payload.nextTask.id).toBe('report');
  });

  it('the Stream Deck lists it, marked, and counts it in neither day', () => {
    const tomorrow = event('lesson', '10:00', 60, { id: 'lesson-2', date: '2026-11-08' });
    const tasks = [lesson, event('call', '08:00'), task('report', '12:00'), tomorrow];
    const build = (skipped) => buildStreamDeckState({
      currentTime: at('11:30'), todayAgenda: agenda(tasks, '11:30'), todayHGSessions: [], tasks, unscheduledTasks: [], expandedRecurringTasks: [], isEventSkipped: skipped,
    }).payload;
    const p = build(skips(lesson, tomorrow));
    expect(p.scheduledTasks.map((x) => [x.id, x.skipped])).toEqual([['call', false], ['lesson', true], ['report', false]]);
    // Past, it would otherwise count as done.
    expect(p.today).toMatchObject({ total: 2, completed: 1 });
    expect(p.tomorrow).toMatchObject({ total: 0, tasks: [{ id: 'lesson-2', skipped: true }] });
    expect(build(skips()).today).toMatchObject({ total: 3, completed: 2 });
  });

  it('TRMNL lists it, labelled, and spends its row before a due one', () => {
    const data = gatherTrmnlData({ tasks: [lesson, task('report', '12:00')], selectedDate: TODAY, use24HourClock: true, t, language: 'en', isEventSkipped });
    expect(data.schedule.map((r) => [r.title, r.skipped])).toEqual([['Skipped: lesson', true], ['report', undefined]]);
    const tight = fitTrmnlPayload(data, payloadBytes(data) - 1);
    expect(tight.schedule.map((r) => r.title)).toEqual(['report']);
  });

  it('TRMNL\'s next task is not it', () => {
    vi.useFakeTimers(); vi.setSystemTime(at('08:00'));
    const data = gatherTrmnlData({ tasks: [lesson, task('report', '12:00')], selectedDate: TODAY, use24HourClock: true, t, language: 'en', isEventSkipped });
    vi.useRealTimers();
    expect(JSON.stringify(data.next_task ?? data.upcoming)).toContain('report');
    expect(JSON.stringify([data.next_task, data.upcoming])).not.toContain('lesson');
  });
});

describe('GLANCE and its day ahead', () => {
  const late = event('late call', '16:00');
  const marker = (tasks, now, isEventSkipped) => {
    const todayAgenda = agenda(tasks, now);
    return { todayAgenda, ...buildAgendaNowMarker({ todayAgenda, now: at(now), unscheduledTasks: [], isVisibleForUser: () => true, isEventSkipped }) };
  };

  it('with only skipped events left, the day is done', () => {
    const tasks = [task('report', '09:00'), late];
    const done = marker(tasks, '12:00', skips(late));
    expect(done).toMatchObject({ insideTask: false, insertAfterIndex: 1 });
    expect(marker(tasks, '12:00', skips())).toMatchObject({ insertAfterIndex: 0 });
    // While the skipped event would have been running, too.
    expect(marker(tasks, '16:30', skips(late))).toMatchObject({ insideTask: false, insertAfterIndex: 1 });
  });

  it('its marker follows them all, but not a frame still ahead', () => {
    const unframed = { type: 'unframed', tasks: agenda([task('report', '09:00'), late], '12:00') };
    const frame = { type: 'frame', frame: { start: '18:00', end: '20:00' }, tasks: [] };
    expect(agendaNowInSections([unframed], min('12:00'), skips(late))).toEqual({ info: null, afterAll: true });
    expect(agendaNowInSections([unframed], min('12:00'))).toEqual({ info: { si: 0, inSection: true, afterTaskIdx: 0 }, afterAll: false });
    expect(agendaNowInSections([unframed, frame], min('12:00'), skips(late)).afterAll).toBe(false);
  });

  it('agendaNowInSections: before, inside and past the sections, and none at all', () => {
    const morning = { type: 'unframed', tasks: agenda([task('a', '09:00')], '08:00') };
    const frame = { type: 'frame', frame: { start: '13:00', end: '15:00' }, tasks: agenda([task('b', '13:00', 30)], '08:00') };
    const now = (hhmm) => agendaNowInSections([morning, frame], min(hhmm));
    expect(now('08:00')).toEqual({ info: { si: 0, inSection: false }, afterAll: false });
    expect(now('11:00')).toEqual({ info: { si: 1, inSection: false }, afterAll: false });
    expect(now('13:00')).toEqual({ info: { si: 1, inSection: true, afterTaskIdx: -1 }, afterAll: false });
    expect(now('14:00')).toEqual({ info: { si: 1, inSection: true, afterTaskIdx: 0 }, afterAll: false });
    expect(now('15:00')).toEqual({ info: null, afterAll: true });
    expect(agendaNowInSections([], 0)).toEqual({ info: null, afterAll: false });
  });
});

describe('the widget snapshot', () => {
  const lesson = event('lesson', '10:00');
  const isEventSkipped = skips(lesson);
  const snapshot = (tasks, now, extra = {}) => buildWidgetSnapshot({
    now: at(now), todayStr: TODAY, overdueTasks: [], todayAgenda: agenda(tasks, now), tasks, unscheduledTasks: [],
    projects: [], goals: [], goalsProjectsEnabled: false, isVisibleForUser: () => true, isEventSkipped,
    habitsEnabled: false, activeHabits: [], getTodayHabitCount: () => 0, todayRoutines: [], routineCompletions: {},
    hgVisibleProjects: [], glanceAhead: { dayLabel: 'Sunday', taskCount: 1, eventCount: 0, deadlineCount: 0, firstStartTime: null, committedMinutes: 0, isEmpty: false },
    steps: -1, use24Hour: true, liveActivityEnabled: true, projectedDays: [], monthWindow: null, weatherCoords: null,
    dialAlarm: null, timezone: 'UTC', updatedAt: 1, listEndOfDayTime: null,
    getFrameInstancesForDate: () => [], computeAvailableSlots: () => [], getTasksForDate: (d) => tasks.filter((x) => x.date === `2026-11-${String(d.getDate()).padStart(2, '0')}`),
    getDayWindow: () => ({ start: '08:00', stop: '18:00' }), dialFramesForDate: () => [], formatTime: (x) => x, t, ...extra,
  });

  it('Up Next, its notification and the Live Activity pass over it', () => {
    const s = snapshot([lesson, task('report', '12:00')], '10:30');
    expect(s.nextTask.id).toBe('report');
    expect(s.upcomingTasks).toEqual([]);
    expect(s.nextUpNext.title).toBe('report');
    expect(s.daySummary).toMatchObject({ effortMinutes: 60, unblockedMinutes: 540 });
    expect(s.dial.totals).toMatchObject({ effortMinutes: 60, unblockedMinutes: 540 });
    expect(s.dial.blocks.some((b) => b.id === 'lesson')).toBe(true);
  });

  it('the day ahead shows once only skipped events are left', () => {
    expect(snapshot([lesson], '09:00').glanceAhead).not.toBeNull();
    expect(snapshot([lesson], '09:00', { isEventSkipped: skips() }).glanceAhead).toBeNull();
  });

  it('a projected day\'s Up Next, the night before\'s piece included', () => {
    const party = event('party', '23:00', 120, { date: YESTERDAY });
    const day = (skipped) => buildProjectedDay({
      date: at('12:00'), dateStr: TODAY, dateLabel: '', dayTasks: [lesson, task('report', '12:00')], prevDayTasks: [party], isEventSkipped: skipped,
    });
    const ids = (d) => [d.nextTask, ...d.upcomingTasks].map((x) => x.id);
    expect(ids(day(skips(lesson, party)))).toEqual(['report']);
    expect(ids(day(skips()))).toEqual(['party', 'lesson', 'report']);
    // Still in the day's list: the widgets draw the day as it is.
    expect(JSON.stringify(day(skips(lesson, party)).sections)).toContain('"party"');
  });

  // What the native code draws from: on the row and the dial's block, and on
  // nothing else, so an un-skipped day is the payload it always was.
  const marked = (d) => ({
    rows: d.sections.flatMap((x) => [...(x.tasks || []), ...(x.items || [])]).filter((r) => r.skipped).map((r) => r.id),
    blocks: d.dial.blocks.filter((b) => b.skipped).map((b) => b.id),
  });
  it('marks its row and its block, the night before\'s piece included', () => {
    const party = event('party', '23:00', 120, { date: YESTERDAY });
    const tasks = [lesson, party, task('report', '12:00')];
    const both = { rows: ['party', 'lesson'], blocks: ['party', 'lesson'] };
    const isSkipped = skips(lesson, party);
    const today = snapshot(tasks, '00:30', { isEventSkipped: isSkipped });
    expect(marked(today)).toEqual(both);
    const day = (skipped) => buildProjectedDay({
      date: at('12:00'), dateStr: TODAY, dateLabel: '', dayTasks: tasks.filter((x) => x.date === TODAY), prevDayTasks: [party], isEventSkipped: skipped,
    });
    expect(marked(day(isSkipped))).toEqual(both);
    expect(JSON.stringify(day(skips()))).not.toContain('"skipped"');
    expect(JSON.stringify(snapshot(tasks, '00:30', { isEventSkipped: skips() }))).not.toContain('"skipped"');
  });

  it('marks its month bar and row, and its bar the morning after', () => {
    const party = event('party', '23:00', 120, { date: YESTERDAY });
    const day = (skipped) => buildMonthDay({
      dateStr: TODAY, dayTasks: [lesson, task('report', '12:00')], prevDayTasks: [party], isEventSkipped: skipped,
    });
    const d = day(skips(lesson, party));
    expect(d.bars.map((b) => [b.s, b.o])).toEqual([[0, 1], [600, 1], [720, undefined]]);
    expect(d.agenda.map((r) => [r.t, r.o])).toEqual([['lesson', 1], ['report', undefined]]);
    expect(JSON.stringify(day(skips()))).not.toContain('"o"');
  });

  it('is pushed when only the mark changed, and redraws the widgets', () => {
    const tasks = [lesson, task('report', '12:00')];
    const build = (skipped) => snapshot(tasks, '08:00', { isEventSkipped: skipped });
    const before = evaluateSnapshotPush(build(skips()), null).fingerprint;
    expect(evaluateSnapshotPush(build(skips(lesson)), before)).toMatchObject({ push: true, reload: true });
  });
});

describe('the day\'s totals', () => {
  const lesson = event('lesson #study', '10:00');
  it('count its time as unblocked', () => {
    const day = [lesson, task('report', '12:00')];
    const window = { start: '08:00', stop: '18:00' };
    expect(computeDaySummary(day, null, window, { isEventSkipped: skips(lesson) }))
      .toEqual(computeDaySummary([day[1]], null, window));
    expect(computeDaySummary([lesson], null, null, { isEventSkipped: skips(lesson) }).unblockedMinutes).toBeNull();
  });
});

describe('focus mode', () => {
  const lesson = event('lesson', '10:00');
  const nap = event('review', '11:00');
  const available = (rows, now) => focusModeAvailableAt(attendedRows(rows, skips(lesson, nap)), min(now));
  it('is not offered on it, and it neither joins nor extends the block', () => {
    expect(available([lesson], '10:30')).toBe(false);
    const report = task('report', '10:00');
    const block = focusBlockAt(attendedRows([report, lesson, nap], skips(lesson, nap)), min('10:30'));
    expect(block).toMatchObject({ end: min('11:00') });
    expect(block.tasks.map((x) => x.id)).toEqual(['report']);
  });
});

describe('the Day Dial', () => {
  const lesson = event('lesson', '10:00');
  const isEventSkipped = skips(lesson);
  const model = computeDialModel([lesson, task('report', '12:00')], { start: '08:00', stop: '18:00' }, null, { isEventSkipped });

  it('keeps it on the ring, marked, and only it', () => {
    expect(model.blocks.map((b) => [b.id, b.skipped])).toEqual([['lesson', true], ['report', undefined]]);
    expect('skipped' in model.blocks[1]).toBe(false);
  });

  it('counts it in no total, the frames\' figure included', () => {
    expect(model).toMatchObject({ effortMinutes: 60, unblockedMinutes: 540 });
    const frames = [{ frameId: 'f', label: 'Morning', color: 'bg-blue-500', start: '10:00', end: '14:00' }];
    expect(computeDialFrames(frames, model.blocks).percent).toBe(25);
    expect(projectDialSnapshot({ date: TODAY, dayTasks: [lesson], frames, isEventSkipped }).totals.framesPercent).toBe(0);
  });

  it('the centre passes over it, and it starts no focus session', () => {
    expect(findDialFocusBlock(model.blocks, min('10:30'))).toMatchObject({ block: { id: 'report' }, current: false });
    expect(findDialFocusBlock(model.blocks, min('09:00'))).toMatchObject({ block: { id: 'report' } });
    expect(canStartFocusFromBlock(model.blocks[0], min('10:30'))).toBe(false);
    expect(canStartFocusFromBlock(model.blocks[1], min('12:30'))).toBe(true);
  });

  it('an overnight one is marked the next morning too', () => {
    const party = event('party', '23:00', 120, { date: YESTERDAY });
    const [carried] = computeDialModel([], null, [party], { isEventSkipped: skips(party) }).blocks;
    expect(carried).toMatchObject({ id: 'party', startedPrevDay: true, skipped: true });
  });
});
