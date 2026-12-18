import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../locales.js';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../context/FeaturesContext.jsx';
import SeriesSummaryChip from './SeriesSummaryChip.jsx';

// One chip for a repeating project's all-day tasks on a day (the project set to
// "One chip a day"): the project and what is done; pressed, the day's tasks to
// tick or open.

vi.mock('react-dom', async (importOriginal) => ({ ...(await importOriginal()), createPortal: (node) => node }));

const listeners = {};
beforeEach(() => {
  for (const k of Object.keys(listeners)) delete listeners[k];
  globalThis.document = {
    body: {},
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
  };
  globalThis.window = { innerWidth: 400, innerHeight: 800 };
});
afterEach(() => { delete globalThis.document; delete globalThis.window; });

async function i18n() {
  const bundle = await loaders.en();
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return inst;
}

const project = { id: 'p', title: 'Plants', color: 'bg-emerald-500' };
const water = { id: 'recurring-w-2026-12-18', title: 'Water the plants on the windowsill #home', isAllDay: true, isRecurring: true, recurringTemplateId: 'w', projectId: 'p', completed: false, duration: 15 };
const mist = { id: 'recurring-m-2026-12-18', title: 'Mist', isAllDay: true, isRecurring: true, projectId: 'p', completed: true };
const summaryOf = (tasks) => ({ projectId: 'p', project, tasks, done: tasks.filter((t) => t.completed).length, total: tasks.length });

async function mount(summary, ctx = {}, features = { goals: [] }) {
  const value = {
    darkMode: true, toggleComplete: vi.fn(), openMobileEditTask: vi.fn(),
    formatTime: (x) => x, textSecondary: 'text-gray-300', hoverBg: 'hover:bg-gray-700',
    recurringTasks: [{ id: 'w', title: 'Water', recurrence: { type: 'daily', interval: 1 } }],
    ...ctx,
  };
  let renderer;
  const inst = await i18n();
  await act(async () => {
    renderer = create(
      <I18nextProvider i18n={inst}>
        <DayPlannerContext.Provider value={value}>
          <FeaturesContext.Provider value={features}>
            <SeriesSummaryChip summary={summary} />
          </FeaturesContext.Provider>
        </DayPlannerContext.Provider>
      </I18nextProvider>,
    );
  });
  return { root: renderer.root, ctx: value };
}

const chip = (root) => root.find((n) => n.type === 'button' && n.props['data-series-summary'] === 'p');
const list = (root) => root.findAll((n) => n.props?.['data-series-summary-list'] === 'p')[0];
const rows = (root) => root.findAll((n) => n.type === 'div' && n.props['data-series-summary-row']);
const press = async (root) => {
  await act(async () => { chip(root).props.onClick({ stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 20, top: 100, bottom: 124 }) } }); });
};

describe('SeriesSummaryChip', () => {
  it('shows the project and how many of the day are done, in its colour', async () => {
    const { root } = await mount(summaryOf([water, mist]));
    const button = chip(root);
    expect(button.props['aria-label']).toBe('Plants: 1 of 2 done');
    expect(button.props.className).toContain('bg-emerald-500');
    expect(button.props['data-series-summary-done']).toBeUndefined();
    expect(button.findAllByType('span').map((s) => s.children.join(''))).toEqual(['Plants', '1/2']);
    expect(list(root)).toBeUndefined();
  });

  it("takes its goal's colour when it has none of its own, as its card does", async () => {
    const own = { ...project, color: undefined, goalId: 'g' };
    const { root } = await mount({ ...summaryOf([water]), project: own }, {}, { goals: [{ id: 'g', color: 'bg-teal-500' }] });
    expect(chip(root).props.className).toContain('bg-teal-500');
    const { root: bare } = await mount({ ...summaryOf([water]), project: { ...project, color: undefined } });
    expect(chip(bare).props.className).toContain('bg-blue-500');
  });

  it('stays once all are done, dimmed and marked done', async () => {
    const { root } = await mount(summaryOf([{ ...water, completed: true }, mist]));
    expect(chip(root).props['data-series-summary-done']).toBe('true');
    expect(chip(root).props.className).toContain('opacity-60');
  });

  it("lists the day's tasks when pressed, below it, and ticks one", async () => {
    const { root, ctx } = await mount(summaryOf([water, mist]));
    await press(root);
    expect(list(root).props.style).toMatchObject({ top: 128, left: 20 });
    expect(rows(root).map((r) => r.props['data-series-summary-row'])).toEqual([water.id, mist.id]);
    const [box] = rows(root)[0].findAllByType('button');
    expect(box.props['aria-label']).toBe('Mark complete');
    await act(async () => { box.props.onClick(); });
    expect(ctx.toggleComplete).toHaveBeenCalledWith(water.id);
    expect(rows(root)[1].findAllByType('button')[0].props['aria-pressed']).toBe(true);
  });

  it("draws each task as the project card's row does, its whole title on view", async () => {
    const { root } = await mount(summaryOf([water, mist]));
    await press(root);
    const row = rows(root)[0];
    // The card's row: the project's colour down the left, its length and the
    // series' cadence on the right.
    expect(row.props.style.borderLeft).toBe('2px solid #10b98199');
    const status = row.find((n) => n.props['data-row-status']);
    expect(status.findAllByType('span').map((x) => x.children.join(''))).toContain('15m');
    expect(status.find((n) => n.props['data-row-status-icon']).props.title).toBe('Every day');
    // Not cut off: a long title runs onto a second line.
    const title = row.find((n) => n.props['data-row-title']);
    expect(title.props.className).toContain('break-words');
    expect(title.props.className).not.toContain('truncate');
    expect(rows(root)[1].find((n) => n.props['data-row-title']).props.className).toContain('line-through');
  });

  it('opens a task in the editor and closes', async () => {
    const { root, ctx } = await mount(summaryOf([water, mist]));
    await press(root);
    await act(async () => { rows(root)[0].findAllByType('button')[1].props.onClick(); });
    expect(ctx.openMobileEditTask).toHaveBeenCalledWith(water, false);
    expect(list(root)).toBeUndefined();
  });

  it('opens above a chip in the lower half of the screen', async () => {
    const { root } = await mount(summaryOf([water]));
    await act(async () => { chip(root).props.onClick({ stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 390, top: 600, bottom: 624 }) } }); });
    // Kept on screen: 400 wide, a 360 list, 8 from the edge.
    expect(list(root).props.style).toMatchObject({ bottom: 204, left: 32, width: 360 });
  });

  it('closes on Escape and on a press outside it, and when pressed again', async () => {
    const { root } = await mount(summaryOf([water]));
    await press(root);
    await act(async () => { listeners.keydown({ key: 'Escape' }); });
    expect(list(root)).toBeUndefined();
    await press(root);
    await act(async () => { listeners.mousedown({ target: {} }); });
    expect(list(root)).toBeUndefined();
    await press(root);
    await press(root);
    expect(list(root)).toBeUndefined();
  });
});
