import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A small React for one hook: state, refs and effects by call order, and a
// re-render after every state change, as React would schedule one.
const react = vi.hoisted(() => ({ cells: [], effects: [], index: 0, rerender: null }));
vi.mock('react', () => ({
  useState: (init) => {
    const i = react.index++;
    if (!(i in react.cells)) react.cells[i] = { value: typeof init === 'function' ? init() : init };
    const cell = react.cells[i];
    return [cell.value, (up) => { cell.value = typeof up === 'function' ? up(cell.value) : up; react.rerender?.(); }];
  },
  useRef: (init) => {
    const i = react.index++;
    if (!(i in react.cells)) react.cells[i] = { current: init };
    return react.cells[i];
  },
  useEffect: (effect, deps) => {
    const i = react.index++;
    const slot = react.cells[i] ??= {};
    if (!deps || !slot.deps || deps.some((d, n) => d !== slot.deps[n])) {
      react.effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); slot.deps = deps; });
    }
  },
}));

const { default: useMissedLog, MISSED_LOG_HEADING_KEY, VAULT_WAIT_MAX_MS, saveMissedLogHeading, readMissedLogHeading } = await import('./useMissedLog.js');
// A plain alias, as useCloudSyncAfterEdit.test.js does: the stub above is not React.
const runHook = useMissedLog;

const t = (key, options) => (options?.title ? `${key}:${options.title}` : key === 'missedLog.heading' ? 'Missed tasks' : key);
const HEADING = '## Missed tasks';

function storage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

/** The app around the hook: its lists, notes, undo stack and toast. */
function mount({ tasks = [], inbox = [], recurring = [], notes = {}, dataLoaded = true, syncable = true, obsidian = null, io, extra = {} } = {}) {
  const state = { tasks, inbox, recurring, bin: [], notes, toast: null, steps: [], dataLoaded, syncable };
  const set = (key) => (up) => { state[key] = typeof up === 'function' ? up(state[key]) : up; render(); };
  const refs = { vault: { current: obsidian?.handle ?? null }, heartbeat: { current: obsidian?.heartbeat ?? null } };
  let api;
  let rendering = false;
  let again = false;
  function render() {
    if (rendering) { again = true; return; }
    rendering = true;
    do {
      again = false;
      react.index = 0;
      react.effects = [];
      api = runHook({
        tasks: state.tasks, unscheduledTasks: state.inbox, recurringTasks: state.recurring, recycleBin: state.bin,
        setTasks: set('tasks'), setUnscheduledTasks: set('inbox'), setRecurringTasks: set('recurring'), setRecycleBin: set('bin'),
        dailyNotes: state.notes, setDailyNotes: set('notes'), dataLoaded: state.dataLoaded,
        obsidianConfig: obsidian ? { enabled: true, dailyNotesPath: 'Daily' } : { enabled: false },
        dailyNoteTemplate: '', obsidianVaultHandleRef: refs.vault, bridgeHeartbeatRef: refs.heartbeat,
        projects: [], t,
        pushUndoAction: (step) => state.steps.push(step),
        setUndoToast: (toast) => { state.toast = toast; },
        playUISound: () => {},
        notesSyncable: () => state.syncable,
        now: () => new Date('2026-12-10T09:00:00'),
        io,
        ...extra,
      });
      for (const effect of react.effects) effect();
    } while (again);
    rendering = false;
  }
  react.rerender = render;
  render();
  return { state, refs, api: () => api, render };
}

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

const call = { id: 'c1', title: 'Call the bank', date: '2026-12-08', startTime: '14:00', duration: 15, lastModified: '2026-12-08T10:00:00.000Z' };
const run = { id: 'run', title: 'Morning run #fitness', startTime: '07:00', duration: 30, recurrence: { type: 'daily' }, completedDates: [], exceptions: {} };
const runOn = (date) => ({ id: `recurring-run-${date}`, recurringTemplateId: 'run', date, title: run.title, startTime: '07:00', duration: 30 });
const callLine = '- ❌ 14:00–14:15 Call the bank — no time';

