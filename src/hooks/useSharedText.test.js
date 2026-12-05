import { beforeEach, describe, expect, it, vi } from 'vitest';

// Just enough of React for one hook: refs and callbacks that last across
// renders, and effects run (after the body, in order) when their deps change
// or, with no deps, on every render.
const react = vi.hoisted(() => ({ slots: [], index: 0, effects: [] }));
vi.mock('react', () => {
  const slot = (make) => {
    const n = react.index++;
    if (!(n in react.slots)) react.slots[n] = make();
    return react.slots[n];
  };
  return {
    useRef: (initial) => slot(() => ({ current: initial })),
    useCallback: (fn) => slot(() => fn),
    useEffect: (effect, deps) => {
      const state = slot(() => ({ deps: undefined, ran: false }));
      const changed = !deps || !state.ran || deps.some((d, i) => d !== state.deps[i]);
      if (changed) react.effects.push(() => { state.deps = deps; state.ran = true; effect(); });
    },
  };
});
import useSharedText from './useSharedText.js';

// A plain alias, as useCalendarFileImport.test.js does: the stub above is not React.
const runHook = useSharedText;

const long = 'Minutes\n- call Dana\n- send the contract';

/** The app around the hook: two surfaces, each open or closed, and what they were opened on. */
function harness({ brainDumpAvailable = true } = {}) {
  react.slots = []; // a fresh instance of the hook
  const app = { showAddTask: false, brainDumpOpen: false, brainDumpAvailable, form: [], dump: [] };
  let api;
  const render = () => {
    react.index = 0;
    react.effects = [];
    api = runHook({
      showAddTask: app.showAddTask,
      brainDumpOpen: app.brainDumpOpen,
      brainDumpAvailable: app.brainDumpAvailable,
      // Like the app's setters: the state changes, the render comes after.
      openTaskForm: (text) => { app.form.push(text); app.showAddTask = true; app.dirty = true; },
      openBrainDump: (text) => { app.dump.push(text); app.brainDumpOpen = true; app.dirty = true; },
    });
    const effects = react.effects;
    for (const run of effects) run();
  };
  // Render until nothing an effect did asks for another one, as React does.
  const settle = () => { do { app.dirty = false; render(); } while (app.dirty); };
  settle();
  return {
    app,
    receive: (texts, options) => { api.receive(texts, options); settle(); },
    receiveWithoutRender: (texts, options) => api.receive(texts, options),
    settle,
    closeForm: () => { app.showAddTask = false; settle(); },
    closeDump: () => { app.brainDumpOpen = false; settle(); },
    set: (patch) => { Object.assign(app, patch); settle(); },
  };
}

beforeEach(() => { react.slots = []; react.index = 0; react.effects = []; });

describe('useSharedText', () => {
  it('opens the Add-task form on a link or a line, as sharing always did', () => {
    const h = harness();
    h.receive(['Kitchen ideas https://example.org/k']);
    expect(h.app.form).toEqual(['Kitchen ideas https://example.org/k']);
    expect(h.app.dump).toEqual([]);
  });

  it('opens the brain dump dialog on a long share, with the text in it', () => {
    const h = harness();
    h.receive([long]);
    expect(h.app.dump).toEqual([long]);
    expect(h.app.form).toEqual([]);
  });

  it('opens the form on a long share while brain dump is off', () => {
    const h = harness({ brainDumpAvailable: false });
    h.receive([long]);
    expect(h.app.form).toEqual([long]);
    expect(h.app.dump).toEqual([]);
  });

  // MUTATION: open them in a loop, and each replaces the one before it: only
  // the last share of a batch is ever seen.
  it('shows a batch one at a time, each on its own surface, the next when the last closes', () => {
    const h = harness();
    h.receive(['First task', long, 'Third task']);
    expect(h.app.form).toEqual(['First task']);
    expect(h.app.dump).toEqual([]);
    h.closeForm();
    expect(h.app.dump).toEqual([long]);
    expect(h.app.form).toEqual(['First task']);
    h.closeDump();
    expect(h.app.form).toEqual(['First task', 'Third task']);
    h.closeForm();
    expect(h.app.form).toHaveLength(2);
    expect(h.app.dump).toHaveLength(1);
  });

  // MUTATION: open regardless, and a share replaces the text the user has
  // pasted into the dialog, or the task they were halfway through typing.
  it('waits for a dialog or a form the user already has open', () => {
    const h = harness();
    h.set({ brainDumpOpen: true });
    h.receive([long, 'A task']);
    expect(h.app.dump).toEqual([]);
    expect(h.app.form).toEqual([]);
    h.closeDump();
    expect(h.app.dump).toEqual([long]);

    const g = harness();
    g.set({ showAddTask: true });
    g.receive(['A task']);
    expect(g.app.form).toEqual([]);
    g.closeForm();
    expect(g.app.form).toEqual(['A task']);
  });

  // MUTATION: without the opening flag, two shares read in one tick (before
  // the render that shows the first surface open) both open.
  it('opens one surface when two shares arrive before the next render', () => {
    const h = harness();
    h.receiveWithoutRender(['First task']);
    h.receiveWithoutRender(['Second task']);
    expect(h.app.form).toEqual(['First task']);
    h.settle();
    h.closeForm();
    expect(h.app.form).toEqual(['First task', 'Second task']);
  });

  it('decides where a share goes when it opens, not when it arrived', () => {
    const h = harness();
    h.set({ showAddTask: true });
    h.receive([long]);
    h.set({ brainDumpAvailable: false }); // switched off while it waited
    h.closeForm();
    expect(h.app.form).toEqual([long]);
    expect(h.app.dump).toEqual([]);
  });

  it("gives the form Android's first 500 characters, and the dialog everything", () => {
    const text = `${'a'.repeat(700)}`;
    const off = harness({ brainDumpAvailable: false });
    off.receive([text], { taskLimit: 500 });
    expect(off.app.form).toEqual(['a'.repeat(500)]);
    const on = harness();
    on.receive([text], { taskLimit: 500 });
    expect(on.app.dump).toEqual([text]);
  });

  it('ignores what is not a text', () => {
    const h = harness();
    h.receive(['', '   ', null, 42, undefined]);
    h.receive(undefined);
    expect(h.app.form).toEqual([]);
    expect(h.app.dump).toEqual([]);
  });
});
