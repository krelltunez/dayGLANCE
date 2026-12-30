import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import AspireFan from './AspireFan.jsx';
import { buildPastDayIndex } from '../../jobo/pastDay.js';
import { createDoRecord } from '../../jobo/core.js';

// The Aspire fan (#1686): what it draws from the model, in both its shapes.
// Where its boxes and threads stand is measured in a browser
// (test/layout/aspireFan.layout.js); jsdom has no layout.

const TODAY = '2026-12-23';
const wishes = [{ id: 'w1', kind: 'wish', text: 'Become a published author' }, { id: 'w2', kind: 'wish', text: 'Hike at sixty' }];
const goals = [
  { id: 'draft', title: 'Finish the first draft', status: 'active', color: 'bg-emerald-500', wishId: 'w1', targetDate: '2027-05-01' },
  { id: 'book', title: 'Publish my first book', status: 'completed', color: 'bg-emerald-500', wishId: 'w1', targetDate: '2029-03-01' },
  { id: 'sail', title: 'Learn to sail', status: 'active', color: 'bg-pink-500' },
];
const projects = [
  { id: 'p1', title: 'Outline the chapters', goalId: 'draft', status: 'completed' },
  { id: 'p2', title: 'Write 500 words a day', goalId: 'draft', status: 'active' },
];

async function wrap(props = {}, features = {}, planner = {}) {
  const bundle = await loaders.en();
  const i18n = i18next.createInstance();
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return (
    <I18nextProvider i18n={i18n}>
      <DayPlannerContext.Provider value={{ darkMode: false, ...planner }}>
        <FeaturesContext.Provider value={{ wishes, ...features }}>
          <AspireFan goals={goals} projects={projects} todayStr={TODAY} {...props} />
        </FeaturesContext.Provider>
      </DayPlannerContext.Provider>
    </I18nextProvider>
  );
}
const html = async (props, features, planner) => renderToStaticMarkup(await wrap(props, features, planner));
const attrs = (markup, name) => [...markup.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1]);

describe('AspireFan: the fan', () => {
  it('draws the wishes with their goal counts, and "no wish" for the goals with none', async () => {
    const out = await html();
    expect(out).toContain('data-aspire-fan="fan"');
    expect(attrs(out, 'data-fan-wish')).toEqual(['w1', 'w2', '__none__']);
    expect(attrs(out, 'data-fan-wish-count')).toEqual(['2', '0', '1']);
    expect(out).toContain('No wish yet');
  });

  it('draws no "no wish" node when every goal has a wish', async () => {
    const out = await html({ goals: goals.slice(0, 2) });
    expect(attrs(out, 'data-fan-wish')).toEqual(['w1', 'w2']);
  });

  it('puts each goal in its band, names an empty band, and shows the undated band only when used', async () => {
    const out = await html();
    expect(attrs(out, 'data-fan-band')).toEqual(['year', 'fiveYears', 'beyond', 'undated']);
    const band = (key) => out.slice(out.indexOf(`data-fan-band="${key}"`)).split('data-fan-band="')[1];
    expect(attrs(band('year'), 'data-fan-goal')).toEqual(['draft']);
    expect(attrs(band('fiveYears'), 'data-fan-goal')).toEqual(['book']);
    expect(band('beyond')).toContain('Nothing here yet');
    expect(attrs(band('undated'), 'data-fan-goal')).toEqual(['sail']);
    expect(attrs(await html({ goals: goals.slice(0, 2) }), 'data-fan-band')).toEqual(['year', 'fiveYears', 'beyond']);
  });

  it('draws a goal\'s projects beside it', async () => {
    const out = await html();
    const draft = out.slice(out.indexOf('data-fan-goal-projects="draft"'), out.indexOf('data-fan-goal-projects="book"') > -1 ? out.indexOf('data-fan-band="fiveYears"') : undefined);
    expect(attrs(draft, 'data-fan-project')).toEqual(['p1', 'p2']);
  });

  it('says so when no wish is written, and still draws the goals', async () => {
    const out = await html({}, { wishes: [] });
    expect(out).toContain('data-fan-no-wishes');
    expect(attrs(out, 'data-fan-wish')).toEqual(['__none__']);
    expect(attrs(out, 'data-fan-goal')).toHaveLength(3);
  });

  it('dims what is off the focused thread', async () => {
    const out = await html({ focus: { kind: 'wish', id: 'w1' } });
    const lit = (name) => [...out.matchAll(new RegExp(`${name}="([^"]*)" data-fan-lit="(\\d)"`, 'g'))].map((m) => `${m[1]}:${m[2]}`);
    expect(lit('data-fan-wish')).toEqual(['w1:1', 'w2:0', '__none__:0']);
    expect(lit('data-fan-goal')).toEqual(['draft:1', 'book:1', 'sail:0']);
    expect(lit('data-fan-project')).toEqual(['p1:1', 'p2:1']);
  });
});

