import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { handleMcpWrite } from './mcpWriteModel.js';
import { buildDayBlocks, buildUnscheduledItems } from '@glance-apps/dayglance-mcp/model';
import { applyUndoOps } from './taskMutations.js';

// Task energy over MCP (#2613), walked the way the app runs it: the write goes
// through handleMcpWrite, its setters land in a store, and the result is read
// back through buildDayBlocks (get_day). Set on create and update, cleared
// through clear_fields, left alone when not named, and set on a completed
// task without touching its time or its completion.

const NOW_DATE = '2026-12-21';

function makeStore(initial = {}) {
  const store = {
    state: { tasks: [], unscheduledTasks: [], recurringTasks: [], recycleBin: [], projects: [], goals: [], users: [], ...initial },
  };
  const setter = (key) => (value) => {
    store.state = { ...store.state, [key]: typeof value === 'function' ? value(store.state[key]) : value };
  };
  store.setters = {
    setTasks: setter('tasks'),
    setUnscheduledTasks: setter('unscheduledTasks'),
    setRecurringTasks: setter('recurringTasks'),
    setRecycleBin: setter('recycleBin'),
    setGoals: setter('goals'),
    setProjects: setter('projects'),
  };
  store.write = (method, params) => handleMcpWrite(store.state, store.setters, { method, params });
  store.block = (id, date = NOW_DATE) => buildDayBlocks(store.state, { date }).blocks.find((b) => b.id === id);
  store.undo = (op) => {
    const r = applyUndoOps(store.state, [op], { nowIso: new Date().toISOString() });
    store.state = { ...store.state, tasks: r.tasks, unscheduledTasks: r.unscheduledTasks, recurringTasks: r.recurringTasks };
  };
  return store;
}

beforeEach(() => {
  const data = new Map();
  globalThis.localStorage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
});
afterEach(() => { delete globalThis.localStorage; });

const done = {
  id: 'walk', title: 'Write report', date: NOW_DATE, startTime: '15:00', duration: 45,
  completed: true, completedAt: '2026-12-21T22:50:00.000Z', color: 'bg-blue-500',
};

describe('create_task with an energy', () => {
  it('stores it as the task\'s own, over the project\'s New task default', () => {
    const store = makeStore({ projects: [{ id: 'p1', title: 'Health', status: 'active', taskDefaults: { energy: 'restore' } }] });
    const r = store.write('create_task', {
      taskId: 't1', title: 'Physio paperwork', projectId: 'p1', energy: 'effort',
      schedule: { date: NOW_DATE, startTime: '09:00', durationMinutes: 30, allDay: false },
    });
    expect(r.ok).toBe(true);
    expect(r.data.block).toMatchObject({ energy: 'effort', energy_source: 'set' });
    expect(store.state.tasks[0].energy).toBe('effort');
    expect(store.block('t1')).toMatchObject({ energy: 'effort', energy_source: 'set' });
  });

  it('left out, the project default still applies, and with no project the title decides', () => {
    const store = makeStore({ projects: [{ id: 'p1', title: 'Health', status: 'active', taskDefaults: { energy: 'restore' } }] });
    store.write('create_task', { taskId: 'a', title: 'Stretch', projectId: 'p1' });
    store.write('create_task', { taskId: 'b', title: 'Lunch with Sam' });
    const items = Object.fromEntries(buildUnscheduledItems(store.state).items.map((i) => [i.id, i]));
    expect(items.a).toMatchObject({ energy: 'restore', energy_source: 'set' });
    expect(items.b).toMatchObject({ energy: 'restore', energy_source: 'title' });
  });

  it('rides a new series, so every occurrence counts the same', () => {
    const store = makeStore();
    const r = store.write('create_task', {
      taskId: 's1', title: 'Standup', energy: 'restore',
      schedule: { date: NOW_DATE, startTime: '08:00', durationMinutes: 15, allDay: false },
      recurrence: { type: 'daily' },
    });
    expect(r.data.series).toMatchObject({ energy: 'restore', energy_source: 'set' });
    expect(store.block(`recurring-s1-${NOW_DATE}`)).toMatchObject({ energy: 'restore', energy_source: 'set' });
    expect(store.block('recurring-s1-2026-12-22', '2026-12-22')).toMatchObject({ energy: 'restore' });
  });
});

