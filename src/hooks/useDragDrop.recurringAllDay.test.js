import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { continuationsFromPreviousDay, adjustPastConflicts } from '@glance-apps/agenda-core';

// A recurring occurrence dragged between the all-day row and the timeline on
// its own date, through the real handlers: this date's exception moves it, and
// the occurrence the views draw (recurringTaskInstance) is where it was
// dropped. An all-day occurrence dropped on the timeline used to keep the
// series' isAllDay and stay in the all-day row.
//
// Same harness as useDragDrop.overnight.test.js.

const stateCells = [];
const refCells = [];
let cursor = { state: 0, ref: 0 };
vi.mock('react', () => ({
  useEffect: () => {},
  useState: (init) => {
    const i = cursor.state++;
    if (!(i in stateCells)) stateCells[i] = typeof init === 'function' ? init() : init;
    return [stateCells[i], (v) => { stateCells[i] = typeof v === 'function' ? v(stateCells[i]) : v; }];
  },
  useRef: (init) => {
    const i = cursor.ref++;
    if (!(i in refCells)) refCells[i] = { current: init };
    return refCells[i];
  },
}));
vi.mock('../native.js', () => ({ nativeUpdateEvent: vi.fn(), triggerHaptic: () => {} }));

const docListeners = {};
const savedDocument = globalThis.document;
globalThis.document = {
  addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
  removeEventListener: (type, fn) => {
    docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn);
  },
};
afterAll(() => { globalThis.document = savedDocument; });

const { default: useDragDrop } = await import('./useDragDrop.js');
const { parseRecurringInstanceId } = await import('../utils/taskMutations.js');
const { recurringTaskInstance } = await import('../utils/expandRecurringTasks.js');

const TUE = '2026-11-03';
const WED = '2026-11-04';
const ROW = 161; // MULTI's measured hour row

// MULTI's grid: 24 rows of ROW px, the calendar scrolled to the top.
const timeGrid = { current: { offsetTop: 0, children: Array.from({ length: 24 }, (_, i) => ({ offsetHeight: ROW, offsetTop: i * ROW })) } };
const calendar = { current: { getBoundingClientRect: () => ({ top: 0 }), scrollTop: 0 } };
const atTime = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return (h + m / 60) * ROW; };

function setup({ tasks = [], recurringTasks = [] } = {}) {
  const state = { tasks, recurringTasks };
  const apply = (key) => (v) => { state[key] = typeof v === 'function' ? v(state[key]) : v; };
  const deps = {
    calendarRef: calendar, timeGridRef: timeGrid,
    selectedDate: new Date(`${WED}T12:00:00`),
    setExpandedNotesTaskId: () => {},
    tasks, setTasks: apply('tasks'), setRecurringTasks: apply('recurringTasks'),
    setUnscheduledTasks: apply('unscheduled'), setRecycleBin: apply('bin'), setTodayRoutines: () => {},
    pushUndo: vi.fn(), parseRecurringId: parseRecurringInstanceId,
    // The app's resolver: only imported events (and routines) are obstacles.
    getAdjustedTimeForImportedConflicts: (taskId, startTime, duration, dateStr) => adjustPastConflicts({}, dateStr, {
      startTime, duration, excludeId: taskId,
      tasks: state.tasks.filter((t) => t.date === dateStr && t.imported),
    }),
    wouldExceedMaxColumns: () => false,
    playUISound: () => {}, setSyncNotification: vi.fn(),
    onboardingProgress: { hasDraggedToTimeline: true }, setOnboardingProgress: () => {},
  };
  const useRender = () => { cursor = { state: 0, ref: 0 }; return useDragDrop(deps); };
  return { state, deps, render: useRender };
}

const dragEvent = () => ({ preventDefault() {}, clientY: 0, dataTransfer: {}, currentTarget: null, target: null });
const onWed = new Date(`${WED}T12:00:00`);
const allDaySeries = { id: 's', title: 'Stand-up notes', isAllDay: true, startTime: '00:00', duration: 30, recurrence: { type: 'daily', startDate: '2026-11-01' } };
const timedSeries = { id: 's', title: 'Gym', startTime: '07:00', duration: 60, recurrence: { type: 'daily', startDate: '2026-11-01' } };

