// The running session as the Mac menu bar's progress bar and the tray popup get
// it (#2623): Focus Mode's, or hyperGLANCE's, which the bar left out at first
// (#2629). `mode` says which, for the popup's Stop and Skip. `totalSeconds` is
// the phase's full length, for the bar. A focus session left for the calendar
// is still one, paused (`away`); a hyperGLANCE session left waits on its bar in
// the timeline, so it is not.
export function buildTrayFocusState(s) {
  const total = (phase, work, short, long) => (phase === 'longBreak' ? long : phase === 'work' ? work : short) * 60;
  if (s.showHyperGlanceMode && !s.hgShowSettings && !s.hgCompleted) {
    return {
      active: true, mode: 'hyperglance', away: false,
      phase: s.hgTimerPhase, secondsRemaining: s.hgTimerSeconds,
      totalSeconds: total(s.hgTimerPhase, s.hgWorkMinutes, s.hgBreakMinutes, s.hgLongBreakMinutes),
      running: s.hgTimerRunning, cycleCount: s.hgCycleCount,
    };
  }
  return {
    active: !!s.showFocusMode && !s.focusShowStats && !s.focusShowSettings, mode: 'focus', away: !!s.focusAway,
    phase: s.focusPhase, secondsRemaining: s.focusTimerSeconds,
    totalSeconds: total(s.focusPhase, s.focusWorkMinutes, s.focusBreakMinutes, s.focusLongBreakMinutes),
    running: s.focusTimerRunning, cycleCount: s.focusCycleCount,
  };
}