beforeEach(() => {
  react.cells = [];
  vi.stubGlobal('localStorage', storage());
  vi.useFakeTimers({ now: new Date('2026-12-10T09:00:00') });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Log as missed, in the app\'s own notes', () => {
  it('writes the line in the planned day\'s note, then bins the task; one Undo takes back both; Redo again', async () => {
    const h = mount({ tasks: [call], notes: { '2026-12-08': { text: 'Busy day.\n' } } });
    expect(h.api().logMissed(call, 'no time')).toBe('logging');
    await settle();
    expect(h.state.notes['2026-12-08'].text).toBe(`Busy day.\n\n${HEADING}\n${callLine}\n`);
    expect(h.state.tasks).toEqual([]);
    expect(h.state.bin).toHaveLength(1);
    expect(h.state.bin[0]).toMatchObject({ id: 'c1', _deletedFrom: 'calendar' });
    expect(h.state.toast).toEqual({ message: 'missedLog.logged:Call the bank', actionable: true });
    expect(localStorage.getItem(MISSED_LOG_HEADING_KEY)).toBe(HEADING); // kept from the first use (decision 3)

    expect(h.state.steps).toHaveLength(1);
    expect(await h.state.steps[0].undo()).toEqual({ ok: true, message: 'missedLog.undone:Call the bank' });
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
    expect(h.state.bin).toEqual([]);
    expect(h.state.notes['2026-12-08'].text).toBe(`Busy day.\n\n${HEADING}\n`);

    expect(await h.state.steps[0].redo()).toEqual({ ok: true, message: 'missedLog.logged:Call the bank' });
    expect(h.state.tasks).toEqual([]);
    expect(h.state.notes['2026-12-08'].text).toContain(callLine);
  });

  it('an occurrence is skipped with Skip\'s own record; Undo is Skip\'s inverse; the series is otherwise untouched', async () => {
    const h = mount({ recurring: [run] });
    h.api().logMissed(runOn('2026-12-09'), 'overslept');
    await settle();
    expect(h.state.notes['2026-12-09'].text).toBe(`${HEADING}\n- ❌ 07:00–07:30 Morning run — overslept [recurring:: true] #fitness\n`);
    const exception = h.state.recurring[0].exceptions['2026-12-09'];
    expect(exception).toMatchObject({ skipped: true, skip: { plan: { startTime: '07:00', duration: 30, isAllDay: false }, reason: 'overslept' } });
    expect(typeof exception.skip.at).toBe('string');
    await h.state.steps[0].undo();
    expect(h.state.recurring[0].exceptions['2026-12-09']).toEqual({});
    expect(h.state.notes['2026-12-09'].text).toBe(`${HEADING}\n`);
  });

  it('Undo leaves a line the user edited, and says so; the task still comes back', async () => {
    const h = mount({ tasks: [call] });
    h.api().logMissed(call, 'no time');
    await settle();
    h.state.notes['2026-12-08'] = { text: h.state.notes['2026-12-08'].text.replace('no time', 'no time at all') };
    h.render();
    expect(await h.state.steps[0].undo()).toEqual({ ok: true, message: 'missedLog.undoneLineKept:Call the bank' });
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
    expect(h.state.notes['2026-12-08'].text).toContain('no time at all');
  });

  it('Undo refuses once the task is not this action\'s any more, and leaves the note alone', async () => {
    const h = mount({ tasks: [call] });
    h.api().logMissed(call, '');
    await settle();
    h.state.bin = []; // restored, or emptied, from the Recycle Bin meanwhile
    h.render();
    const text = h.state.notes['2026-12-08'].text;
    expect(await h.state.steps[0].undo()).toEqual({ ok: false, message: 'missedLog.changed' });
    expect(h.state.notes['2026-12-08'].text).toBe(text);
  });

  it('a task that changed before the action ran is left, and nothing is written', async () => {
    const h = mount({ tasks: [{ ...call, completed: true }] });
    expect(h.api().logMissed(call, '')).toBe('logging');
    await settle();
    expect(h.state.notes).toEqual({});
    expect(h.state.toast).toEqual({ message: 'missedLog.changed', kind: 'warning' });
    expect(h.state.steps).toEqual([]);
  });

  it('a task completed while its line was being written keeps its place, and the line is taken back', async () => {
    const files = { '2026-12-08': '# Tue\n' };
    let h;
    const io = {
      emit: vi.fn(() => true),
      readFresh: vi.fn(async (_h, _p, date) => {
        // completed on another device while the vault was being read
        h.state.tasks = h.state.tasks.map((x) => ({ ...x, completed: true }));
        h.render();
        return { text: files[date] };
      }),
      writeFile: vi.fn(async (_h, _p, date, text) => { files[date] = text; }),
    };
    h = mount({ tasks: [call], obsidian: { handle: {} }, io });
    h.api().logMissed(call, 'no time');
    await settle();
    expect(files['2026-12-08']).toBe(`# Tue\n\n${HEADING}\n`);
    expect(h.state.tasks).toEqual([{ ...call, completed: true }]);
    expect(h.state.bin).toEqual([]);
    expect(h.state.toast).toEqual({ message: 'missedLog.changed', kind: 'warning' });
  });

  it('GUARD (2026-12-13): the same task confirmed twice is one action; the line the first wrote is not taken back by the second', async () => {
    const h = mount({ tasks: [call], notes: { '2026-12-08': { text: 'Busy day.\n' } } });
    // Enter twice in the prompt, before it has closed: both reach the action.
    expect(h.api().logMissed(call, 'no time')).toBe('logging');
    expect(h.api().logMissed(call, 'no time')).toBe('logging');
    await settle();
    await settle();
    expect(h.state.notes['2026-12-08'].text).toBe(`Busy day.\n\n${HEADING}\n${callLine}\n`);
    expect(h.state.bin.map((x) => x.id)).toEqual(['c1']);
    expect(h.state.steps).toHaveLength(1);
    expect(h.state.toast).toEqual({ message: 'missedLog.logged:Call the bank', actionable: true });
  });

  it('a line the note already held is not this action\'s to remove when the task turns out to have changed', async () => {
    // Another device logged the same miss (its line synced in), and completed nothing; here the task is completed while the write runs.
    const files = { '2026-12-08': `Busy day.\n\n${HEADING}\n${callLine}\n` };
    const h = mount({ tasks: [call], obsidian: { handle: {} }, io: {
      emit: vi.fn(() => true),
      readFresh: vi.fn(async (_h, _p, date) => {
        h.state.tasks = [{ ...call, completed: true }];
        h.render();
        return { text: files[date] };
      }),
      writeFile: vi.fn(async (_h, _p, date, text) => { files[date] = text; }),
    } });
    h.api().logMissed(call, 'no time');
    await settle();
    expect(h.state.toast).toEqual({ message: 'missedLog.changed', kind: 'warning' });
    expect(files['2026-12-08']).toContain(callLine);
  });

  it('nothing is offered on a task that cannot be logged', () => {
    const h = mount({ tasks: [call] });
    expect(h.api().logMissed({ id: 'x', title: 'Inbox, no deadline' }, '')).toBe('unavailable');
    expect(h.api().canLogMissed(call)).toBe(true);
    expect(h.api().canLogMissed({ ...call, date: '2026-12-11' })).toBe(false);
  });
});

// THE HOLD (build order 3): an action taken before the notes load writes
// nothing until they have, and nothing at all if they fail. MUTATION: make
// missedLogRoute answer 'app' while the notes are loading, and the first
// test fails on the untouched note and task.
describe('the hold', () => {
  it('waits for the notes, changing nothing, then applies line and task together', async () => {
    const h = mount({ tasks: [call], notes: {}, dataLoaded: false });
    expect(h.api().logMissed(call, 'no time')).toBe('held');
    await settle();
    expect(h.state.notes).toEqual({});
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
    expect(h.state.bin).toEqual([]);
    expect(h.api().isMissedHeld(call)).toBe(true);
    expect(h.state.toast).toEqual({ message: 'missedLog.waiting:Call the bank' });
    // A second press while held adds nothing.
    expect(h.api().logMissed(call, 'other')).toBe('held');

    // The notes load, with the day's real text.
    h.state.notes = { '2026-12-08': { text: 'Real notes.\n' } };
    h.state.dataLoaded = true;
    h.render();
    await settle();
    expect(h.state.notes['2026-12-08'].text).toBe(`Real notes.\n\n${HEADING}\n${callLine}\n`);
    expect(h.state.tasks).toEqual([]);
    expect(h.api().isMissedHeld(call)).toBe(false);
    expect(h.state.steps).toHaveLength(1);
  });

  it('refuses when the notes cannot be loaded this session: nothing changes', async () => {
    const h = mount({ tasks: [call], dataLoaded: false });
    h.api().logMissed(call, '');
    h.state.dataLoaded = true;
    h.state.syncable = false;
    h.render();
    await settle();
    expect(h.state.notes).toEqual({});
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
    expect(h.state.toast).toEqual({ message: 'missedLog.notesFailed', kind: 'warning' });
    expect(h.api().isMissedHeld(call)).toBe(false);
    // and a new press says the same at once
    expect(h.api().logMissed(call, '')).toBe('refused');
  });

  it('a held action can be taken back before it runs', async () => {
    const h = mount({ tasks: [call], dataLoaded: false });
    h.api().logMissed(call, '');
    h.api().cancelHeldMissed(call);
    h.state.notes = {};
    h.state.dataLoaded = true;
    h.render();
    await settle();
    expect(h.state.notes).toEqual({});
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
  });

  it('a vault that is still reconnecting holds too, and the hold looks again on its own', async () => {
    const files = {};
    const io = {
      emit: vi.fn(() => true),
      readFresh: vi.fn(async (_h, _p, date) => (date in files ? { text: files[date] } : null)),
      writeFile: vi.fn(async (_h, _p, date, text) => { files[date] = text; }),
    };
    const h = mount({ tasks: [call], obsidian: { handle: null }, io });
    expect(h.api().logMissed(call, 'no time')).toBe('held');
    h.refs.vault.current = {}; // reconnected: a ref, so nothing re-renders
    await vi.advanceTimersByTimeAsync(2000);
    expect(files['2026-12-08']).toContain(callLine);
    expect(io.emit).not.toHaveBeenCalled();
    expect(h.state.tasks).toEqual([]);
  });
});

describe('a vault that does not come back', () => {
  it('says it is waiting for the vault, and lets the action go after a minute with nothing changed', async () => {
    const io = { emit: vi.fn(() => true), readFresh: vi.fn(), writeFile: vi.fn() };
    const h = mount({ tasks: [call], obsidian: { handle: null }, io });
    expect(h.api().logMissed(call, 'no time')).toBe('held');
    expect(h.state.toast).toEqual({ message: 'missedLog.waitingVault:Call the bank' });
    await vi.advanceTimersByTimeAsync(VAULT_WAIT_MAX_MS - 2000);
    expect(h.api().isMissedHeld(call)).toBe(true);
    await vi.advanceTimersByTimeAsync(4000);
    expect(h.api().isMissedHeld(call)).toBe(false);
    expect(h.state.toast).toEqual({ message: 'missedLog.vaultUnreachable', kind: 'warning' });
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
    expect(io.readFresh).not.toHaveBeenCalled();
    expect(io.emit).not.toHaveBeenCalled();
  });

  it('the notes loading are not timed out: they load, or fail and say so', async () => {
    const h = mount({ tasks: [call], dataLoaded: false });
    expect(h.api().logMissed(call, 'no time')).toBe('held');
    expect(h.state.toast).toEqual({ message: 'missedLog.waiting:Call the bank' });
    await vi.advanceTimersByTimeAsync(VAULT_WAIT_MAX_MS * 3);
    expect(h.api().isMissedHeld(call)).toBe(true);
  });
});

describe('through the Bridge', () => {
  it('sends the line alone and needs no notes loaded; Undo restores the task and asks for the line by hand', async () => {
    const io = { emit: vi.fn(() => true) };
    const h = mount({ tasks: [call], dataLoaded: false, obsidian: { heartbeat: { vaultPosture: 'plugin' } }, io });
    expect(h.api().logMissed(call, 'no time')).toBe('logging');
    await settle();
    expect(io.emit).toHaveBeenCalledWith('completion_log_append', expect.objectContaining({ path: 'Daily/2026-12-08.md', heading: HEADING, entry: callLine }));
    expect(h.state.notes).toEqual({});
    expect(h.state.tasks).toEqual([]);
    expect(await h.state.steps[0].undo()).toEqual({ ok: true, message: 'missedLog.undoneManual:Call the bank' });
    expect(io.emit).toHaveBeenCalledTimes(1);
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
  });

  it('sends the heading as the app\'s copy of the note writes it, for a plugin that matches headings exactly', async () => {
    const io = { emit: vi.fn(() => true) };
    const notes = { '2026-12-08': { text: '# Tue\n\n## Missed Tasks\n\n## Completed\n' } };
    const h = mount({ tasks: [call], notes, obsidian: { heartbeat: { vaultPosture: 'plugin' } }, io });
    h.api().logMissed(call, 'no time');
    await settle();
    expect(io.emit).toHaveBeenCalledWith('completion_log_append', expect.objectContaining({ heading: '## Missed Tasks', entry: callLine }));
    // A day whose note has no such section gets the app's heading.
    const other = { ...call, id: 'c2', date: '2026-12-07' };
    h.state.tasks = [other];
    h.render();
    h.api().logMissed(other, 'no time');
    await settle();
    expect(io.emit).toHaveBeenLastCalledWith('completion_log_append', expect.objectContaining({ heading: HEADING }));
  });

  it('a line the queue refuses leaves the task where it was', async () => {
    const io = { emit: vi.fn(() => false) };
    const h = mount({ tasks: [call], obsidian: { heartbeat: { vaultPosture: 'holding' } }, io });
    h.api().logMissed(call, '');
    await settle();
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
    expect(h.state.toast).toEqual({ message: 'missedLog.failedQueue', kind: 'warning' });
    expect(h.state.steps).toEqual([]);
  });
});

// A task that is a line in the Obsidian vault. Binned while its line is
// open, the vault puts it back: so the line is marked cancelled first, and
// where it cannot be, nothing is done at all.
describe('a task that is a line in the vault', () => {
  const plants = {
    id: 'obsidian-2026-12-08-k3x9', title: 'Water the plants #obsidian', importSource: 'obsidian',
    obsidianRawTitle: 'Water the plants', obsidianBlockId: 'k3x9', obsidianFileDate: '2026-12-08',
    date: '2026-12-08', startTime: '09:00', duration: 30, lastModified: '2026-12-08T08:00:00.000Z',
  };
  const NOTE = '## Tasks\n- [ ] 09:00-09:30 Water the plants ^dg-k3x9\n- [ ] Feed the cat\n';
  const CANCELLED = NOTE.replace('- [ ] 09:00', '- [-] 09:00');
  const MISSED = '- ❌ 09:00–09:30 Water the plants — no water #obsidian';
  const folder = (files) => ({
    emit: vi.fn(() => true),
    readFresh: vi.fn(async (_h, _p, date) => (date in files ? { text: files[date] } : null)),
    writeFile: vi.fn(async (_h, _p, date, text) => { files[date] = text; }),
  });

  it('direct: the missed line, then the task\'s own line cancelled, then the task binned with the mark; Undo opens the line, brings the task back and removes the missed line', async () => {
    const files = { '2026-12-08': NOTE };
    const io = folder(files);
    const h = mount({ tasks: [plants], obsidian: { handle: {} }, io });
    expect(h.api().hasVaultLine(plants)).toBe(true);
    expect(h.api().hasVaultLine(call)).toBe(false);
    expect(h.api().logMissed(plants, 'no water')).toBe('logging');
    await settle();
    expect(files['2026-12-08']).toBe(`${CANCELLED}\n${HEADING}\n${MISSED}\n`);
    expect(h.state.tasks).toEqual([]);
    expect(h.state.bin).toHaveLength(1);
    // The mark is the entry's own delete stamp (isLineRetired): an open line
    // read from an older copy of the note will not put the task back.
    expect(h.state.bin[0]._lineRetiredAt).toBe(h.state.bin[0].deletedAt);
    expect(io.emit).not.toHaveBeenCalled();

    expect(await h.state.steps[0].undo()).toEqual({ ok: true, message: 'missedLog.undone:Water the plants #obsidian' });
    expect(files['2026-12-08']).toBe(`${NOTE}\n${HEADING}\n`);
    expect(h.state.bin).toEqual([]);
    expect(h.state.tasks.map((x) => x.id)).toEqual([plants.id]);
    expect(h.state.tasks[0]._lineRetiredAt).toBeUndefined();

    expect(await h.state.steps[0].redo()).toMatchObject({ ok: true });
    expect(files['2026-12-08']).toContain('- [-] 09:00-09:30 Water the plants ^dg-k3x9');
    expect(h.state.bin[0]._lineRetiredAt).toBe(h.state.bin[0].deletedAt);
  });

  it('direct: a line that cannot be cancelled takes the missed line back and leaves the task', async () => {
    const files = { '2026-12-08': NOTE };
    const io = folder(files);
    // The first write (the missed line) lands; the second (the task's line) fails; the third takes the missed line back.
    let writes = 0;
    io.writeFile.mockImplementation(async (_h, _p, date, text) => { writes += 1; if (writes === 2) throw new Error('denied'); files[date] = text; });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = mount({ tasks: [plants], obsidian: { handle: {} }, io });
    h.api().logMissed(plants, 'no water');
    await settle();
    await settle();
    quiet.mockRestore();
    expect(h.state.tasks.map((x) => x.id)).toEqual([plants.id]);
    expect(h.state.bin).toEqual([]);
    expect(h.state.steps).toEqual([]);
    expect(h.state.toast).toEqual({ message: 'missedLog.failed', kind: 'warning' });
    expect(files['2026-12-08']).toBe(`${NOTE}\n${HEADING}\n`);
  });

  it('through the Bridge: the missed line and the cancel travel as two messages; Undo asks for the line to be opened again', async () => {
    const io = { emit: vi.fn(() => true) };
    const h = mount({ tasks: [plants], dataLoaded: false, obsidian: { heartbeat: { vaultPosture: 'plugin' } }, io, extra: { pluginCanCancel: () => true } });
    h.api().logMissed(plants, 'no water');
    await settle();
    expect(io.emit.mock.calls.map((c) => c[0])).toEqual(['completion_log_append', 'task_cancel']);
    expect(io.emit).toHaveBeenLastCalledWith('task_cancel', { path: 'Daily/2026-12-08.md', blockId: 'k3x9', obsidianRawTitle: 'Water the plants', cancelled: true });
    expect(h.state.tasks).toEqual([]);
    expect(h.state.bin[0]._lineRetiredAt).toBe(h.state.bin[0].deletedAt);

    expect(await h.state.steps[0].undo()).toEqual({ ok: true, message: 'missedLog.undoneManual:Water the plants #obsidian' });
    expect(io.emit).toHaveBeenLastCalledWith('task_cancel', expect.objectContaining({ blockId: 'k3x9', cancelled: false }));
    expect(h.state.tasks.map((x) => x.id)).toEqual([plants.id]);
  });

  it('through the Bridge with a plugin from before it could cancel a line: refused with the reason, and nothing is sent', async () => {
    const io = { emit: vi.fn(() => true) };
    const h = mount({ tasks: [plants], obsidian: { heartbeat: { vaultPosture: 'plugin' } }, io, extra: { pluginCanCancel: () => false } });
    h.api().logMissed(plants, 'no water');
    await settle();
    expect(io.emit).not.toHaveBeenCalled();
    expect(h.state.tasks.map((x) => x.id)).toEqual([plants.id]);
    expect(h.state.bin).toEqual([]);
    expect(h.state.toast).toEqual({ message: 'missedLog.needsPlugin', kind: 'warning' });
    // A task that is not a vault line needs nothing from the plugin.
    h.state.tasks = [plants, call];
    h.render();
    h.api().logMissed(call, 'no time');
    await settle();
    expect(io.emit).toHaveBeenCalledTimes(1);
    expect(h.state.tasks.map((x) => x.id)).toEqual([plants.id]);
  });

  it('on a device with no vault: refused with the reason, and the app\'s note is not written', async () => {
    const h = mount({ tasks: [plants], notes: { '2026-12-08': { text: 'Busy day.\n' } } });
    h.api().logMissed(plants, 'no water');
    await settle();
    expect(h.state.notes).toEqual({ '2026-12-08': { text: 'Busy day.\n' } });
    expect(h.state.tasks.map((x) => x.id)).toEqual([plants.id]);
    expect(h.state.bin).toEqual([]);
    expect(h.state.toast).toEqual({ message: 'missedLog.needsVault', kind: 'warning' });
  });

  it('direct, a task in a project\'s note: only the plugin writes there, so it is refused before anything is written', async () => {
    const files = { '2026-12-08': 'Busy day.\n' };
    const io = folder(files);
    const inNote = { ...plants, obsidianNotePath: 'Projects/House.md', obsidianFileDate: undefined };
    const h = mount({ tasks: [inNote], obsidian: { handle: {} }, io });
    h.api().logMissed(inNote, '');
    await settle();
    expect(io.writeFile).not.toHaveBeenCalled();
    expect(files).toEqual({ '2026-12-08': 'Busy day.\n' });
    expect(h.state.tasks.map((x) => x.id)).toEqual([plants.id]);
    expect(h.state.toast).toEqual({ message: 'missedLog.needsVault', kind: 'warning' });
  });

  it('an occurrence of a series is skipped as before: it has no line of its own to cancel', async () => {
    const io = { emit: vi.fn(() => true) };
    const series = { ...run, importSource: 'obsidian', obsidianRawTitle: 'Morning run' };
    const h = mount({ recurring: [series], obsidian: { heartbeat: { vaultPosture: 'plugin' } }, io, extra: { pluginCanCancel: () => false } });
    h.api().logMissed(runOn('2026-12-08'), '');
    await settle();
    expect(io.emit.mock.calls.map((c) => c[0])).toEqual(['completion_log_append']);
    expect(h.state.recurring[0].exceptions['2026-12-08']).toMatchObject({ skipped: true });
  });

  it('Restore from the Recycle Bin opens the line again, for an entry this action marked and no other', async () => {
    const files = { '2026-12-08': NOTE };
    const io = folder(files);
    const h = mount({ tasks: [plants], obsidian: { handle: {} }, io });
    h.api().logMissed(plants, 'no water');
    await settle();
    const entry = h.state.bin[0];
    expect(files['2026-12-08']).toContain('- [-] 09:00');
    // An ordinary bin entry: nothing is read or written.
    const reads = io.readFresh.mock.calls.length;
    h.api().reopenVaultLine({ ...entry, _lineRetiredAt: undefined });
    h.api().reopenVaultLine({ ...entry, deletedAt: '2026-12-11T00:00:00.000Z' });
    await settle();
    expect(io.readFresh.mock.calls.length).toBe(reads);
    h.api().reopenVaultLine(entry);
    await settle();
    expect(files['2026-12-08']).toContain('- [ ] 09:00-09:30 Water the plants ^dg-k3x9');
    // The missed line is the record of what happened, and stays.
    expect(files['2026-12-08']).toContain(MISSED);
  });
});

describe('the first sync of the session', () => {
  it('without Obsidian the line waits for it, says so, and is written once sync has caught up', async () => {
    let settled = false;
    const h = mount({ tasks: [call], notes: { '2026-12-08': { text: 'Busy day.\n' } }, extra: { syncSettled: () => settled } });
    expect(h.api().logMissed(call, 'no time')).toBe('held');
    expect(h.state.toast).toEqual({ message: 'missedLog.waitingSync:Call the bank' });
    expect(h.api().isMissedHeld(call)).toBe(true);
    await vi.advanceTimersByTimeAsync(4000);
    // MUTATION: without syncSettled in missedLogRoute the line is written
    // here, into a copy of the note the pull is about to replace.
    expect(h.state.notes).toEqual({ '2026-12-08': { text: 'Busy day.\n' } });
    expect(h.state.tasks.map((x) => x.id)).toEqual(['c1']);
    // The pull lands: the note is the other device's now, and the line joins it.
    h.state.notes = { '2026-12-08': { text: 'Busy day.\nAdded on the laptop.\n' } };
    h.render();
    settled = true; // a ref in the app: nothing re-renders
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.state.notes['2026-12-08'].text).toBe(`Busy day.\nAdded on the laptop.\n\n${HEADING}\n${callLine}\n`);
    expect(h.state.tasks).toEqual([]);
  });

  it('a vault route does not wait for it: it adds one line to the vault\'s own note', async () => {
    const io = { emit: vi.fn(() => true) };
    const h = mount({ tasks: [call], obsidian: { heartbeat: { vaultPosture: 'plugin' } }, io, extra: { syncSettled: () => false } });
    expect(h.api().logMissed(call, 'no time')).toBe('logging');
    await settle();
    expect(io.emit).toHaveBeenCalledTimes(1);
  });
});

