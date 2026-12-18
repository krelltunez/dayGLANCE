import { describe, it, expect, vi, beforeEach, afterAll, afterEach } from 'vitest';

// A calendar event marked as skipped (#2554) cannot be moved, through the
// real handlers: not by a drag (the desktop's card, the phone's long press),
// and not by its top edge, which moves the start. The skip is keyed on the
// event's date, start and title, so a move would quietly drop it. Its bottom
// edge moves only the end, and still works. An event not skipped moves as
// before.
//
// The react and document mocks are useDragDrop.resize.test.js's: state that
// persists across renders, and the listeners a resize registers.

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

// Two events from the device's calendar: Hold is skipped, Standup is not.
const hold = { id: 'hold', title: 'Hold', date: '2026-11-04', startTime: '10:00', duration: 60, imported: true, nativeEventId: 'n-hold' };
const standup = { id: 'standup', title: 'Standup', date: '2026-11-04', startTime: '15:00', duration: 60, imported: true, nativeEventId: 'n-standup' };

function setup() {
  const state = { tasks: [hold, standup] };
  const deps = {
    calendarRef: { current: null }, timeGridRef: timeGrid,
    setExpandedNotesTaskId: () => {},
    tasks: state.tasks,
    setTasks: (v) => { state.tasks = typeof v === 'function' ? v(state.tasks) : v; },
    setRecurringTasks: () => {}, setTodayRoutines: () => {}, setGtdFrames: () => {},
    gtdFrames: [],
    pushUndo: vi.fn(), parseRecurringId: parseRecurringInstanceId,
    playUISound: () => {},
    isEventSkipped: (task) => task?.id === 'hold',
  };
  const useRender = () => { cursor = { state: 0, ref: 0 }; return useDragDrop(deps); };
  return { state, render: useRender };
}

const dragStart = () => ({ preventDefault: vi.fn(), dataTransfer: {} });
const mouseDown = (clientY = 500) => ({ stopPropagation() {}, preventDefault() {}, clientY });
const pull = (clientY) => { docListeners.mousemove?.at(-1)({ clientY }); docListeners.mouseup?.at(-1)(); };
const startOf = (state, id) => state.tasks.find((t) => t.id === id);

beforeEach(() => {
  stateCells.length = 0; refCells.length = 0;
  for (const k of Object.keys(docListeners)) delete docListeners[k];
  for (const k of Object.keys(store)) delete store[k];
  nativeUpdateEvent.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

describe('a skipped event cannot be dragged', () => {
  it('on the desktop: its drag is refused, and nothing is held', () => {
    const { render } = setup();
    const e = dragStart();
    render().handleDragStart(hold, 'calendar', e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(render().draggedTask).toBe(null);
  });

  it('an event not skipped is dragged as before', () => {
    const { render } = setup();
    const e = dragStart();
    render().handleDragStart(standup, 'calendar', e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(render().draggedTask).toBe(standup);
  });

  it('on the phone: a long press on it starts no drag', () => {
    vi.useFakeTimers();
    // The long press, once it fires, clears the page's selection.
    const savedWindow = globalThis.window;
    globalThis.window = { getSelection: () => null };
    globalThis.document.body = { style: {} };
    const touch = (task) => {
      const { render } = setup();
      const handle = { closest: (sel) => (sel === '[data-drag-handle]' ? handle : null) };
      render().handleMobileTaskTouchStart({ touches: [{ clientX: 50, clientY: 300 }], target: handle, currentTarget: handle }, task, 'timeline');
      vi.advanceTimersByTime(2000);
      return render().mobileDragTaskIdState;
    };
    expect(touch(hold)).toBe(null);
    expect(touch(standup)).toBe('standup');
    globalThis.window = savedWindow;
    delete globalThis.document.body;
  });
});

describe('a skipped event keeps its start when resized', () => {
  it('its top edge does nothing, by mouse and by touch', () => {
    const { state, render } = setup();
    render().handleResizeStart(hold, mouseDown(500), { edge: 'top' });
    pull(500 - ROW);
    render().handleTouchResizeStart(hold, { stopPropagation() {}, touches: [{ clientY: 500 }] }, { edge: 'top' });
    docListeners.touchmove?.at(-1)({ preventDefault() {}, touches: [{ clientY: 500 - ROW }] });
    docListeners.touchend?.at(-1)();
    expect(startOf(state, 'hold')).toMatchObject({ startTime: '10:00', duration: 60 });
    expect(nativeUpdateEvent).not.toHaveBeenCalled();
  });

  it('its bottom edge still moves the end', () => {
    const { state, render } = setup();
    render().handleResizeStart(hold, mouseDown(500), { edge: 'bottom' });
    pull(500 + ROW);
    expect(startOf(state, 'hold')).toMatchObject({ startTime: '10:00', duration: 120 });
  });

  it('an event not skipped moves its start by the top edge as before', () => {
    const { state, render } = setup();
    render().handleResizeStart(standup, mouseDown(500), { edge: 'top' });
    pull(500 - ROW);
    expect(startOf(state, 'standup')).toMatchObject({ startTime: '14:00', duration: 120 });
  });
});

// The hook only holds a skipped event when App hands it the skip read.
describe('wiring', () => {
  it('App passes isEventSkipped to useDragDrop', async () => {
    const { readFileSync } = await import('node:fs');
    const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
    const call = app.slice(app.indexOf('} = useDragDrop({'), app.indexOf('});', app.indexOf('} = useDragDrop({')));
    expect(call).toMatch(/^\s*isEventSkipped,$/m);
  });
});
