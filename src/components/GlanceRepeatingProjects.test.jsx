import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../locales.js';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import GlanceRepeatingProjects from './GlanceRepeatingProjects.jsx';

// GLANCE's Repeating projects: today's series the agenda leaves out, one line
// per project that opens to its tasks as the project card draws them.

async function i18n() {
  const bundle = await loaders.en();
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return inst;
}

const DAY = '2026-12-18';
const occurrence = (template, title, completed = false) => ({
  id: `recurring-${template}-${DAY}`, title, date: DAY, isAllDay: true, isRecurring: true,
  recurringTemplateId: template, completed, duration: 15,
});
const summary = (project, tasks, mode = 'summary') => ({
  projectId: project.id, project, mode, tasks,
  done: tasks.filter((t) => t.completed).length, total: tasks.length,
});
const herbs = { id: 'herbs', title: 'Herbs', color: 'bg-purple-500' };
const chores = { id: 'chores', title: 'Chores', goalId: 'g' };
const basil = occurrence('b', 'Pinch the basil');
const mint = occurrence('m', 'Cut the mint', true);
const sweep = occurrence('s', 'Sweep');

async function mount(props, ctx = {}) {
  const value = {
    toggleComplete: vi.fn(), openMobileEditTask: vi.fn(), formatTime: (x) => x,
    textSecondary: 'text-gray-400', hoverBg: 'hover:bg-gray-700', ...ctx,
  };
  const inst = await i18n();
  let renderer;
  const tree = (p) => (
    <I18nextProvider i18n={inst}>
      <DayPlannerContext.Provider value={value}>
        <GlanceRepeatingProjects goals={[{ id: 'g', color: 'bg-teal-500' }]} recurringTasks={[{ id: 'b', recurrence: { type: 'daily', interval: 1 } }]} {...p} />
      </DayPlannerContext.Provider>
    </I18nextProvider>
  );
  await act(async () => { renderer = create(tree(props)); });
  const rerender = async (p) => { await act(async () => { renderer.update(tree(p)); }); };
  return { root: renderer.root, ctx: value, rerender, json: () => renderer.toJSON() };
}

const lines = (root) => root.findAll((n) => n.type === 'div' && n.props['data-glance-repeating-project']);
const lineButton = (root, id) => root.find((n) => n.type === 'div' && n.props['data-glance-repeating-project'] === id).findAllByType('button')[0];
const rows = (root) => root.findAll((n) => n.type === 'div' && n.props['data-glance-repeating-row']);
const press = async (button) => { await act(async () => { button.props.onClick(); }); };

describe('GlanceRepeatingProjects', () => {
  it('draws nothing with no repeating project today', async () => {
    expect((await mount({ summaries: [] })).json()).toBeNull();
    expect((await mount({ summaries: undefined })).json()).toBeNull();
  });

  it("lists each project left today, in its colour or its goal's, with what is done, closed", async () => {
    const { root } = await mount({ summaries: [summary(chores, [sweep], 'hidden'), summary(herbs, [basil, mint])] });
    expect(lines(root).map((l) => l.props['data-glance-repeating-project'])).toEqual(['chores', 'herbs']);
    const button = lineButton(root, 'herbs');
    expect(button.props['aria-label']).toBe('Herbs: 1 of 2 done');
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.findAll((n) => n.type === 'span').map((s) => s.props.className.split(' ')[0])).toContain('w-2.5');
    expect(JSON.stringify(button.findAll((n) => n.type === 'span').map((s) => s.props.className))).toContain('bg-purple-500');
    expect(JSON.stringify(lineButton(root, 'chores').findAll((n) => n.type === 'span').map((s) => s.props.className))).toContain('bg-teal-500');
    expect(rows(root)).toHaveLength(0);
  });

  it("opens a project to its tasks as the card draws them, and ticks and opens one", async () => {
    const { root, ctx } = await mount({ summaries: [summary(herbs, [basil, mint])] });
    await press(lineButton(root, 'herbs'));
    expect(lineButton(root, 'herbs').props['aria-expanded']).toBe(true);
    expect(rows(root).map((r) => r.props['data-glance-repeating-row'])).toEqual([basil.id, mint.id]);
    const row = rows(root)[0];
    expect(row.props.style.borderLeft).toBe('2px solid #a855f799');
    expect(row.find((n) => n.props['data-row-title']).props.className).toContain('break-words');
    expect(row.find((n) => n.props['data-row-status-icon']).props.title).toBe('Every day');
    await act(async () => { row.findAllByType('button')[0].props.onClick(); });
    expect(ctx.toggleComplete).toHaveBeenCalledWith(basil.id);
    await act(async () => { row.findAllByType('button')[1].props.onClick(); });
    expect(ctx.openMobileEditTask).toHaveBeenCalledWith(basil, false);
    await press(lineButton(root, 'herbs'));
    expect(rows(root)).toHaveLength(0);
  });

  it('ticks and opens through the handlers it is given (the tray)', async () => {
    const onToggle = vi.fn();
    const openTask = vi.fn();
    const { root, ctx } = await mount({ summaries: [summary(herbs, [basil])], onToggle, openTask });
    await press(lineButton(root, 'herbs'));
    const [box, title] = rows(root)[0].findAllByType('button');
    await act(async () => { box.props.onClick(); title.props.onClick(); });
    expect(onToggle).toHaveBeenCalledWith(basil.id);
    expect(openTask).toHaveBeenCalledWith(basil);
    expect(ctx.toggleComplete).not.toHaveBeenCalled();
    expect(ctx.openMobileEditTask).not.toHaveBeenCalled();
  });

  it('lets a project done for the day leave, unless it is open, and keeps one quiet line once all are', async () => {
    const done = summary(herbs, [{ ...basil, completed: true }, mint]);
    const { root, rerender } = await mount({ summaries: [summary(chores, [sweep], 'hidden'), done] });
    expect(lines(root).map((l) => l.props['data-glance-repeating-project'])).toEqual(['chores']);

    // Open, its last tick leaves it in place until it is closed.
    await rerender({ summaries: [summary(herbs, [basil, mint])] });
    await press(lineButton(root, 'herbs'));
    await rerender({ summaries: [done] });
    expect(lines(root).map((l) => l.props['data-glance-repeating-project'])).toEqual(['herbs']);
    expect(lineButton(root, 'herbs').props['aria-label']).toBe('Herbs: 2 of 2 done');
    await press(lineButton(root, 'herbs'));
    expect(lines(root)).toHaveLength(0);
    const quiet = root.find((n) => n.type === 'div' && n.props['data-glance-repeating-all-done']);
    const text = (node) => node.children.map((c) => (typeof c === 'string' ? c : text(c))).join('');
    expect(text(quiet)).toBe('Repeating projectsAll done for today');
  });
});
