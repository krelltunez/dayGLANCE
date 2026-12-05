import { describe, it, expect, vi, beforeEach } from 'vitest';

// Task snapshots and action steps (a JOBO Do edit) share one history, so
// Cmd+Z reverses whatever was done last, whichever kind it was.

const runtime = vi.hoisted(() => ({ slots: [], cursor: 0 }));
vi.mock('react', () => ({
  useRef(value) { const i = runtime.cursor++; return runtime.slots[i] ||= { current: value }; },
  useEffect() {},
  useState(value) {
    const i = runtime.cursor++;
    if (!(i in runtime.slots)) runtime.slots[i] = value;
    return [runtime.slots[i], (next) => { runtime.slots[i] = next; }];
  },
}));
const { default: useUndo } = await import('./useUndo.js');

function harness() {
  runtime.slots = []; runtime.cursor = 0;
  const log = [];
  const props = {
    tasks: [{ id: 'a' }], unscheduledTasks: [], recycleBin: [], recurringTasks: [],
    setTasks: vi.fn(() => log.push('tasks')), setUnscheduledTasks: vi.fn(), setRecycleBin: vi.fn(), setRecurringTasks: vi.fn(),
    playUISound: vi.fn(),
  };
  const render = () => {
    runtime.cursor = 0;
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useUndo(props);
  };
  const api = render();
  const toast = () => render().undoToast;
  const action = (name, result = { ok: true }) => ({
    undo: vi.fn(async () => { log.push(`undo ${name}`); return typeof result === 'function' ? result('undo') : result; }),
    redo: vi.fn(async () => { log.push(`redo ${name}`); return typeof result === 'function' ? result('redo') : result; }),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { api, log, props, action, settle, toast };
}

beforeEach(() => { runtime.slots = []; runtime.cursor = 0; });
const useUndoWithT = (h) => {
  runtime.cursor = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useUndo(h.props);
};

describe('one history for tasks and Do edits', () => {
  it('undoes the most recent step first, whichever kind', async () => {
    const h = harness();
    const edit = h.action('do');
    h.api.pushUndo();               // a task change
    h.api.pushUndoAction(edit);     // then a Do edit
    h.api.performUndo();
    await h.settle();
    expect(h.log).toEqual(['undo do']);
    h.api.performUndo();
    await h.settle();
    expect(h.log).toEqual(['undo do', 'tasks']);
  });

  it('redoes an undone action, and a new step clears the redo side', async () => {
    const h = harness();
    const edit = h.action('do');
    h.api.pushUndoAction(edit);
    h.api.performUndo();
    await h.settle();
    h.api.performRedo();
    await h.settle();
    expect(h.log).toEqual(['undo do', 'redo do']);
    h.api.performUndo();
    await h.settle();
    h.api.pushUndo();
    h.api.performRedo();
    await h.settle();
    expect(h.log).toEqual(['undo do', 'redo do', 'undo do']);
  });

  it('runs action steps one at a time, in the order pressed', async () => {
    const h = harness();
    let release;
    const slow = { undo: vi.fn(() => new Promise((resolve) => { release = () => { h.log.push('undo slow'); resolve({ ok: true }); }; })), redo: vi.fn() };
    const fast = h.action('fast');
    h.api.pushUndoAction(fast);
    h.api.pushUndoAction(slow);
    h.api.performUndo();
    h.api.performUndo();
    await h.settle();
    expect(fast.undo).not.toHaveBeenCalled();
    release();
    await h.settle();
    expect(h.log).toEqual(['undo slow', 'undo fast']);
  });

  // MUTATION: leave a failed step on the redo stack and a later redo replays
  // a change that never happened.
  it('drops a step that could not run, and shows why', async () => {
    const h = harness();
    const stale = h.action('stale', { ok: false, message: 'This Do has changed since' });
    h.api.pushUndoAction(stale);
    h.api.performUndo();
    await h.settle();
    expect(h.toast()).toEqual({ message: 'This Do has changed since', kind: 'warning' });
    h.api.performRedo();
    await h.settle();
    expect(stale.redo).not.toHaveBeenCalled();
    expect(h.props.playUISound).not.toHaveBeenCalled();
  });

  // MUTATION: ignore a step's own message and a Do edit undone from MULTI
  // says only "Undone", with nothing on screen to show what changed.
  it('shows a step\'s own message, and translates the generic ones', async () => {
    const h = harness();
    h.api.pushUndoAction(h.action('do', { ok: true, message: 'Do change undone' }));
    h.api.performUndo();
    await h.settle();
    expect(h.toast()).toEqual({ message: 'Do change undone', redoable: true });
    const translated = harness();
    translated.props.t = (key) => `t:${key}`;
    translated.api.pushUndo();
    translated.toast();
    runtime.cursor = 0;
    const api = useUndoWithT(translated);
    api.performUndo();
    expect(translated.toast()).toEqual({ message: 't:common.undone', redoable: true });
  });
});

// A brain dump's undo tombstones the goal and project ids it removes, so the
// same ids cannot come back: its step has an `undo` and no `redo`.
describe('a step with no way back', () => {
  const oneWay = (h, result = { ok: true }) => ({ undo: vi.fn(async () => { h.log.push('undo one-way'); return result; }) });

  it('is undone like any step, and offers no Redo', async () => {
    const h = harness();
    h.api.pushUndoAction(oneWay(h), 'Added a brain dump');
    h.api.performUndo();
    await h.settle();
    expect(h.log).toEqual(['undo one-way']);
    expect(h.toast()).toEqual({ message: 'Undone' });
    h.api.performRedo();
    await h.settle();
    expect(h.toast()).toEqual({ message: 'Nothing to redo' });
  });

  // MUTATION: keep the redo stack, and a snapshot waiting there (taken while
  // the step's rows existed) puts them back after the step has removed them.
  it('empties the redo stack when it is undone', async () => {
    const h = harness();
    h.api.pushUndoAction(oneWay(h));
    h.api.pushUndo();          // a task change on top of it
    h.api.performUndo();       // undone: now waiting on the redo stack
    h.api.performUndo();       // the one-way step
    await h.settle();
    h.props.setTasks.mockClear();
    h.api.performRedo();
    await h.settle();
    expect(h.props.setTasks).not.toHaveBeenCalled();
    expect(h.toast()).toEqual({ message: 'Nothing to redo' });
  });

  it('keeps the redo stack when it could not run', async () => {
    const h = harness();
    h.api.pushUndoAction(oneWay(h, { ok: false, message: 'Nothing left to undo' }));
    h.api.pushUndo();
    h.api.performUndo();
    h.api.performUndo();
    await h.settle();
    expect(h.toast()).toEqual({ message: 'Nothing left to undo', kind: 'warning' });
    h.props.setTasks.mockClear();
    h.api.performRedo();
    await h.settle();
    expect(h.props.setTasks).toHaveBeenCalledTimes(1);
  });

  it('leaves a two-way step as it was', async () => {
    const h = harness();
    h.api.pushUndoAction(h.action('do'));
    h.api.performUndo();
    await h.settle();
    expect(h.toast()).toEqual({ message: 'Undone', redoable: true });
    h.api.performRedo();
    await h.settle();
    expect(h.log).toEqual(['undo do', 'redo do']);
  });
});