describe('a recurring occurrence between the all-day row and the timeline, on its own date', () => {
  it('an all-day occurrence dropped on the timeline is drawn there, at the drop time', () => {
    const { state, render } = setup({ recurringTasks: [allDaySeries] });
    render().handleDragStart(recurringTaskInstance(allDaySeries, WED), 'calendar', dragEvent());
    render().handleDropOnCalendar(dragEvent(), onWed, '11:00');
    expect(recurringTaskInstance(state.recurringTasks[0], WED)).toMatchObject({ isAllDay: false, startTime: '11:00', duration: 30 });
    // The other dates stay all-day, and nothing is detached from the series.
    expect(recurringTaskInstance(state.recurringTasks[0], TUE)).toMatchObject({ isAllDay: true });
    expect(state.tasks).toEqual([]);
  });

  it('a timed occurrence moved on the timeline writes only its time', () => {
    const { state, render } = setup({ recurringTasks: [timedSeries] });
    render().handleDragStart(recurringTaskInstance(timedSeries, WED), 'calendar', dragEvent());
    render().handleDropOnCalendar(dragEvent(), onWed, '08:00');
    expect(state.recurringTasks[0].exceptions).toEqual({ [WED]: { startTime: '08:00' } });
  });

  it('a timed occurrence dropped on its date\'s all-day row stays in the series, all-day', () => {
    const { state, deps, render } = setup({ recurringTasks: [timedSeries] });
    render().handleDragStart(recurringTaskInstance(timedSeries, WED), 'calendar', dragEvent());
    render().handleDropOnDateHeader(dragEvent(), onWed);
    expect(recurringTaskInstance(state.recurringTasks[0], WED)).toMatchObject({ isAllDay: true });
    expect(state.recurringTasks[0].exceptions[WED].deleted).toBeUndefined();
    expect(state.tasks).toEqual([]);
    expect(deps.pushUndo).toHaveBeenCalledWith({ key: 'moved', taskId: `recurring-s-${WED}` });
  });

  it('there and back: an occurrence moved to the timeline returns to the all-day row', () => {
    const { state, render } = setup({ recurringTasks: [allDaySeries] });
    render().handleDragStart(recurringTaskInstance(allDaySeries, WED), 'calendar', dragEvent());
    render().handleDropOnCalendar(dragEvent(), onWed, '11:00');
    render().handleDragStart(recurringTaskInstance(state.recurringTasks[0], WED), 'calendar', dragEvent());
    render().handleDropOnDateHeader(dragEvent(), onWed);
    expect(recurringTaskInstance(state.recurringTasks[0], WED)).toMatchObject({ isAllDay: true });
    expect(state.tasks).toEqual([]);
  });

  it('an all-day occurrence dropped back on its own row changes nothing', () => {
    const { state, deps, render } = setup({ recurringTasks: [allDaySeries] });
    render().handleDragStart(recurringTaskInstance(allDaySeries, WED), 'calendar', dragEvent());
    render().handleDropOnDateHeader(dragEvent(), onWed);
    expect(state.recurringTasks[0]).toBe(allDaySeries);
    expect(state.tasks).toEqual([]);
    expect(deps.pushUndo).not.toHaveBeenCalled();
    expect(render().draggedTask).toBeNull();
  });

  it('to another date\'s all-day row it still leaves the series, as before', () => {
    const { state, render } = setup({ recurringTasks: [timedSeries] });
    render().handleDragStart(recurringTaskInstance(timedSeries, WED), 'calendar', dragEvent());
    render().handleDropOnDateHeader(dragEvent(), new Date(`${TUE}T12:00:00`));
    expect(state.recurringTasks[0].exceptions[WED]).toEqual({ deleted: true });
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0]).toMatchObject({ date: TUE, isAllDay: true, title: 'Gym' });
  });
});
