// DAY's all-day section condenses to WEEK-style counts and back.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';

const fixture = vi.hoisted(() => ({ planner: {}, features: {}, picker: null }));
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => fixture.planner }));
vi.mock('../context/FeaturesContext.jsx', () => ({ useFeaturesCtx: () => fixture.features }));
vi.mock('../context/SyncContext.jsx', () => ({ useSyncCtx: () => ({}) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts = {}) => (opts.count !== undefined ? `${key}(${opts.count})` : key) }),
}));
vi.mock('./AllDayTaskCard.jsx', () => ({ default: ({ task }) => <div data-card={task.id}>{task.title}</div> }));
vi.mock('./DeadlinePickerPopover.jsx', () => ({ default: (props) => { fixture.picker = props; return null; } }));
vi.mock('./NotesSubtasksPanel.jsx', () => ({ default: () => null }));

import DayViewAllDaySection, { chipsBeforeMore } from './DayViewAllDaySection.jsx';

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
// The popover's outside-click and Escape listeners, in a test with no DOM.
globalThis.document ??= { addEventListener() {}, removeEventListener() {} };
globalThis.window ??= globalThis;
globalThis.window.innerWidth ??= 1440;

const date = new Date(2026, 10, 30, 12);
const dateStr = '2026-11-30';
const allDay = [
  { id: 'a', title: 'Holiday', isAllDay: true, color: 'bg-blue-500' },
  { id: 'b', title: 'Trip', isAllDay: true, color: 'bg-blue-500' },
];
const deadline = { id: 'd', title: 'Report', deadline: dateStr, color: 'bg-red-500' };

let setCollapsed;
beforeEach(() => {
  setCollapsed = vi.fn();
  fixture.planner = {
    darkMode: false, borderClass: '', textSecondary: '', cardBg: '',
    dayViewColumns: [0, 8, 16].map(h => ({ startHour: h, endHour: h + 8, date, dateStr })),
    getTasksForDate: () => [...allDay, { id: 't', title: 'Timed', startTime: '09:00' }],
    getDeadlineTasksForDate: () => [deadline],
    isTablet: false,
    handleDragStart: vi.fn(), handleDragEnd: vi.fn(), handleDropOnDateHeader: vi.fn(), updateDragAutoScroll: vi.fn(),
    dragOverAllDay: null, setDragOverAllDay: vi.fn(), setDragPreviewTime: vi.fn(),
    autoScrollInterval: { current: null },
    setTaskContextMenu: vi.fn(),
    dayAllDayCollapsed: false, setDayAllDayCollapsed: setCollapsed,
  };
  fixture.features = { projectFilter: null, routinesEnabled: false, todayRoutines: [], routineCompletions: {} };
});

const render = () => {
  let r;
  act(() => { r = create(<DayViewAllDaySection />); });
  return r;
};
const byTestId = (r, id) => r.root.findAll(n => n.props['data-testid'] === id && typeof n.type === 'string');
const cards = (r) => r.root.findAll(n => n.props['data-card'] !== undefined).map(n => n.props['data-card']);

