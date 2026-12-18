import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import { SyncContext } from '../../context/SyncContext.jsx';
import ProjectCard from './ProjectCard.jsx';
import { ProjectForm } from '../goals/GoalDashboard.jsx';

// A repeating project (utils/repeatingProject.js): the form sets its cadence,
// the card shows it, and a task added on the card is a series on it.

// A Wednesday; the project's Fridays run from 12-04.
const TODAY = '2026-12-16';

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

const planner = (extra = {}) => ({
  isMobile: false, isTablet: false, isLandscape: true, darkMode: false, use24HourClock: false,
  cardBg: 'bg-white', borderClass: 'border-stone-200', textPrimary: 'text-stone-900', textSecondary: 'text-stone-500', hoverBg: 'hover:bg-stone-100',
  tasks: [], unscheduledTasks: [], recurringTasks: [],
  setTasks: noop, setUnscheduledTasks: noop, setRecurringTasks: noop, reorderUnscheduledTasks: noop,
  openMobileEditTask: noop, scheduleTaskAtNextSlot: noop, postponeTask: noop, toggleComplete: noop, formatTime: (v) => v,
  getTodayStr: () => TODAY, currentTimeMinutes: 600,
  expandedNotesTaskId: null, setExpandedNotesTaskId: noop,
  updateTaskNotes: noop, addSubtask: noop, toggleSubtask: noop, deleteSubtask: noop, updateSubtaskTitle: noop,
  longPressTriggeredRef: { current: false }, longPressTimerRef: { current: null },
  mobileActiveTab: '', showDeadlinePicker: null, setShowDeadlinePicker: noop,
  pushUndo: noop, setUndoToast: noop,
  ...extra,
});

const features = (projects) => ({
  goals: [], projects, goalsProjectsEnabled: true, multiUserEnabled: false, users: [], areas: [],
  deleteProject: noop, updateProject: noop, moveProject: noop, setPlannerProjectId: noop,
  generateAISubtasks: noop, aiSubtasksLoadingForTask: null, aiConfig: null,
  showGoalsDashboard: false, enterHyperGlanceMode: noop, isVisibleForUser: () => true,
});

const sync = { loadWikiNote: null, saveWikiNote: null, openInObsidian: null, obsidianConfig: { enabled: false }, bridgeHeartbeatRef: { current: null } };

const wrap = async (node, { projects = [], plan = {} } = {}) => (
  <I18nextProvider i18n={await i18n()}>
    <DayPlannerContext.Provider value={planner(plan)}>
      <FeaturesContext.Provider value={features(projects)}>
        <SyncContext.Provider value={sync}>{node}</SyncContext.Provider>
      </FeaturesContext.Provider>
    </DayPlannerContext.Provider>
  </I18nextProvider>
);

