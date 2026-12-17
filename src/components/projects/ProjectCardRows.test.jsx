import React from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import { SyncContext } from '../../context/SyncContext.jsx';
import ProjectCard from './ProjectCard.jsx';
import ProjectPlanner from './ProjectPlanner.jsx';
import SchedTaskCard from '../sched/SchedTaskCard.jsx';

// A project's repeating tasks beside its other tasks: on the card a row with
// the others' columns, its notes button and a repeat icon that names the
// cadence; in the PLANNER the SCHED card every other task there is. Where
// the columns land is measured in test/layout/projectCardRows.layout.js.

// The card portals its notes panel to the body; here it renders in place, so
// the test can read what the card hands it.
vi.mock('react-dom', async (importOriginal) => ({ ...(await importOriginal()), createPortal: (node) => node }));
// The panel itself is tested on its own (NotesSubtasksPanel.*.test.jsx).
vi.mock('../NotesSubtasksPanel.jsx', () => ({ default: function NotesSubtasksPanel() { return null; } }));
// The Planner scrolls its selection into view through CSS.escape.
globalThis.CSS = globalThis.CSS || { escape: (v) => String(v) };

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

const noop = () => {};
const TODAY = '2026-12-16'; // a Wednesday

// The Planner finds a series' next day from the clock (getNextOccurrence), not
// from the context's getTodayStr, so the clock is pinned to TODAY as well:
// left real, the test read tomorrow's date from 2026-12-17 on.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 16, 10, 0)); });
afterAll(() => { vi.useRealTimers(); });
const PROJECT = { id: 'p1', title: 'Apps', color: 'bg-emerald-500', status: 'active' };
const series = (id, over = {}) => ({
  id, title: id, projectId: 'p1', duration: 45, isAllDay: true, startTime: '00:00', color: 'bg-emerald-500',
  recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [], exceptions: {}, notes: '', subtasks: [], ...over,
});
const DAILY = series('daily', { notes: 'Streak: 40 days' });
// Mondays: not today.
const WEEKLY = series('weekly', { recurrence: { type: 'weekly', daysOfWeek: [1], startDate: '2026-12-07' } });

async function mount(node, { setExpandedNotesTaskId = noop, expandedNotesTaskId = null, openMobileEditTask = noop, recurringTasks = [DAILY, WEEKLY] } = {}) {
  const bundle = await loaders.en();
  const i18n = i18next.createInstance();
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  let root;
  await act(async () => {
    root = create(
      <I18nextProvider i18n={i18n}>
        <DayPlannerContext.Provider value={{
          isMobile: false, isTablet: false, isLandscape: true, darkMode: false, use24HourClock: false,
          cardBg: '', borderClass: '', textPrimary: '', textSecondary: '', hoverBg: '',
          tasks: [], unscheduledTasks: [], recurringTasks,
          setTasks: noop, setUnscheduledTasks: noop, setRecurringTasks: noop, reorderUnscheduledTasks: noop,
          openMobileEditTask, scheduleTaskAtNextSlot: noop, postponeTask: noop, toggleComplete: noop, formatTime: (v) => v,
          getTodayStr: () => TODAY, currentTimeMinutes: 600, currentTime: new Date(2026, 11, 16, 10, 0),
          expandedNotesTaskId, setExpandedNotesTaskId,
          updateTaskNotes: noop, addSubtask: noop, toggleSubtask: noop, deleteSubtask: noop, updateSubtaskTitle: noop,
          longPressTriggeredRef: { current: false }, longPressTimerRef: { current: null },
          mobileActiveTab: '', showDeadlinePicker: null, setShowDeadlinePicker: noop,
          pushUndo: noop, setUndoToast: noop,
        }}>
          <FeaturesContext.Provider value={{
            goals: [], projects: [PROJECT], areas: [], goalsProjectsEnabled: true, multiUserEnabled: false, users: [],
            deleteProject: noop, updateProject: noop, moveProject: noop, setPlannerProjectId: noop,
            generateAISubtasks: noop, aiSubtasksLoadingForTask: null, aiConfig: null,
            showGoalsDashboard: true, enterHyperGlanceMode: noop, isVisibleForUser: () => true,
          }}>
            <SyncContext.Provider value={{ loadWikiNote: null, saveWikiNote: null, openInObsidian: null, obsidianConfig: { enabled: false }, bridgeHeartbeatRef: { current: null } }}>
              {node}
            </SyncContext.Provider>
          </FeaturesContext.Provider>
        </DayPlannerContext.Provider>
      </I18nextProvider>,
      { createNodeMock: () => ({ focus: noop, scrollIntoView: noop, addEventListener: noop, removeEventListener: noop, querySelector: () => null }) },
    );
  });
  return root.root;
}

const seriesRow = (root, id) => root.find((n) => n.type === 'div' && n.props['data-project-series'] === id);

