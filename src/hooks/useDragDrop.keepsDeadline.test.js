import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { adjustPastConflicts } from '@glance-apps/agenda-core';

// A task scheduled out of the Inbox keeps its deadline, hidden while it is
// scheduled, and has it again when it goes back (#2553). Every drag that
// schedules one, through the real handlers: the desktop drop on the timeline,
// on a date header (all-day), an overdue deadline card's drop, and the phone's
// long-press drag of a deadline chip, which used to rebuild the row from a
// field list and so lost its project too.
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

const WED = '2026-11-04';
const ROW = 161;

const timeGrid = { current: { offsetTop: 0, children: Array.from({ length: 24 }, (_, i) => ({ offsetHeight: ROW, offsetTop: i * ROW })) } };
const calendar = { current: { getBoundingClientRect: () => ({ top: 0 }), scrollTop: 0 } };

function setup({ tasks = [], unscheduled = [] } = {}) {
  // Reset the mocked hook's cells: each test is a fresh mount.
  stateCells.length = 0;
  refCells.length = 0;
  const state = { tasks, unscheduled };
  const apply = (key) => (v) => { state[key] = typeof v === 'function' ? v(state[key]) : v; };
  const deps = {
    calendarRef: calendar, timeGridRef: timeGrid,
    selectedDate: new Date(`${WED}T12:00:00`),
    setExpandedNotesTaskId: () => {},
    tasks, unscheduledTasks: unscheduled,
    setTasks: apply('tasks'), setRecurringTasks: apply('recurringTasks'),
    setUnscheduledTasks: apply('unscheduled'), setRecycleBin: apply('bin'), setTodayRoutines: () => {},
    pushUndo: vi.fn(), parseRecurringId: parseRecurringInstanceId,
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
const DUE = '2026-11-06';
const inboxTask = () => ({
  id: 'u1', title: 'Send the invoice', duration: 30, priority: 2, deadline: DUE, projectId: 'p1',
  notes: '', subtasks: [], color: 'bg-blue-500',
});
const undoKeys = (deps) => deps.pushUndo.mock.calls.map(([label]) => label.key);

describe('a desktop drop that schedules an Inbox task', () => {
  it('on the timeline: the deadline goes with it, the priority does not', () => {
    const { state, deps, render } = setup({ unscheduled: [inboxTask()] });
    render().handleDragStart(inboxTask(), 'inbox', dragEvent());
    render().handleDropOnCalendar(dragEvent(), onWed, '10:00');
    expect(state.unscheduled).toEqual([]);
    expect(state.tasks).toEqual([expect.objectContaining({ id: 'u1', date: WED, startTime: '10:00', deadline: DUE, projectId: 'p1' })]);
    expect(state.tasks[0]).not.toHaveProperty('priority');
    expect(undoKeys(deps)).toEqual(['scheduled']);
  });

  it('on a date header (all-day): the same', () => {
    const { state, deps, render } = setup({ unscheduled: [inboxTask()] });
    render().handleDragStart(inboxTask(), 'inbox', dragEvent());
    render().handleDropOnDateHeader(dragEvent(), onWed);
    expect(state.tasks).toEqual([expect.objectContaining({ id: 'u1', date: WED, isAllDay: true, deadline: DUE })]);
    expect(state.tasks[0]).not.toHaveProperty('priority');
    expect(undoKeys(deps)).toEqual(['scheduled']);
  });

  it('an overdue deadline card on the timeline: the same, labelled as a schedule', () => {
    const overdue = { ...inboxTask(), deadline: '2026-11-01', _overdueType: 'deadline' };
    const { state, deps, render } = setup({ unscheduled: [inboxTask()] });
    render().handleDragStart(overdue, 'overdue', dragEvent());
    render().handleDropOnCalendar(dragEvent(), onWed, '10:00');
    expect(state.tasks).toEqual([expect.objectContaining({ id: 'u1', date: WED, deadline: '2026-11-01' })]);
    expect(state.tasks[0]).not.toHaveProperty('_overdueType');
    expect(state.tasks[0]).not.toHaveProperty('priority');
    expect(undoKeys(deps)).toEqual(['scheduled']);
  });
});

describe('a scheduled task dropped back on the Inbox', () => {
  it('has its deadline again', () => {
    const scheduled = { ...inboxTask(), date: WED, startTime: '10:00' };
    delete scheduled.priority;
    const { state, render } = setup({ tasks: [scheduled] });
    render().handleDragStart(scheduled, 'calendar', dragEvent());
    render().handleDropOnInbox(dragEvent());
    expect(state.tasks).toEqual([]);
    expect(state.unscheduled).toEqual([expect.objectContaining({ id: 'u1', deadline: DUE, priority: 0 })]);
    expect(state.unscheduled[0]).not.toHaveProperty('date');
  });
});

// Unstamped, the copy left behind tied with it or won, and the next sync moved
// the task back (utils/listMoves.js, sync/listMovesSurviveSync.test.js).
describe('a drop that moves a task to another list', () => {
  const OLD = '2026-11-01T08:00:00.000Z';
  const BINNED = '2099-01-01T00:00:00.000Z';
  const scheduled = () => ({ ...inboxTask(), date: WED, startTime: '10:00', lastModified: OLD });
  const binned = () => ({ ...scheduled(), _deletedFrom: 'calendar', deletedAt: BINNED, lastModified: BINNED });
  const drop = (task, source, how) => {
    const { state, render } = setup({ [source === 'inbox' ? 'unscheduled' : 'tasks']: source === 'recycleBin' ? [] : [task] });
    state.bin = source === 'recycleBin' ? [task] : [];
    render().handleDragStart(task, source, dragEvent());
    how(render());
    return state;
  };
  const later = (a, b) => expect(Date.parse(a)).toBeGreaterThan(Date.parse(b));

  it('onto the Trash: the bin entry has one new stamp', () => {
    const [entry] = drop(scheduled(), 'calendar', (d) => d.handleDropOnRecycleBin(dragEvent())).bin;
    later(entry.lastModified, OLD);
    expect(entry.deletedAt).toBe(entry.lastModified);
  });

  it('to the Inbox, and out of it', () => {
    later(drop(scheduled(), 'calendar', (d) => d.handleDropOnInbox(dragEvent())).unscheduled[0].lastModified, OLD);
    const inbox = { ...inboxTask(), lastModified: OLD };
    later(drop(inbox, 'inbox', (d) => d.handleDropOnCalendar(dragEvent(), onWed, '10:00')).tasks[0].lastModified, OLD);
    later(drop(inbox, 'inbox', (d) => d.handleDropOnDateHeader(dragEvent(), onWed)).tasks[0].lastModified, OLD);
  });

  it('out of the bin: past the entry it leaves, and with no deletion on it', () => {
    for (const how of [(d) => d.handleDropOnCalendar(dragEvent(), onWed, '10:00'), (d) => d.handleDropOnDateHeader(dragEvent(), onWed), (d) => d.handleDropOnInbox(dragEvent())]) {
      const state = drop(binned(), 'recycleBin', how);
      const [back] = [...state.tasks, ...state.unscheduled];
      later(back.lastModified, BINNED);
      expect(back).not.toHaveProperty('deletedAt');
    }
  });
});

describe('on the phone, a deadline chip long-press dragged onto the timeline', () => {
  const savedWindow = globalThis.window;
  const savedStyle = globalThis.getComputedStyle;
  const column = { getBoundingClientRect: () => ({ left: 0, right: 400 }), getAttribute: () => WED };
  const phoneCalendar = {
    current: {
      getBoundingClientRect: () => ({ top: 0, bottom: 5000, left: 0, right: 400 }),
      scrollTop: 0, scrollHeight: 5000, clientHeight: 5000, style: {},
      querySelectorAll: () => [column],
    },
  };
  const touchAt = (clientY) => ({
    touches: [{ clientX: 200, clientY }], changedTouches: [{ clientX: 200, clientY }],
    preventDefault() {}, stopPropagation() {},
    currentTarget: { closest: () => null },
    target: { closest: (sel) => (sel === '[data-drag-handle]' ? {} : null) },
  });

  beforeEach(() => {
    vi.useFakeTimers();
    globalThis.window = { innerWidth: 400, innerHeight: 5000, getSelection: () => null, addEventListener() {}, removeEventListener() {} };
    globalThis.getComputedStyle = () => ({ fontSize: '16px' });
    globalThis.document.documentElement = {};
    globalThis.document.body = { style: {} };
  });
  afterAll(() => {
    vi.useRealTimers();
    globalThis.window = savedWindow;
    globalThis.getComputedStyle = savedStyle;
  });

  it('keeps the whole row: its deadline, project and vault line, not its priority', () => {
    const chip = {
      ...inboxTask(), importSource: 'obsidian', obsidianBlockId: 'dg-abc', createdAt: '2026-10-01T09:00:00.000Z',
    };
    const { state, deps, render } = setup({ unscheduled: [chip] });
    deps.calendarRef = phoneCalendar;
    render().handleMobileTaskTouchStart(touchAt(10 * ROW), { ...chip, isDeadlineDrag: true }, 'deadline');
    vi.advanceTimersByTime(500);
    render().handleMobileTaskTouchMove(touchAt(10 * ROW));
    render().handleMobileTaskTouchEnd(touchAt(10 * ROW), chip.id, 'deadline');

    expect(state.unscheduled).toEqual([]);
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0]).toMatchObject({
      id: 'u1', date: WED, isAllDay: false, deadline: DUE, projectId: 'p1',
      importSource: 'obsidian', obsidianBlockId: 'dg-abc', createdAt: '2026-10-01T09:00:00.000Z',
    });
    expect(state.tasks[0]).not.toHaveProperty('priority');
    expect(state.tasks[0]).not.toHaveProperty('isDeadlineDrag');
    expect(undoKeys(deps)).toEqual(['scheduled']);
  });
});
