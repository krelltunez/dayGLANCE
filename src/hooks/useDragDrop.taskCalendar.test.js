import { describe, it, expect, vi, beforeEach, afterAll, afterEach } from 'vitest';

// A task of the task calendar feed (#2661) cannot be moved: every sync replaces
// it with the server's copy, so a drag lasted until the next one, and one to
// the Inbox left a copy there. One from an imported file is never replaced.
//
// The react and document mocks are useDragDrop.skippedEvent.test.js's.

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

const nativeUpdateEvent = vi.fn(() => Promise.resolve({ success: true }));
vi.mock('../native.js', () => ({
  nativeUpdateEvent: (...args) => nativeUpdateEvent(...args),
  triggerHaptic: () => {},
}));

const docListeners = {};
const savedDocument = globalThis.document;
const savedLocalStorage = globalThis.localStorage;
globalThis.document = {
  addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
  removeEventListener: (type, fn) => {
    docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn);
  },
};
const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
afterAll(() => {
  globalThis.document = savedDocument;
  globalThis.localStorage = savedLocalStorage;
});

const { default: useDragDrop } = await import('./useDragDrop.js');
const { parseRecurringInstanceId } = await import('../utils/taskMutations.js');

const ROW = 161;
const timeGrid = { current: { children: Array.from({ length: 24 }, (_, i) => ({ offsetHeight: ROW, offsetTop: i * ROW })) } };

const base = { date: '2026-11-04', startTime: '10:00', duration: 15, imported: true, isTaskCalendar: true };
const held = { ...base, id: 'held', title: 'From the server', importSource: 'sync' };
const filed = { ...base, id: 'filed', title: 'From a file', importSource: 'file' };

function setup() {
  const state = { tasks: [held, filed] };
  const deps = {
    calendarRef: { current: null }, timeGridRef: timeGrid,
    setExpandedNotesTaskId: () => {},
    tasks: state.tasks,
    setTasks: (v) => { state.tasks = typeof v === 'function' ? v(state.tasks) : v; },
    setRecurringTasks: () => {}, setTodayRoutines: () => {}, setGtdFrames: () => {},
    gtdFrames: [],
    pushUndo: vi.fn(), parseRecurringId: parseRecurringInstanceId,
    playUISound: () => {},
    isEventSkipped: () => false,
  };
  const useRender = () => { cursor = { state: 0, ref: 0 }; return useDragDrop(deps); };
  return { state, render: useRender };
}

const dragStart = () => ({ preventDefault: vi.fn(), dataTransfer: {} });

beforeEach(() => {
  stateCells.length = 0; refCells.length = 0;
  for (const k of Object.keys(docListeners)) delete docListeners[k];
  for (const k of Object.keys(store)) delete store[k];
  nativeUpdateEvent.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

describe('a task the task calendar holds cannot be dragged', () => {
  it('on the desktop: from the calendar its drag is refused; a file\'s is not', () => {
    for (const [task, refused] of [[held, true], [filed, false]]) {
      stateCells.length = 0; refCells.length = 0;
      const { render } = setup();
      const e = dragStart();
      render().handleDragStart(task, 'calendar', e);
      expect(e.preventDefault).toHaveBeenCalledTimes(refused ? 1 : 0);
      expect(render().draggedTask).toBe(refused ? null : task);
    }
  });

  it('a copy an earlier version left in the Inbox or the bin can still be dragged out', () => {
    for (const source of ['inbox', 'recycleBin']) {
      stateCells.length = 0; refCells.length = 0;
      const { render } = setup();
      render().handleDragStart(held, source, dragStart());
      expect(render().draggedTask).toBe(held);
    }
  });

  it('on the phone: a long press on it starts no drag, on the timeline or all day', () => {
    vi.useFakeTimers();
    const savedWindow = globalThis.window;
    globalThis.window = { getSelection: () => null };
    globalThis.document.body = { style: {} };
    const touch = (task, type) => {
      stateCells.length = 0; refCells.length = 0;
      const { render } = setup();
      const handle = { closest: (sel) => (sel === '[data-drag-handle]' ? handle : null) };
      render().handleMobileTaskTouchStart({ touches: [{ clientX: 50, clientY: 300 }], target: handle, currentTarget: handle }, task, type);
      vi.advanceTimersByTime(2000);
      return render().mobileDragTaskIdState;
    };
    for (const type of ['timeline', 'allday']) {
      expect(touch(held, type)).toBe(null);
      expect(touch(filed, type)).toBe('filed');
    }
    globalThis.window = savedWindow;
    delete globalThis.document.body;
  });
});
