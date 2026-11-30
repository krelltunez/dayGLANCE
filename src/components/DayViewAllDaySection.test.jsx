// DAY's all-day section condenses to WEEK-style counts and back.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';

const fixture = vi.hoisted(() => ({ planner: {}, features: {} }));
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => fixture.planner }));
vi.mock('../context/FeaturesContext.jsx', () => ({ useFeaturesCtx: () => fixture.features }));
vi.mock('../context/SyncContext.jsx', () => ({ useSyncCtx: () => ({}) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts = {}) => (opts.count !== undefined ? `${key}(${opts.count})` : key) }),
}));
vi.mock('./AllDayTaskCard.jsx', () => ({ default: ({ task }) => <div data-card={task.id}>{task.title}</div> }));
vi.mock('./DeadlinePickerPopover.jsx', () => ({ default: () => null }));
vi.mock('./NotesSubtasksPanel.jsx', () => ({ default: () => null }));

import DayViewAllDaySection from './DayViewAllDaySection.jsx';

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
