import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import { SyncContext } from '../../context/SyncContext.jsx';
import ProjectCard from './ProjectCard.jsx';

// The project card's Today bar: a project's repeating tasks measured by the
// day, weighted by duration like the main bar and kept apart from it
// (agenda-core projectDayProgress). A project of repeating tasks alone used to
// show no bar at all, and ticking one moved nothing.

const TODAY = '2026-12-15';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const noop = () => {};

async function i18n() {
  const bundle = await loaders.en();
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return inst;
}

const planner = () => ({
  isMobile: false, isTablet: false, isLandscape: true, darkMode: false, use24HourClock: false,
  cardBg: 'bg-white', borderClass: 'border-stone-200', textPrimary: 'text-stone-900', textSecondary: 'text-stone-500', hoverBg: 'hover:bg-stone-100',
  tasks: [], unscheduledTasks: [], recurringTasks: [],
  setTasks: noop, setUnscheduledTasks: noop, reorderUnscheduledTasks: noop,
  openMobileEditTask: noop, scheduleTaskAtNextSlot: noop, postponeTask: noop, toggleComplete: noop, formatTime: (v) => v,
  getTodayStr: () => TODAY, currentTimeMinutes: 600,
  expandedNotesTaskId: null, setExpandedNotesTaskId: noop,
  updateTaskNotes: noop, addSubtask: noop, toggleSubtask: noop, deleteSubtask: noop, updateSubtaskTitle: noop,
  longPressTriggeredRef: { current: false }, longPressTimerRef: { current: null },
  mobileActiveTab: '', showDeadlinePicker: null, setShowDeadlinePicker: noop,
  pushUndo: noop, setUndoToast: noop,
});

const features = (projects) => ({
  goals: [], projects, goalsProjectsEnabled: true,
  deleteProject: noop, updateProject: noop, moveProject: noop, setPlannerProjectId: noop,
  generateAISubtasks: noop, aiSubtasksLoadingForTask: null, aiConfig: null,
  showGoalsDashboard: false, enterHyperGlanceMode: noop, isVisibleForUser: () => true,
});

const sync = { loadWikiNote: null, saveWikiNote: null, openInObsidian: null, obsidianConfig: { enabled: false }, bridgeHeartbeatRef: { current: null } };


const project = { id: 'p1', title: 'Repeat?', status: 'active', color: 'bg-blue-500' };
const series = (id, duration, extra = {}) => ({
  id, title: id, projectId: 'p1', duration, startTime: '09:00', isAllDay: true,
  recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [], ...extra,
});

const renderCard = async ({ tasks = [], unscheduledTasks = [], recurringTasks = [], proj = project } = {}) => renderToStaticMarkup(
  <I18nextProvider i18n={await i18n()}>
    <DayPlannerContext.Provider value={{ ...planner(), tasks, unscheduledTasks, recurringTasks }}>
      <FeaturesContext.Provider value={features([proj])}>
        <SyncContext.Provider value={sync}>
          <ProjectCard project={proj} onEditClick={noop} />
        </SyncContext.Provider>
      </FeaturesContext.Provider>
    </DayPlannerContext.Provider>
  </I18nextProvider>,
);

const todayBlock = (html) => {
  const at = html.indexOf('data-project-today');
  return at < 0 ? null : html.slice(at, at + 1500);
};
const barWidths = (html) => [...html.matchAll(/style="width:(\d+)%"/g)].map((m) => Number(m[1]));

describe('the project card\'s Today bar', () => {
  it('a project of repeating tasks alone gets a bar, weighted by duration', async () => {
    const html = await renderCard({ recurringTasks: [
      series('App 1', 45, { completedDates: [TODAY] }),
      series('App 2', 20),
      series('App 3', 15),
    ] });
    const block = todayBlock(html);
    expect(block).not.toBeNull();
    expect(block).toContain('Today 1/3');
    expect(block).toContain('45m of 1h 20m');
    // 45 of 80 minutes: 56%, the only bar on a card with no one-off tasks.
    expect(barWidths(html)).toEqual([56]);
  });

  it('sits beside the main bar, which keeps the one-off tasks alone', async () => {
    const html = await renderCard({
      unscheduledTasks: [{ id: 'one', title: 'Set up', projectId: 'p1', duration: 60, completed: true }, { id: 'two', title: 'Write', projectId: 'p1', duration: 60, completed: false }],
      recurringTasks: [series('Daily', 30)],
    });
    expect(html).toContain('1/2 tasks');
    expect(todayBlock(html)).toContain('Today 0/1');
    // Main bar 50% (one of two one-off hours), Today bar 0%.
    expect(barWidths(html)).toEqual([50, 0]);
  });

  it('is not drawn on a day none of the project\'s series occurs', async () => {
    const html = await renderCard({ recurringTasks: [series('Later', 30, { recurrence: { type: 'daily', startDate: '2026-12-20' } })] });
    expect(todayBlock(html)).toBeNull();
  });

  it('is hidden by the card\'s eyeball toggle, like the main bar', async () => {
    const html = await renderCard({ proj: { ...project, detailsHidden: true }, recurringTasks: [series('App 1', 45)] });
    expect(todayBlock(html)).toBeNull();
  });
});