describe('DayViewAllDaySection collapse', () => {
  it('expanded: the cards, and a toggle that collapses', () => {
    const r = render();
    expect(cards(r)).toEqual(['a', 'b']);
    expect(byTestId(r, 'all-day-count')).toHaveLength(0);
    const [toggle] = byTestId(r, 'all-day-collapse-toggle');
    expect(toggle.props['aria-expanded']).toBe(true);
    expect(toggle.props.title).toBe('task.collapseAllDay');
    act(() => toggle.props.onClick());
    expect(setCollapsed.mock.calls[0][0](false)).toBe(true);
  });

  it('collapsed: counts instead of cards, and a toggle that expands', () => {
    fixture.planner.dayAllDayCollapsed = true;
    const r = render();
    expect(cards(r)).toEqual([]);
    const [count] = byTestId(r, 'all-day-count');
    const [deadlines] = byTestId(r, 'all-day-deadline-count');
    expect(count.children.join('')).toBe('task.allDayCount(2)');
    expect(deadlines.children.join('')).toBe('sched.deadlineCount(1)');
    const [toggle] = byTestId(r, 'all-day-collapse-toggle');
    expect(toggle.props['aria-expanded']).toBe(false);
    expect(toggle.props.title).toBe('task.expandAllDay');
  });

  it('a collapsed count opens the cards of its kind, and a second click closes them', () => {
    fixture.planner.dayAllDayCollapsed = true;
    const r = render();
    const target = { getBoundingClientRect: () => ({ left: 100, bottom: 50 }) };
    act(() => byTestId(r, 'all-day-count')[0].props.onClick({ stopPropagation() {}, currentTarget: target }));
    expect(cards(r)).toEqual(['a', 'b']);
    expect(byTestId(r, 'all-day-count')[0].props['aria-expanded']).toBe(true);
    act(() => byTestId(r, 'all-day-count')[0].props.onClick({ stopPropagation() {}, currentTarget: target }));
    expect(cards(r)).toEqual([]);
  });

  it('collapsed, the row still takes a drop onto the date', () => {
    fixture.planner.dayAllDayCollapsed = true;
    const r = render();
    const dropZone = r.root.find(n => typeof n.type === 'string' && typeof n.props.onDrop === 'function' && n.props.onDragLeave);
    const e = { preventDefault() {} };
    dropZone.props.onDrop(e);
    expect(fixture.planner.handleDropOnDateHeader).toHaveBeenCalledWith(e, date);
  });

  it('with nothing all-day there is no section to collapse', () => {
    fixture.planner.getTasksForDate = () => [];
    fixture.planner.getDeadlineTasksForDate = () => [];
    expect(render().toJSON()).toBeNull();
  });
});

describe('DayViewAllDaySection popover drag', () => {
  const target = { getBoundingClientRect: () => ({ left: 100, bottom: 50 }) };
  const openCount = (r) => act(() => byTestId(r, 'all-day-count')[0].props.onClick({ stopPropagation() {}, currentTarget: target }));
  const popover = (r) => byTestId(r, 'all-day-popover')[0];
  const popoverCard = (r, id) => popover(r).find(n => typeof n.type === 'string' && n.props.draggable !== undefined
    && n.findAll(c => c.props['data-card'] === id).length > 0);

  it('a card opened from a collapsed count drags like a chip', () => {
    fixture.planner.dayAllDayCollapsed = true;
    const r = render();
    openCount(r);
    const card = popoverCard(r, 'b');
    expect(card.props.draggable).toBe(true);
    const e = { dataTransfer: {} };
    act(() => card.props.onDragStart(e));
    expect(fixture.planner.handleDragStart).toHaveBeenCalledWith(allDay[1], 'calendar', e);
  });

  it('the popover lets a drag from it through, and closes when the drag ends', () => {
    vi.useFakeTimers();
    const listeners = {};
    const add = vi.spyOn(document, 'addEventListener').mockImplementation((type, fn) => { (listeners[type] ??= new Set()).add(fn); });
    const remove = vi.spyOn(document, 'removeEventListener').mockImplementation((type, fn) => { listeners[type]?.delete(fn); });
    try {
      fixture.planner.dayAllDayCollapsed = true;
      const r = render();
      openCount(r);
      act(() => popoverCard(r, 'a').props.onDragStart({ dataTransfer: {} }));
      // Still drawn while the browser takes the drag image.
      expect(popover(r).props.style.pointerEvents).toBeUndefined();
      act(() => vi.runAllTimers());
      // Out of the way, but mounted: the drag's source has to stay on the page.
      expect(popover(r).props.style).toMatchObject({ opacity: 0, pointerEvents: 'none' });
      expect(cards(r)).toEqual(['a', 'b']);
      act(() => [...(listeners.dragend ?? [])].forEach(fn => fn()));
      expect(byTestId(r, 'all-day-popover')).toHaveLength(0);
    } finally {
      add.mockRestore(); remove.mockRestore(); vi.useRealTimers();
    }
  });

  it('an imported event without a native event stays put in the popover too', () => {
    fixture.planner.dayAllDayCollapsed = true;
    fixture.planner.getTasksForDate = () => [{ ...allDay[0], imported: true }];
    const r = render();
    openCount(r);
    expect(popoverCard(r, 'a').props.draggable).toBe(false);
  });
});