describe('AspireFan: what a project holds', () => {
  const planner = {
    tasks: [{ id: 'a', title: 'A', projectId: 'p2', completed: true }],
    unscheduledTasks: [{ id: 'b', title: 'Send the draft', projectId: 'p2', completed: false, deadline: '2026-12-20' }],
    recurringTasks: [{ id: 's', title: 'S', projectId: 'p2', completedDates: [], recurrence: { type: 'daily', startDate: '2026-12-01' } }],
  };
  for (const stacked of [false, true]) {
    it(`says its task count, today's repeating tasks and its nearest deadline (${stacked ? 'outline' : 'fan'})`, async () => {
      const out = await html({ stacked }, {}, planner);
      const p2 = out.slice(out.indexOf('data-fan-project="p2"')).split('</button>')[0];
      expect(p2).toContain('1/2 tasks');
      expect(p2).toContain('Today 0/1');
      expect(p2).toContain('3d overdue');
      expect(p2).toContain('Deadline: Send the draft');
      const p1 = out.slice(out.indexOf('data-fan-project="p1"')).split('</button>')[0];
      expect(p1).toContain('0/0 tasks');
      expect(p1).not.toContain('data-fan-due');
    });
  }
});

describe('AspireFan: presses', () => {
  async function mount(props) {
    let root;
    const tree = await wrap(props);
    await act(async () => { root = create(tree); });
    const by = (attr, value) => root.root.findAll((n) => typeof n.type === 'string' && n.props[attr] === value)[0];
    return { by };
  }

  it('a wish or a goal takes the focus, and pressed again gives it up', async () => {
    const onFocus = vi.fn();
    const a = await mount({ onFocus });
    act(() => { a.by('data-fan-wish', 'w1').props.onClick(); });
    expect(onFocus).toHaveBeenLastCalledWith({ kind: 'wish', id: 'w1' });
    act(() => { a.by('data-fan-goal', 'draft').findAll((n) => n.type === 'button')[0].props.onClick(); });
    expect(onFocus).toHaveBeenLastCalledWith({ kind: 'goal', id: 'draft' });
    const b = await mount({ onFocus, focus: { kind: 'wish', id: 'w1' } });
    act(() => { b.by('data-fan-wish', 'w1').props.onClick(); });
    expect(onFocus).toHaveBeenLastCalledWith(null);
  });

  it('opens a goal, a project and the notebook', async () => {
    const onOpenGoal = vi.fn(); const onOpenProject = vi.fn(); const onOpenNotebook = vi.fn();
    const a = await mount({ onOpenGoal, onOpenProject, onOpenNotebook });
    act(() => { a.by('data-fan-open-goal', 'draft').props.onClick(); });
    expect(onOpenGoal).toHaveBeenCalledWith(goals[0]);
    act(() => { a.by('data-fan-project', 'p2').props.onClick(); });
    expect(onOpenProject).toHaveBeenCalledWith(projects[1]);
    act(() => { a.by('data-fan-open-notebook', true).props.onClick(); });
    expect(onOpenNotebook).toHaveBeenCalled();
  });
});

describe('AspireFan: the outline', () => {
  it('lists each wish with its goals, each goal naming its band, and draws no threads', async () => {
    const out = await html({ stacked: true });
    expect(out).toContain('data-aspire-fan="outline"');
    expect(out).not.toContain('data-fan-threads');
    expect(attrs(out, 'data-fan-outline-wish')).toEqual(['w1', 'w2', '__none__']);
    const w1 = out.slice(out.indexOf('data-fan-outline-wish="w1"'), out.indexOf('data-fan-outline-wish="w2"'));
    expect(attrs(w1, 'data-fan-goal')).toEqual(['draft', 'book']);
    expect(w1).toContain('Within a year · May 2027');
    expect(w1).toContain('Within five years · Mar 2029');
    expect(attrs(w1, 'data-fan-project')).toEqual(['p1', 'p2']);
    const w2 = out.slice(out.indexOf('data-fan-outline-wish="w2"'), out.indexOf('data-fan-outline-wish="__none__"'));
    expect(w2).toContain('No goal yet');
    expect(out.slice(out.indexOf('data-fan-outline-wish="__none__"'))).toContain('No target date');
  });
});

