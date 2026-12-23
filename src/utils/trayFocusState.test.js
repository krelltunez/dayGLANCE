import { describe, expect, it } from 'vitest';
import { buildTrayFocusState } from './trayFocusState.js';

const focus = { showFocusMode: true, focusPhase: 'shortBreak', focusTimerSeconds: 100, focusTimerRunning: true, focusCycleCount: 1, focusWorkMinutes: 25, focusBreakMinutes: 5, focusLongBreakMinutes: 15 };
const hg = { showHyperGlanceMode: true, hgTimerPhase: 'longBreak', hgTimerSeconds: 200, hgTimerRunning: false, hgCycleCount: 4, hgWorkMinutes: 50, hgBreakMinutes: 10, hgLongBreakMinutes: 20 };

describe('buildTrayFocusState', () => {
  it('sends Focus Mode with its phase length', () => {
    expect(buildTrayFocusState(focus)).toEqual({ active: true, mode: 'focus', away: false, phase: 'shortBreak', secondsRemaining: 100, totalSeconds: 300, running: true, cycleCount: 1 });
    expect(buildTrayFocusState({ ...focus, focusShowSettings: true }).active).toBe(false);
    expect(buildTrayFocusState({ ...focus, focusShowStats: true }).active).toBe(false);
  });
  it('a session left for the calendar is still shown', () => {
    expect(buildTrayFocusState({ ...focus, focusAway: true, focusTimerRunning: false })).toMatchObject({ active: true, away: true, running: false });
  });
  it('sends a hyperGLANCE session the same way (#2629)', () => {
    expect(buildTrayFocusState(hg)).toEqual({ active: true, mode: 'hyperglance', away: false, phase: 'longBreak', secondsRemaining: 200, totalSeconds: 1200, running: false, cycleCount: 4 });
    for (const off of [{ hgShowSettings: true }, { hgCompleted: true }, { showHyperGlanceMode: false }]) {
      expect(buildTrayFocusState({ ...hg, ...off }).active).toBe(false);
    }
  });
});
