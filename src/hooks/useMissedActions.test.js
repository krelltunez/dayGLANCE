import { beforeEach, describe, expect, it, vi } from 'vitest';
import useMissedActions from './useMissedActions.js';

// A plain function: it holds no React state of its own.
const DAY = '2026-07-02';
const AT = '2026-07-02T15:00:00.000Z';
const row = { missed: true, missedKind: 'task', taskId: '7', missedKey: `7|${DAY}`, title: 'Call Anna', duration: 30, isAllDay: false };
const occurrence = { missed: true, missedKind: 'occurrence', recurringTemplateId: 's', title: 'Run', date: DAY, missedAt: AT, startTime: '10:00', duration: 60 };
const series = (at = AT) => ({ id: 's', title: 'Run', startTime: '10:00', duration: 60, exceptions: { [DAY]: { skipped: true, skip: { at, plan: { startTime: '10:00', duration: 60, isAllDay: false } } } } });

function useSetup(over = {}) {
  const deps = {
    recycleBin: [], undeleteTask: vi.fn(), missedTasksRef: { current: { [row.missedKey]: { taskId: '7', date: DAY } } },
    recordMiss: vi.fn(), removeMiss: vi.fn(), recurringTasks: [series()], setRecurringTasks: vi.fn(),
    pushUndoAction: vi.fn(), setUndoToast: vi.fn(), playUISound: vi.fn(), t: (key) => key,
    setNewTask: vi.fn(), setShowAddTask: vi.fn(), setMobileEditingTask: vi.fn(), getNextQuarterHour: () => '14:15', ...over,
  };
  deps.readRecurringTasks = () => deps.recurringTasks;
  return { deps, actions: useMissedActions(deps) };
}

describe('the actions of a missed task', () => {
  beforeEach(() => { globalThis.localStorage = { getItem: () => null, setItem: () => {} }; });

  it('restores from the bin by the id the bin holds', () => {
    const { deps, actions } = useSetup({ recycleBin: [{ id: 7 }] });
    actions.restore(row);
    expect(deps.undeleteTask).toHaveBeenCalledWith(7);
  });
  it('restores nothing the bin no longer holds, and does not add again what it does', () => {
    const gone = useSetup();
    gone.actions.restore(row);
    expect(gone.deps.undeleteTask).not.toHaveBeenCalled();
    const held = useSetup({ recycleBin: [{ id: 7 }] });
    held.actions.addAgain(row);
    expect(held.deps.setShowAddTask).not.toHaveBeenCalled();
  });
  it('restores an occurrence by lifting its skip', () => {
    const { deps, actions } = useSetup();
    actions.restore(occurrence);
    const change = deps.setRecurringTasks.mock.calls[0][0];
    const next = typeof change === 'function' ? change(deps.recurringTasks) : change;
    expect(next[0].exceptions[DAY].skipped).toBeUndefined();
    expect(deps.pushUndoAction).toHaveBeenCalledTimes(1);
  });
  it('says so when the skip has changed since', () => {
    const { deps, actions } = useSetup({ recurringTasks: [series('2026-07-02T16:00:00.000Z')] });
    actions.restore(occurrence);
    expect(deps.setRecurringTasks).not.toHaveBeenCalled();
    expect(deps.setUndoToast).toHaveBeenCalledWith({ message: 'missedLog.changed', kind: 'warning' });
  });
  it('Add again opens a new task, not an edit of one', () => {
    const { deps, actions } = useSetup();
    actions.addAgain(row);
    expect(deps.setMobileEditingTask).toHaveBeenCalledWith(null);
    expect(deps.setNewTask.mock.calls[0][0]).toMatchObject({ title: 'Call Anna', startTime: '14:15' });
    expect(deps.setNewTask.mock.calls[0][0]).not.toHaveProperty('id');
    expect(deps.setShowAddTask).toHaveBeenCalledWith(true);
  });
  it('Remove takes the record off, with an undo step', () => {
    const { deps, actions } = useSetup();
    actions.remove(row);
    expect(deps.removeMiss).toHaveBeenCalledWith(row.missedKey);
    expect(deps.pushUndoAction).toHaveBeenCalledTimes(1);
    expect(deps.setUndoToast).toHaveBeenCalledWith({ message: 'missedLog.removed', actionable: true });
  });
  it('removes nothing twice', () => {
    const { deps, actions } = useSetup({ missedTasksRef: { current: { [row.missedKey]: { deleted: true } } } });
    actions.remove(row);
    expect(deps.removeMiss).not.toHaveBeenCalled();
  });
});