const weeklyFri = { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-04' };
const repeating = { id: 'p1', title: 'Weekly review', status: 'active', color: 'bg-blue-500', recurrence: weeklyFri, taskDefaults: { duration: 20 } };
const plain = { id: 'p1', title: 'Roof', status: 'active', color: 'bg-blue-500' };

const mount = async (node, ctx) => {
  let renderer;
  await act(async () => { renderer = create(await wrap(node, ctx)); });
  return renderer.root;
};

// Applies a state updater to `list` and returns the result.
const applied = (setter, list = []) => setter.mock.calls.reduce((acc, [fn]) => (typeof fn === 'function' ? fn(acc) : fn), list);

const repeatSwitch = (root) => root.findAll((n) => n.type === 'button' && n.props['data-quick-add-repeat'])[0];

async function quickAdd(proj, { once = false } = {}) {
  const setRecurringTasks = vi.fn();
  const setUnscheduledTasks = vi.fn();
  const root = await mount(<ProjectCard project={proj} onEditClick={noop} />, { projects: [proj], plan: { setRecurringTasks, setUnscheduledTasks } });
  const opener = root.findAll((n) => n.type === 'button' && (n.children || []).includes('Add task'))[0];
  await act(async () => { opener.props.onClick(); });
  expect(opener).toBeTruthy();
  const form = root.findAll((n) => n.type === 'form')[0];
  const input = form.findByType('input');
  await act(async () => { input.props.onChange({ target: { value: 'Inbox zero' } }); });
  const before = repeatSwitch(root)?.props['data-quick-add-repeat'];
  if (once) await act(async () => { repeatSwitch(root).props.onClick(); });
  await act(async () => { root.findAll((n) => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); });
  // The field closes on add; open it again to read the switch it comes back with.
  await act(async () => { root.findAll((n) => n.type === 'button' && (n.children || []).includes('Add task'))[0].props.onClick(); });
  const after = repeatSwitch(root)?.props['data-quick-add-repeat'];
  return { recurring: applied(setRecurringTasks), unscheduled: applied(setUnscheduledTasks), before, after };
}

describe('the project card of a repeating project', () => {
  it('shows the cadence under the title', async () => {
    const html = renderToStaticMarkup(await wrap(<ProjectCard project={repeating} onEditClick={noop} />, { projects: [repeating] }));
    const at = html.indexOf('data-project-repeat');
    expect(at).toBeGreaterThan(-1);
    expect(html.slice(at, at + 600)).toContain('Weekly on Fri<');
    const none = renderToStaticMarkup(await wrap(<ProjectCard project={plain} onEditClick={noop} />, { projects: [plain] }));
    expect(none).not.toContain('data-project-repeat');
  });

  it('adds a task as an all-day series on the cadence, with the project defaults', async () => {
    const { recurring, unscheduled } = await quickAdd(repeating);
    expect(unscheduled).toEqual([]);
    expect(recurring).toHaveLength(1);
    expect(recurring[0]).toMatchObject({
      title: 'Inbox zero', duration: 20, projectId: 'p1', isAllDay: true, startTime: '00:00',
      recurrence: { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-18' },
      completedDates: [],
    });
  });

  it('adds a one-off to a project that does not repeat, as before, with no repeat switch', async () => {
    const { recurring, unscheduled, before } = await quickAdd(plain);
    expect(before).toBeUndefined();
    expect(recurring).toEqual([]);
    expect(unscheduled).toHaveLength(1);
    expect(unscheduled[0]).toMatchObject({ title: 'Inbox zero', projectId: 'p1', isAllDay: false });
  });

  it('adds a one-off when the repeat switch is tapped off, and the switch is on again for the next task', async () => {
    const { recurring, unscheduled, before, after } = await quickAdd(repeating, { once: true });
    expect(before).toBe('on');
    expect(recurring).toEqual([]);
    expect(unscheduled).toHaveLength(1);
    expect(unscheduled[0]).toMatchObject({ title: 'Inbox zero', projectId: 'p1', isAllDay: false, duration: 20 });
    expect(after).toBe('on');
  });

  it('counts a one-off dated today in the Today bar, beside the repeating tasks', async () => {
    const series = { id: 's1', title: 'Duolingo', projectId: 'p1', duration: 45, isAllDay: true, startTime: '00:00',
      recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [TODAY] };
    const tasks = [
      { id: 'x', title: 'Extra', projectId: 'p1', date: TODAY, duration: 15, completed: false },
      { id: 'y', title: 'Tomorrow', projectId: 'p1', date: '2026-12-17', duration: 60, completed: false },
    ];
    const today = (html) => html.slice(html.indexOf('data-project-today'), html.indexOf('data-project-today') + 1200);
    const html = renderToStaticMarkup(await wrap(<ProjectCard project={repeating} onEditClick={noop} />, { projects: [repeating], plan: { recurringTasks: [series], tasks } }));
    expect(today(html)).toContain('1/2');
    expect(today(html)).toContain('45m');
    expect(today(html)).toContain('1h');
    // In a project that does not repeat, the bar is its repeating tasks alone.
    const plainHtml = renderToStaticMarkup(await wrap(<ProjectCard project={plain} onEditClick={noop} />, { projects: [plain], plan: { recurringTasks: [series], tasks } }));
    expect(today(plainHtml)).toContain('1/1');
  });

  it('shows an all-day repeating task\'s duration on its row', async () => {
    const series = { id: 's1', title: 'Duolingo', projectId: 'p1', duration: 45, isAllDay: true, startTime: '00:00',
      recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [] };
    const html = renderToStaticMarkup(await wrap(<ProjectCard project={repeating} onEditClick={noop} />, { projects: [repeating], plan: { recurringTasks: [series] } }));
    const row = html.slice(html.indexOf('>Duolingo<'));
    expect(row.slice(0, 400)).toContain('>45m<');
  });
});

describe('the project form Repeat field', () => {
  const select = (root) => root.find((n) => n.type === 'select' && n.props.id === 'project-repeat');
  const startInput = (root) => root.findAll((n) => n.type === 'input' && n.props['data-project-repeat-start'])[0];
  const options = (root) => select(root).findAllByType('option').map((o) => o.children.join(''));
  const submit = async (root, title) => {
    if (title) {
      const titleInput = root.findAll((n) => n.type === 'input' && n.props.type !== 'date')[0];
      await act(async () => { titleInput.props.onChange({ target: { value: title } }); });
    }
    await act(async () => { root.findByType('form').props.onSubmit({ preventDefault() {} }); });
  };

  it('saves a cadence picked for a new project, from the first day chosen', async () => {
    const onSave = vi.fn();
    const root = await mount(<ProjectForm goals={[]} onSave={onSave} onCancel={noop} />);
    expect(startInput(root)).toBeUndefined();
    const weekly = options(root).indexOf('Every week on Wednesday');
    expect(weekly).toBeGreaterThan(0);
    await act(async () => { select(root).props.onChange({ target: { value: String(weekly) } }); });
    // The first day moves the day of the week with it.
    await act(async () => { startInput(root).props.onChange({ target: { value: '2026-12-18' } }); });
    expect(options(root)).toContain('Every week on Friday');
    await submit(root, 'Weekly review');
    expect(onSave.mock.calls[0][0]).toMatchObject({ title: 'Weekly review', recurrence: { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-18' } });
  });

  it('prefills a repeating project and turns repeat off with None', async () => {
    const onSave = vi.fn();
    const root = await mount(<ProjectForm initial={repeating} goals={[]} onSave={onSave} onCancel={noop} />, { projects: [repeating] });
    expect(select(root).props.value).toBe(String(options(root).indexOf('Every week on Friday')));
    expect(startInput(root).props.value).toBe('2026-12-04');
    await act(async () => { select(root).props.onChange({ target: { value: '0' } }); });
    await submit(root);
    const saved = onSave.mock.calls[0][0];
    expect('recurrence' in saved).toBe(true);
    expect(saved.recurrence).toBeUndefined();
  });

  it('keeps a cadence no preset reads', async () => {
    const onSave = vi.fn();
    const mwf = { ...repeating, recurrence: { type: 'weekly', daysOfWeek: [1, 3, 5], startDate: '2026-12-04' } };
    const root = await mount(<ProjectForm initial={mwf} goals={[]} onSave={onSave} onCancel={noop} />, { projects: [mwf] });
    expect(select(root).props.value).toBe('own');
    await submit(root);
    expect(onSave.mock.calls[0][0].recurrence).toEqual(mwf.recurrence);
  });
});

describe("the project form's choice for its series on the calendar", () => {
  const select = (root) => root.find((n) => n.type === 'select' && n.props.id === 'project-repeat');
  const mode = (root) => root.findAll((n) => n.type === 'select' && n.props.id === 'project-series-calendar')[0];
  const choose = async (root, value) => { await act(async () => { mode(root).props.onChange({ target: { value } }); }); };
  const submit = async (root) => { await act(async () => { root.findByType('form').props.onSubmit({ preventDefault() {} }); }); };
  const text = (root) => root.findAll((n) => n.type === 'div' && n.props['data-project-series-calendar'])[0]
    .findAllByType('p').map((p) => p.children.join('')).join(' ');

  it('is offered only while the project repeats, each task by default', async () => {
    const plainRoot = await mount(<ProjectForm initial={plain} goals={[]} onSave={noop} onCancel={noop} />, { projects: [plain] });
    expect(mode(plainRoot)).toBeUndefined();
    const root = await mount(<ProjectForm initial={repeating} goals={[]} onSave={noop} onCancel={noop} />, { projects: [repeating] });
    expect(mode(root).props.value).toBe('each');
    expect(mode(root).findAllByType('option').map((o) => o.props.value)).toEqual(['each', 'summary', 'hidden']);
    await choose(root, 'summary');
    expect(text(root)).toContain('One chip for the project on each day');
    await choose(root, 'hidden');
    expect(text(root)).toContain('They appear only on the project card');
  });

  it('saves the field only away from each task, and only on a repeating project', async () => {
    const onSave = vi.fn();
    const root = await mount(<ProjectForm initial={repeating} goals={[]} onSave={onSave} onCancel={noop} />, { projects: [repeating] });
    await submit(root);
    expect(onSave.mock.calls[0][0].seriesOnCalendar).toBeUndefined();
    await choose(root, 'summary');
    await submit(root);
    expect(onSave.mock.calls[1][0].seriesOnCalendar).toBe('summary');
    await choose(root, 'hidden');
    await submit(root);
    expect(onSave.mock.calls[2][0].seriesOnCalendar).toBe('hidden');
    // Repeat turned off: the choice goes, and so does the field.
    await act(async () => { select(root).props.onChange({ target: { value: '0' } }); });
    expect(mode(root)).toBeUndefined();
    await submit(root);
    expect(onSave.mock.calls[3][0].seriesOnCalendar).toBeUndefined();
  });

  it('prefills a saved choice, and back to each task clears it', async () => {
    const onSave = vi.fn();
    const summed = { ...repeating, seriesOnCalendar: 'summary' };
    const root = await mount(<ProjectForm initial={summed} goals={[]} onSave={onSave} onCancel={noop} />, { projects: [summed] });
    expect(mode(root).props.value).toBe('summary');
    await choose(root, 'each');
    await submit(root);
    const saved = onSave.mock.calls[0][0];
    // Present and undefined, so updateProject's spread clears it.
    expect('seriesOnCalendar' in saved).toBe(true);
    expect(saved.seriesOnCalendar).toBeUndefined();
  });

  it('reads the switch it grew from as not shown, and saves it as the new field', async () => {
    const onSave = vi.fn();
    const old = { ...repeating, hideSeriesOnCalendar: true };
    const root = await mount(<ProjectForm initial={old} goals={[]} onSave={onSave} onCancel={noop} />, { projects: [old] });
    expect(mode(root).props.value).toBe('hidden');
    await submit(root);
    const saved = onSave.mock.calls[0][0];
    expect(saved.seriesOnCalendar).toBe('hidden');
    expect('hideSeriesOnCalendar' in saved).toBe(true);
    expect(saved.hideSeriesOnCalendar).toBeUndefined();
  });
});
