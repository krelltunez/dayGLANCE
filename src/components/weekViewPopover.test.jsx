import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';

// #2614: WEEK's card for a task is the task as it is now. A click on its
// energy leaf or its tick was saved, and the chip behind it changed, but the
// card kept the task it opened with until it was closed and opened again.

const fixture = vi.hoisted(() => ({ ctx: {}, features: {} }));
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => fixture.ctx }));
vi.mock('../context/FeaturesContext.jsx', () => ({ useFeaturesCtx: () => fixture.features }));
vi.mock('../context/SyncContext.jsx', () => ({ useSyncCtx: () => ({}) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock('./DayWindowMarkers.jsx', () => ({ default: () => null }));
vi.mock('../hooks/useTimelineZoom.js', () => ({ default: () => 1 }));
vi.mock('../hooks/useWeekViewHourHeight.js', () => ({ default: () => 60 }));
vi.mock('react-dom', async (importOriginal) => ({ ...(await importOriginal()), createPortal: (node) => node }));
vi.mock('./TaskCardPopover.jsx', () => ({
  default: ({ task }) => <div data-card-popover={task.id} data-energy={task.energy || ''} data-done={task.completed ? 'yes' : 'no'}>{task.title}</div>,
}));

import WeekView from './WeekView.jsx';

const MON = '2026-12-21';
const at = (s) => new Date(`${s}T12:00:00`);
const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const pad = (n) => String(n).padStart(2, '0');
const dateStrOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const routine = (over = {}) => ({ id: 'r1', title: 'Morning routine & coffee #health', date: MON, startTime: '07:00', duration: 60, color: 'bg-blue-500', ...over });

function setup(tasks) {
  const forDate = (d) => tasks.filter((t) => t.date === dateStrOf(d));
  const noop = () => {};
  fixture.ctx = {
    darkMode: false, use24HourClock: true, isTablet: false,
    borderClass: '', textSecondary: '', textPrimary: '', cardBg: '', hoverBg: '',
    currentTime: at('2026-10-01'),
    formatTime: (v) => v, timeToMinutes: toMin, minutesToTime: (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`,
    getTasksForDate: forDate, getDayDisplayForDate: forDate, getContinuationsForDate: () => [],
    getTaskCalendarStyle: () => ({}),
    conflicts: [], tasks,
    setTaskRef: () => noop,
    calculateConflictPosition: () => ({ left: 2, right: 2, width: null }),
    calendarRef: { current: null }, stickyHeaderRef: { current: null }, timeGridRef: { current: null },
    longPressTimerRef: { current: null }, longPressTriggeredRef: { current: false },
    weekViewDates: [at(MON)], weekTimelineStartHour: 0, weekTimelineEndHour: 24,
    expandedNotesTaskId: null, setExpandedNotesTaskId: noop,
    frameResizingRef: { current: false },
  };
  fixture.features = {
    getFrameInstancesForDate: () => [], computeAvailableSlots: () => [],
    hgVisibleProjects: [], todayRoutines: [], routineCompletions: {}, projects: [],
  };
}

beforeEach(() => {
  const target = () => Object.assign(new EventTarget(), { querySelector: () => null });
  globalThis.document = Object.assign(target(), { body: target() });
  globalThis.window = Object.assign(target(), { innerWidth: 1200, innerHeight: 800 });
});
afterEach(() => { delete globalThis.document; delete globalThis.window; });

const chipOf = (r, id) => r.root.find((n) => n.type === 'div' && n.props['data-task-id'] === id && typeof n.props.onClick === 'function');
const card = (r) => r.root.findAll((n) => n.props['data-card-popover'] !== undefined)[0] || null;
const click = async (node) => {
  await act(async () => {
    node.props.onClick({ stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 100, right: 200, top: 120, bottom: 180, width: 100, height: 60 }) } });
  });
};
async function mount() {
  let r;
  await act(async () => { r = create(<WeekView />); });
  return r;
}
const redraw = async (r, tasks) => { setup(tasks); await act(async () => { r.update(<WeekView />); }); };

describe('WEEK task card', () => {
  it('shows the energy and the tick as they are now, not as they were when it opened', async () => {
    setup([routine()]);
    const r = await mount();
    await click(chipOf(r, 'r1'));
    expect(card(r).props).toMatchObject({ 'data-card-popover': 'r1', 'data-energy': '', 'data-done': 'no' });

    await redraw(r, [routine({ energy: 'effort' })]);
    expect(card(r).props['data-energy']).toBe('effort');

    await redraw(r, [routine({ energy: 'effort', completed: true })]);
    expect(card(r).props['data-done']).toBe('yes');
  });

  it('closes once its task is gone', async () => {
    setup([routine(), routine({ id: 'r2', title: 'Other', startTime: '09:00' })]);
    const r = await mount();
    await click(chipOf(r, 'r1'));
    expect(card(r)).not.toBeNull();
    await redraw(r, [routine({ id: 'r2', title: 'Other', startTime: '09:00' })]);
    expect(card(r)).toBeNull();
    // Put back, it stays closed: the card does not reopen on its own.
    await redraw(r, [routine(), routine({ id: 'r2', title: 'Other', startTime: '09:00' })]);
    expect(card(r)).toBeNull();
  });
});