describe('the heading setting', () => {
  it('a value is kept on one line; a blank one goes back to the default at the next miss', () => {
    saveMissedLogHeading('  ## Didn\'t happen\n');
    expect(readMissedLogHeading()).toBe('## Didn\'t happen');
    saveMissedLogHeading('   ');
    expect(readMissedLogHeading()).toBeNull();
  });
});

describe('Log and reschedule (#2667)', () => {
  const confirm = (h, task, options, open = {}) => { h.api().openLogMissed(task, open); h.api().confirmLogMissed('no time', options); };

  it('opens the form on the task as it was logged, once it is logged, and the undo step is the miss alone', async () => {
    const onLeave = vi.fn();
    const onReschedule = vi.fn(() => h.state.bin.length === 1);
    const h = mount({ tasks: [call], extra: { onReschedule } });
    confirm(h, call, { reschedule: true }, { onLeave });
    expect(onReschedule).not.toHaveBeenCalled();
    await settle();
    expect(onReschedule).toHaveBeenCalledTimes(1);
    expect(onReschedule).toHaveBeenCalledWith({ task: call, onLeave });
    expect(onReschedule).toHaveReturnedWith(true); // the task was binned by then
    expect(h.state.toast).toEqual({ message: 'missedLog.logged:Call the bank', actionable: true });
    expect(h.state.steps).toHaveLength(1);
    await h.state.steps[0].undo();
    await h.state.steps[0].redo();
    expect(onReschedule).toHaveBeenCalledTimes(1);
  });
  it('a plain Log opens nothing', async () => {
    const onReschedule = vi.fn();
    const h = mount({ tasks: [call], extra: { onReschedule } });
    confirm(h, call);
    await settle();
    expect(h.state.bin).toHaveLength(1);
    expect(onReschedule).not.toHaveBeenCalled();
  });
  it('a form already up is left alone: the toast offers it', async () => {
    const h = mount({ tasks: [call], extra: { onReschedule: () => false } });
    confirm(h, call, { reschedule: true });
    await settle();
    expect(h.state.toast).toEqual({ message: 'missedLog.logged:Call the bank', actionable: true, reschedule: { task: call, onLeave: undefined } });
  });
  it('an action that was held opens no form later: the toast offers it', async () => {
    const onReschedule = vi.fn(() => true);
    const h = mount({ tasks: [call], dataLoaded: false, extra: { onReschedule } });
    confirm(h, call, { reschedule: true });
    await settle();
    h.state.dataLoaded = true;
    h.render();
    await settle();
    expect(h.state.bin).toHaveLength(1);
    expect(onReschedule).not.toHaveBeenCalled();
    expect(h.state.toast.reschedule).toEqual({ task: call, onLeave: undefined });
  });
  it('a miss that could not be logged reschedules nothing', async () => {
    const onReschedule = vi.fn();
    const h = mount({ tasks: [{ ...call, completed: true }], extra: { onReschedule } });
    confirm(h, call, { reschedule: true });
    await settle();
    expect(h.state.bin).toEqual([]);
    expect(onReschedule).not.toHaveBeenCalled();
    expect(h.state.toast).toEqual({ message: 'missedLog.changed', kind: 'warning' });
  });
});
