import { beforeEach, describe, expect, it, vi } from 'vitest';

let slots, cursor;
vi.mock('react', () => ({ useRef: init => slots[cursor++] ??= { current: init } }));
const screen = vi.hoisted(() => ({ hold: vi.fn(), release: vi.fn() }));
vi.mock('../utils/focusScreen.js', () => ({ holdFocusScreen: screen.hold, releaseFocusScreen: screen.release }));
const { default: renderSession, withCompletion } = await import('./useHyperGlanceSession.js');

const DATE = '2026-10-09';
let d;
const call = (name, ...args) => { cursor = 0; return renderSession({ ...d })[name](...args); };
beforeEach(() => {
  slots = []; vi.clearAllMocks(); vi.stubGlobal('document', {});
  d = {
    projects: [{ id: 'p', hyperglance: { completions: [] } }, { id: 'q', hyperglance: {} }],
    instantiateHGTemplateTasks: vi.fn(), wakeLockSentinel: { current: null }, hgElapsedRef: { current: 0 },
    showHyperGlanceMode: false, hyperGlanceProjectId: null, hyperGlanceSessionDate: null, hgTimerRunning: false, hgTimerPhase: 'work',
    hgWorkMinutes: 25, hgBreakMinutes: 5, hgLongBreakMinutes: 15, hgCycleCount: 0, hgShowSettings: true, hgCompleted: false,
  };
  d.updateProject = vi.fn((id, changes) => { d.projects = d.projects.map(p => (p.id === id ? { ...p, ...changes } : p)); });
  for (const key of ['ShowHyperGlanceMode', 'HyperGlanceProjectId', 'HyperGlanceSessionDate', 'HgTimerSeconds', 'HgTimerRunning', 'HgTimerPhase', 'HgCycleCount', 'HgExitConfirm', 'HgShowSettings', 'HgCompleted']) {
    d[`set${key}`] = value => { d[key[0].toLowerCase() + key.slice(1)] = value; };
  }
});
const start = () => { call('enterHyperGlanceMode', 'p', DATE); call('startHyperGlanceTimer'); };

describe('leaving a hyperGLANCE session and coming back (#2629)', () => {
  it.each([true, false])('goes on from where it was (running=%s)', running => {
    start(); call('skipHyperGlancePhase');
    d.hgTimerSeconds = 123; d.hgTimerRunning = running; d.hgElapsedRef.current = 600;
    call('exitHyperGlanceMode');
    expect(d).toMatchObject({ showHyperGlanceMode: false, hgTimerRunning: false });
    call('enterHyperGlanceMode', 'p', DATE);
    expect(d).toMatchObject({ showHyperGlanceMode: true, hgShowSettings: false, hgTimerSeconds: 123, hgTimerPhase: 'shortBreak', hgCycleCount: 1, hgTimerRunning: running });
    expect(d.hgElapsedRef.current).toBe(600);
    expect(d.instantiateHGTemplateTasks).toHaveBeenCalledTimes(1);
  });
  it('another project starts afresh', () => {
    start(); d.hgTimerSeconds = 123; call('exitHyperGlanceMode');
    call('enterHyperGlanceMode', 'q', DATE);
    expect(d).toMatchObject({ hyperGlanceProjectId: 'q', hgShowSettings: true, hgTimerSeconds: 0 });
  });
});

describe('a completed session', () => {
  it('is recorded once per run, and entered again adds to its completion', () => {
    start(); d.setHgCompleted(true);
    call('completeHyperGlanceSession', { elapsedSeconds: 600, cycleCount: 1, tasksCompleted: 1, tasksTotal: 2 });
    call('completeHyperGlanceSession', { elapsedSeconds: 600, cycleCount: 1 });
    call('exitHyperGlanceMode');
    expect(d.projects[0].hyperglance.completions).toMatchObject([{ date: DATE, elapsedSeconds: 600 }]);
    start(); expect(d.hgCompleted).toBe(false);
    expect(d.instantiateHGTemplateTasks).toHaveBeenCalledTimes(1);
    call('completeHyperGlanceSession', { elapsedSeconds: 300, cycleCount: 2, tasksCompleted: 2, tasksTotal: 2 });
    expect(d.projects[0].hyperglance.completions).toMatchObject([{ date: DATE, elapsedSeconds: 900, cycleCount: 3, tasksCompleted: 2 }]);
  });
  it('leaves the other dates alone', () => {
    const other = { date: '2026-10-08', completedAt: 'x', elapsedSeconds: 5 };
    expect(withCompletion([other], DATE, {}, 'now')).toEqual([other, { date: DATE, completedAt: 'now' }]);
  });
});
