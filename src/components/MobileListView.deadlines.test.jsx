import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../locales.js';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../context/FeaturesContext.jsx';
import MobileListView from './MobileListView.jsx';

// The phone's LIST left a day's deadline tasks out: its all-day row read
// all-day tasks, series chips and routines only. They now sit there behind a
// count, as in the collapsed desktop rows ("3 deadlines"); a tap lays them
// out as pills, each ticked off from its ring or opened from its title.

let inst;
beforeAll(async () => {
  const bundle = await loaders.en();
  inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const DAY = '2026-12-17';
const pad = (n) => String(n).padStart(2, '0');
const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const noop = () => {};
const due = (id, title) => ({ id, title, color: 'bg-rose-500', deadline: DAY, completed: false, duration: 30 });
const DEADLINES = [due('d1', 'Renew passport'), due('d2', 'Send invoice')];

function tree({ deadlines = DEADLINES, allDay = [], spies = {} } = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${DAY}T08:00:00`));
  const planner = {
    selectedDate: new Date(`${DAY}T12:00:00`), currentTime: new Date(`${DAY}T08:00:00`),
    tasks: allDay, setTasks: noop, unscheduledTasks: deadlines, setUnscheduledTasks: noop, expandedRecurringTasks: [],
    calendarRef: { current: null }, mobileDateHeaderRef: { current: null }, use24HourClock: true,
    darkMode: false, cardBg: '', borderClass: '', textPrimary: '', textSecondary: '',
    formatTime: (t) => t, timeToMinutes: toMin, minutesToTime: (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`,
    getTasksForDate: () => allDay, getCalendarTasksForDate: () => allDay, getContinuationsForDate: () => [],
    getDeadlineTasksForDate: (dateStr) => deadlines.filter((t) => t.deadline === dateStr && !t.completed),
    getTaskCalendarStyle: () => ({}),
    toggleComplete: spies.toggleComplete ?? noop, postponeTask: noop, moveToInbox: noop,
    openMobileEditTask: spies.openMobileEditTask ?? noop,
    setExpandedNotesTaskId: noop, pushUndo: noop, playUISound: noop,
    listEndOfDayTime: null, filteredUnscheduledTasks: [],
    isEventSkipped: () => false,
  };
  const features = {
    routinesEnabled: false, todayRoutines: [], setTodayRoutines: noop, routineCompletions: {}, toggleRoutineCompletion: noop,
    projects: [], hgVisibleProjects: [], enterHyperGlanceMode: noop, setPendingEditProjectId: noop, updateProject: noop,
    getFrameInstancesForDate: () => [], computeAvailableSlots: () => [], setFrameContextMenu: noop,
  };
  return (
    <I18nextProvider i18n={inst}>
      <DayPlannerContext.Provider value={planner}>
        <FeaturesContext.Provider value={features}>
          <MobileListView hideInboxHandle />
        </FeaturesContext.Provider>
      </DayPlannerContext.Provider>
    </I18nextProvider>
  );
}

const countPill = (html) => html.match(/<button[^>]*data-list-deadline-count[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';

describe('deadlines in the phone LIST\'s all-day row', () => {
  // MUTATION: drop `deadlineTasks.length > 0` from the row's condition and
  // a day with only deadlines has no row, and no count.
  it('a day with only deadlines has the row, with a count of them and nothing laid out yet', () => {
    const html = renderToStaticMarkup(tree());
    expect(html).toContain('All Day');
    expect(countPill(html)).toContain('2 deadlines');
    expect(countPill(html)).toContain('aria-expanded="false"');
    expect(html).not.toContain('data-list-deadline=');
  });

  it('one deadline reads in the singular, beside the day\'s all-day tasks', () => {
    const allDay = [{ id: 'a1', title: 'Holiday', date: DAY, isAllDay: true, color: 'bg-blue-500', completed: false }];
    const html = renderToStaticMarkup(tree({ deadlines: [due('d1', 'Renew passport')], allDay }));
    expect(countPill(html)).toContain('1 deadline<');
    expect(html).toContain('Holiday');
  });

  it('no deadlines, no count, and no row for a day without all-day items', () => {
    const html = renderToStaticMarkup(tree({ deadlines: [] }));
    expect(html).not.toContain('data-list-deadline-count');
    expect(html).not.toContain('All Day');
  });

  // MUTATION: pass no `true` and the task is looked for among the scheduled
  // ones; drop the title's onOpen and the editor never opens.
  it('a tap lays them out; the ring completes the Inbox task, the title opens it', () => {
    const toggleComplete = vi.fn();
    const openMobileEditTask = vi.fn();
    // No DOM here: the view's mount effects add listeners and read the window.
    const target = { addEventListener: noop, removeEventListener: noop };
    vi.stubGlobal('document', { ...target, body: {}, querySelector: () => null, getElementById: () => null });
    vi.stubGlobal('window', { ...target, innerHeight: 800, innerWidth: 400, requestAnimationFrame: () => 0, cancelAnimationFrame: noop, scrollTo: noop });
    let root;
    act(() => { root = create(tree({ spies: { toggleComplete, openMobileEditTask } }), { createNodeMock: () => ({ scrollIntoView: noop, getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 }), addEventListener: noop, removeEventListener: noop }) }); });
    const count = () => root.root.find((n) => n.type === 'button' && n.props['data-list-deadline-count'] !== undefined);
    act(() => count().props.onClick());
    expect(count().props['aria-expanded']).toBe(true);
    const pills = root.root.findAll((n) => n.type === 'span' && n.props['data-list-deadline']);
    expect(pills.map((p) => p.props['data-list-deadline'])).toEqual(['d1', 'd2']);

    const ring = root.root.find((n) => n.type === 'button' && n.props['data-list-deadline-complete'] === 'd2');
    act(() => ring.props.onClick({ stopPropagation: noop }));
    expect(toggleComplete).toHaveBeenCalledWith('d2', true);
    expect(openMobileEditTask).not.toHaveBeenCalled();

    const title = root.root.find((n) => n.type === 'button' && n.props['data-list-deadline-open'] === 'd1');
    act(() => title.props.onClick({ stopPropagation: noop }));
    expect(openMobileEditTask).toHaveBeenCalledWith(DEADLINES[0], true);
    expect(toggleComplete).toHaveBeenCalledTimes(1);

    act(() => count().props.onClick());
    expect(root.root.findAll((n) => n.type === 'span' && n.props['data-list-deadline'])).toHaveLength(0);
    act(() => root.unmount());
  });
});