describe('update_task energy', () => {
  it('sets it on a completed task, leaving its time and completion alone', () => {
    const store = makeStore({ tasks: [done] });
    const r = store.write('update_task', { taskId: 'walk', set: { energy: 'restore' }, clear: [] });
    expect(r.ok).toBe(true);
    const after = store.state.tasks[0];
    expect(after).toMatchObject({ energy: 'restore', date: NOW_DATE, startTime: '15:00', duration: 45, completed: true, completedAt: done.completedAt });
    expect(store.block('walk')).toMatchObject({ energy: 'restore', energy_source: 'set', completed: true, start_time: '15:00', duration_minutes: 45 });
    expect(r.undo.summary).toBe('Edited “Write report” (energy)');
  });

  it('clear_fields "energy" removes it, and the title decides again', () => {
    const store = makeStore({ tasks: [{ ...done, title: 'Lunch', energy: 'effort' }] });
    expect(store.block('walk')).toMatchObject({ energy: 'effort', energy_source: 'set' });
    store.write('update_task', { taskId: 'walk', set: {}, clear: ['energy'] });
    expect('energy' in store.state.tasks[0]).toBe(false);
    expect(store.block('walk')).toMatchObject({ energy: 'restore', energy_source: 'title' });
  });

  it('an edit that does not name it keeps it', () => {
    const store = makeStore({ tasks: [{ ...done, energy: 'restore' }] });
    store.write('update_task', { taskId: 'walk', set: { notes: 'went well' }, clear: [] });
    expect(store.state.tasks[0].energy).toBe('restore');
  });

  it('undo puts back what was there, an absent value included', () => {
    const store = makeStore({ tasks: [done] });
    const set = store.write('update_task', { taskId: 'walk', set: { energy: 'restore' }, clear: [] });
    store.undo(set.undo.op);
    expect('energy' in store.state.tasks[0]).toBe(false);

    const store2 = makeStore({ tasks: [{ ...done, energy: 'effort' }] });
    const cleared = store2.write('update_task', { taskId: 'walk', set: {}, clear: ['energy'] });
    store2.undo(cleared.undo.op);
    expect(store2.state.tasks[0].energy).toBe('effort');
  });

  it('works on an inbox task too', () => {
    const store = makeStore({ unscheduledTasks: [{ id: 'u1', title: 'Email', priority: 0 }] });
    const r = store.write('update_task', { taskId: 'u1', set: { energy: 'restore' }, clear: [] });
    expect(r.data.task).toMatchObject({ energy: 'restore', energy_source: 'set' });
  });
});

describe('update_recurring_task energy (series)', () => {
  const series = {
    id: 's1', title: 'Standup', startTime: '08:00', duration: 15, color: 'bg-blue-500',
    recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [NOW_DATE], exceptions: {},
  };
  const occ = `recurring-s1-${NOW_DATE}`;

  it('sets it on the series, keeping completions, and undo takes it off again', () => {
    const store = makeStore({ recurringTasks: [series] });
    const r = store.write('update_recurring_task', { taskId: occ, scope: 'series', set: { energy: 'restore' }, clear: [] });
    expect(r.ok).toBe(true);
    expect(r.data.series).toMatchObject({ energy: 'restore', energy_source: 'set' });
    expect(r.data.occurrence).toMatchObject({ energy: 'restore', completed: true });
    expect(store.state.recurringTasks[0]).toMatchObject({ energy: 'restore', completedDates: [NOW_DATE] });
    expect(store.block(occ)).toMatchObject({ energy: 'restore', energy_source: 'set', completed: true });
    store.undo(r.undo.op);
    expect('energy' in store.state.recurringTasks[0]).toBe(false);
  });

  it('clears it from the series', () => {
    const store = makeStore({ recurringTasks: [{ ...series, energy: 'restore' }] });
    const r = store.write('update_recurring_task', { taskId: occ, scope: 'series', set: {}, clear: ['energy'] });
    expect(r.ok).toBe(true);
    expect('energy' in store.state.recurringTasks[0]).toBe(false);
    expect(store.block(occ)).toMatchObject({ energy: 'effort', energy_source: 'default' });
  });
});