// Step four: the time JOBO recorded, on the threads and the boxes.
describe('AspireFan: recorded time', () => {
  const AT = '2026-12-01T00:00:00.000Z';
  const tasks = [
    { id: 't1', title: 'Write', projectId: 'p2' },
    { id: 't2', title: 'Outline', projectId: 'p1' },
    { id: 't3', title: 'Errand' },
  ];
  const rec = (id, taskId, date, startTime, endTime) => createDoRecord({
    id, taskId, timing: 'timed', date, startTime, endDate: date, endTime, title: 'x', planSnapshot: null,
    source: 'manual', progress: 'completed', createdAt: AT, updatedAt: AT, observedAt: AT, deleted: false,
  });
  const records = [
    rec('do:1', 't1', '2026-12-20', '09:00', '11:00'),
    rec('do:2', 't2', '2026-12-21', '09:00', '09:30'),
    rec('do:3', 't3', '2026-12-21', '10:00', '10:45'),
    rec('do:4', 't1', '2026-03-02', '09:00', '10:00'),
  ];
  const withJobo = { joboEnabled: true, joboPastDayIndex: buildPastDayIndex({ records, taskLookup: tasks }) };

  it('says each wish\'s, goal\'s and project\'s hours over the last four weeks, and what fell outside', async () => {
    const out = await html({}, withJobo);
    expect(out).toContain('data-fan-time-total="195"');
    expect(out).toContain('3h 15m recorded · 45m outside these goals');
    const wishTimes = [...out.matchAll(/data-fan-wish="([^"]+)"[\s\S]*?<\/button>/g)].map((m) => `${m[1]}:${(m[0].match(/data-fan-time="(\d+)"/) || [])[1]}`);
    expect(wishTimes).toEqual(['w1:150', 'w2:0', '__none__:0']);
    expect(out).toContain('May 2027<span data-fan-time="150" class="tabular-nums"> · 2h 30m</span>');
    const projectTimes = [...out.matchAll(/data-fan-project="([^"]+)"[\s\S]*?<\/button>/g)].map((m) => `${m[1]}:${(m[0].match(/data-fan-time="(\d+)"/) || [])[1]}`);
    expect(projectTimes).toEqual(['p1:30', 'p2:120']);
  });

  it('draws a wish\'s share of the time as a bar, and none for a wish with no time', async () => {
    const out = await html({}, withJobo);
    const w1 = out.slice(out.indexOf('data-fan-wish="w1"'), out.indexOf('data-fan-wish="w2"'));
    expect(w1).toMatch(/data-fan-share[^>]*width:76\.9%/);
    expect(out.slice(out.indexOf('data-fan-wish="w2"'), out.indexOf('data-fan-wish="__none__"'))).not.toContain('data-fan-share');
  });

  it('reads the year when asked, and keeps the choice', async () => {
    const store = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) });
    let root;
    const tree = await wrap({}, withJobo);
    await act(async () => { root = create(tree); });
    const find = (attr, value) => root.root.findAll((n) => typeof n.type === 'string' && n.props[attr] === value)[0];
    expect(find('data-fan-range', 'weeks4').props['aria-pressed']).toBe(true);
    await act(async () => { find('data-fan-range', 'year').props.onClick(); });
    expect(root.root.findAll((n) => typeof n.type === 'string' && n.props['data-fan-time-total'] !== undefined)[0].props['data-fan-time-total']).toBe(255);
    expect(store.get('day-planner-aspire-range')).toBe('year');
    // A fan opened again starts on the kept choice.
    const again = renderToStaticMarkup(await wrap({}, withJobo));
    expect(again).toContain('data-fan-time-total="255"');
    vi.unstubAllGlobals();
  });

  // Node 25 has a localStorage object with no working getItem; CI runs on it.
  it('falls back to the default range where storage cannot be read', async () => {
    for (const broken of [{}, { getItem: () => { throw new Error('denied'); } }, { getItem: () => 'nonsense' }]) {
      vi.stubGlobal('localStorage', broken);
      expect(await html({}, withJobo)).toContain('data-fan-time-total="195"');
      vi.unstubAllGlobals();
    }
  });

  it('says so when nothing was recorded in the range', async () => {
    const out = await html({}, { joboEnabled: true, joboPastDayIndex: buildPastDayIndex({ records: [], taskLookup: tasks }) });
    expect(out).toContain('No time recorded in this range');
  });

  // MUTATION: read the index whatever the switch says, and a device with
  // JOBO off shows hours. No figures is not zero: nothing says "0m".
  it('draws no figure, no range and no summary with JOBO off or no ledger', async () => {
    for (const features of [{}, { joboEnabled: false, joboPastDayIndex: withJobo.joboPastDayIndex }, { joboEnabled: true, joboPastDayIndex: null }]) {
      const out = await html({}, features);
      expect(out).not.toContain('data-fan-time');
      expect(out).not.toContain('data-fan-range');
      expect(out).not.toContain('data-fan-share');
    }
  });

  it('shows the same figures in the outline', async () => {
    const out = await html({ stacked: true }, withJobo);
    expect(out).toContain('data-fan-time-total="195"');
    expect(out).toContain('Within a year · May 2027<span data-fan-time="150" class="tabular-nums"> · 2h 30m</span>');
  });
});