describe('chipsBeforeMore (the 2-row cap)', () => {
  it('everything in two rows: no "+N more"', () => {
    expect(chipsBeforeMore([])).toBeNull();
    expect(chipsBeforeMore([0, 0, 0])).toBeNull();
    expect(chipsBeforeMore([0, 0, 44, 44])).toBeNull();
  });

  it('a third row: the chips of two rows, less one for the "+N more" chip', () => {
    expect(chipsBeforeMore([0, 0, 0, 44, 44, 44, 88])).toBe(5);
    expect(chipsBeforeMore([0, 44, 88, 132])).toBe(1);
  });

  it('counts rows from where the tops step down, not from heights (the ghost\'s chips have none)', () => {
    // Empty ghost chips: rows only 4px apart (the gap). This is what the cap
    // measured as "still inside two rows" for twenty rows of chips.
    const ghost = Array.from({ length: 20 }, (_, i) => Math.floor(i / 5) * 4);
    expect(chipsBeforeMore(ghost)).toBe(9);
  });

  it('takes another row limit', () => {
    expect(chipsBeforeMore([0, 4, 8], 1)).toBe(0);
    expect(chipsBeforeMore([0, 4, 8], 3)).toBeNull();
  });
});

// A deadline card sits in an opacity wrapper, which fades whatever is drawn
// inside it and stacks it under the next card; the popover's list scrolls.
// So the deadline picker is portalled to the body, and the popover does not
// take a press on it for an outside click.
describe('DayViewAllDaySection deadline picker', () => {
  const target = { getBoundingClientRect: () => ({ left: 100, bottom: 50 }), contains: () => false };

  beforeEach(() => {
    fixture.picker = null;
    Object.assign(fixture.planner, {
      showDeadlinePicker: 'd', setShowDeadlinePicker: vi.fn(),
      longPressTimerRef: { current: null }, longPressTriggeredRef: { current: false },
    });
  });

  it('a chip opens it portalled, out of the card', () => {
    render();
    expect(fixture.picker).toMatchObject({ taskId: 'd', currentDeadline: dateStr, portal: true });
  });

  it('a press on it leaves the popover it was opened from open', () => {
    const listeners = {};
    const add = vi.spyOn(document, 'addEventListener').mockImplementation((type, fn) => { (listeners[type] ??= new Set()).add(fn); });
    const remove = vi.spyOn(document, 'removeEventListener').mockImplementation((type, fn) => { listeners[type]?.delete(fn); });
    try {
      fixture.planner.dayAllDayCollapsed = true;
      const r = render();
      act(() => byTestId(r, 'all-day-deadline-count')[0].props.onClick({ stopPropagation() {}, currentTarget: target }));
      expect(fixture.picker).toMatchObject({ taskId: 'd', portal: true });
      const press = (inPicker) => act(() => [...(listeners.mousedown ?? [])].forEach(fn => fn({
        target: { closest: (sel) => (inPicker && sel === '.deadline-picker-popover' ? {} : null) },
      })));
      press(true);
      expect(byTestId(r, 'all-day-popover')).toHaveLength(1);
      press(false);
      expect(byTestId(r, 'all-day-popover')).toHaveLength(0);
    } finally {
      add.mockRestore(); remove.mockRestore();
    }
  });
});