describe('a repeating row on the project card', () => {
  it('has a notes button, which opens the notes of today\'s occurrence', async () => {
    const setExpandedNotesTaskId = vi.fn();
    const root = await mount(<ProjectCard project={PROJECT} onEditClick={noop} />, { setExpandedNotesTaskId });
    const notes = seriesRow(root, 'daily').find((n) => n.type === 'button' && n.props['data-row-notes']);
    await act(async () => { notes.props.onClick({ stopPropagation: noop }); });
    const [updater] = setExpandedNotesTaskId.mock.calls[0];
    expect(updater(null)).toBe(`recurring-daily-${TODAY}`);
  });

  it('opens the card\'s notes panel on that occurrence, with the series\' notes', async () => {
    // The portal's target; the portal itself renders in place here.
    globalThis.document = { body: {}, addEventListener: noop, removeEventListener: noop };
    try {
      const root = await mount(<ProjectCard project={PROJECT} onEditClick={noop} />, { expandedNotesTaskId: `recurring-daily-${TODAY}` });
      const panel = root.find((n) => n.type?.name === 'NotesSubtasksPanel');
      expect(panel.props.task).toMatchObject({ id: `recurring-daily-${TODAY}`, notes: 'Streak: 40 days', recurringTemplateId: 'daily' });
    } finally {
      delete globalThis.document;
    }
  });

  it('shows a repeat icon that names the cadence, on a day it occurs and on one it does not', async () => {
    const root = await mount(<ProjectCard project={PROJECT} onEditClick={noop} />);
    const icon = (id) => seriesRow(root, id).find((n) => n.props['data-row-status-icon']);
    expect(icon('daily').props.title).toBe('Every day');
    expect(icon('weekly').props.title).toBe('Weekly on Mon');
    // Not today: no checkbox, but its place stays.
    expect(seriesRow(root, 'weekly').findAll((n) => n.type === 'button' && /Mark/.test(n.props['aria-label'] || ''))).toHaveLength(0);
    expect(seriesRow(root, 'daily').findAll((n) => n.type === 'button' && /Mark/.test(n.props['aria-label'] || ''))).toHaveLength(1);
  });
});

// The owner's case: a project task made to repeat every year on 1 January,
// assigned to one member. On 16 December the card's row opened the editor on
// today, a day the series does not occur: the form showed 16 December and no
// one assigned, and saving it moved the series to 16 December. The row opens
// the next occurrence, as the Planner's card does, and names its day.
describe('a repeating row on a day it does not occur', () => {
  const YEARLY = series('yearly', {
    recurrence: { type: 'yearly', startDate: '2026-01-01' }, duration: 60, assignedUserSyncIds: ['jason'],
  });

  // MUTATION: open on today again (seriesDate → todayStr) and this fails.
  it('opens the editor on the next occurrence, with its assignment', async () => {
    const openMobileEditTask = vi.fn();
    const root = await mount(<ProjectCard project={PROJECT} onEditClick={noop} />, { openMobileEditTask, recurringTasks: [YEARLY] });
    const title = seriesRow(root, 'yearly').find((n) => n.type === 'button' && !n.props['data-row-notes'] && !/Mark/.test(n.props['aria-label'] || ''));
    await act(async () => { title.props.onClick(); });
    expect(openMobileEditTask.mock.calls[0][0]).toMatchObject({
      id: 'recurring-yearly-2027-01-01', date: '2027-01-01', recurringTemplateId: 'yearly', assignedUserSyncIds: ['jason'],
    });
  });

  // MUTATION: drop `nextLabel` and this fails.
  it('names the day it next occurs where its checkbox would be', async () => {
    const root = await mount(<ProjectCard project={PROJECT} onEditClick={noop} />, { recurringTasks: [YEARLY, DAILY] });
    const next = seriesRow(root, 'yearly').find((n) => n.props['data-row-next']);
    expect(next.props['data-row-next']).toBe('2027-01-01');
    expect(next.children.join('')).toBe('Jan 1');
    expect(seriesRow(root, 'yearly').findAll((n) => n.type === 'button' && /Mark/.test(n.props['aria-label'] || ''))).toHaveLength(0);
    // Today: the checkbox, and no day named.
    expect(seriesRow(root, 'daily').findAll((n) => n.props['data-row-next'])).toHaveLength(0);
  });

  // MUTATION: give the card's notes panel today's occurrence again and this fails.
  it('its notes button opens that occurrence', async () => {
    const setExpandedNotesTaskId = vi.fn();
    const root = await mount(<ProjectCard project={PROJECT} onEditClick={noop} />, { setExpandedNotesTaskId });
    const notes = seriesRow(root, 'weekly').find((n) => n.type === 'button' && n.props['data-row-notes']);
    await act(async () => { notes.props.onClick({ stopPropagation: noop }); });
    expect(setExpandedNotesTaskId.mock.calls[0][0](null)).toBe('recurring-weekly-2026-12-21');
  });
});

describe('a repeating task in the PLANNER', () => {
  it('is a SCHED card on the next day it occurs, named where that is not today', async () => {
    const root = await mount(<ProjectPlanner project={PROJECT} onClose={noop} />);
    const cards = root.findAllByType(SchedTaskCard).filter((c) => c.props.task.isRecurring);
    expect(cards.map((c) => c.props.task.id)).toEqual([`recurring-daily-${TODAY}`, 'recurring-weekly-2026-12-21']);
    expect(cards[0].props.dateLabel).toBeNull();
    expect(cards[1].props.dateLabel).toBe('Mon, Dec 21');
  });

  it('opens the editor on that occurrence', async () => {
    const openMobileEditTask = vi.fn();
    const root = await mount(<ProjectPlanner project={PROJECT} onClose={noop} />, { openMobileEditTask });
    const card = root.findAll((n) => n.type === 'div' && n.props['data-sched-task'] === 'recurring-weekly-2026-12-21')[0];
    await act(async () => { card.props.onClick(); });
    expect(openMobileEditTask.mock.calls[0][0]).toMatchObject({ id: 'recurring-weekly-2026-12-21', recurringTemplateId: 'weekly', date: '2026-12-21' });
  });

  it('names its cadence on the card\'s repeat icon', async () => {
    const root = await mount(<ProjectPlanner project={PROJECT} onClose={noop} />);
    const icons = root.findAll((n) => n.type === 'span' && n.props['data-sched-repeat']);
    expect(icons.map((i) => i.props.title)).toEqual(['Every day', 'Weekly on Mon']);
  });
});
