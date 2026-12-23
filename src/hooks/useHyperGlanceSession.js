import { useRef } from 'react';
import { holdFocusScreen, releaseFocusScreen } from '../utils/focusScreen.js';

// A hyperGLANCE session: entering, leaving, coming back and completing.
//
// Leaving ("Exit, I'll come back") keeps the session, and entering the same
// one again goes on from where it was: the phase, its remaining time, the
// cycles and the elapsed time (#2629). It used to open on the settings with
// all of them at zero. A session already completed can be entered again for
// more work; completing it again adds to the completion it has, so the day
// keeps one per session.

const completionOf = (project, date) => (project?.hyperglance?.completions || []).find(c => c.date === date);

/** The project's completions with this session's added, or added to. */
export function withCompletion(completions, date, stats, at) {
  const list = completions || [];
  if (!list.some(c => c.date === date)) return [...list, { date, completedAt: at, ...stats }];
  return list.map(c => (c.date !== date ? c : {
    ...c, ...stats, completedAt: at,
    elapsedSeconds: (c.elapsedSeconds || 0) + (stats.elapsedSeconds || 0),
    cycleCount: (c.cycleCount || 0) + (stats.cycleCount || 0),
  }));
}

export default function useHyperGlanceSession({
  projects, updateProject, instantiateHGTemplateTasks, wakeLockSentinel, hgElapsedRef,
  showHyperGlanceMode, setShowHyperGlanceMode,
  hyperGlanceProjectId, setHyperGlanceProjectId,
  hyperGlanceSessionDate, setHyperGlanceSessionDate,
  setHgTimerSeconds, hgTimerRunning, setHgTimerRunning, hgTimerPhase, setHgTimerPhase,
  hgWorkMinutes, hgBreakMinutes, hgLongBreakMinutes, hgCycleCount, setHgCycleCount,
  setHgExitConfirm, hgShowSettings, setHgShowSettings, hgCompleted, setHgCompleted,
}) {
  // What leaving found, to put back on return.
  const leftRef = useRef({ wasRunning: false, wasFullscreen: false });
  // One completion per run of the session, however often it is asked for.
  const recordedRef = useRef(false);

  const enterHyperGlanceMode = (projectId, date) => {
    const project = projects.find(p => p.id === projectId);
    if (!project) return;
    const underWay = projectId === hyperGlanceProjectId && date === hyperGlanceSessionDate && !hgShowSettings && !hgCompleted;
    if (underWay) {
      if (showHyperGlanceMode) return;
      setShowHyperGlanceMode(true);
      if (leftRef.current.wasRunning) setHgTimerRunning(true);
      holdFocusScreen(wakeLockSentinel, { fullscreen: leftRef.current.wasFullscreen });
      return;
    }
    // A completed session already had its template tasks.
    if (!completionOf(project, date)) instantiateHGTemplateTasks(project, date);
    recordedRef.current = false;
    hgElapsedRef.current = 0;
    setHyperGlanceProjectId(projectId);
    setHyperGlanceSessionDate(date);
    setHgTimerSeconds(0);
    setHgTimerRunning(false);
    setHgTimerPhase('work');
    setHgCycleCount(0);
    setHgExitConfirm(false);
    setHgShowSettings(true);
    setHgCompleted(false);
    setShowHyperGlanceMode(true);
    holdFocusScreen(wakeLockSentinel);
  };

  // Close the modal but leave the session open (its bar stays on the timeline).
  const exitHyperGlanceMode = () => {
    if (showHyperGlanceMode) leftRef.current = { wasRunning: hgTimerRunning, wasFullscreen: !!document.fullscreenElement };
    setHgTimerRunning(false);
    setHgExitConfirm(false);
    setShowHyperGlanceMode(false);
    releaseFocusScreen(wakeLockSentinel);
  };

  const completeHyperGlanceSession = (stats = {}) => {
    if (!hyperGlanceProjectId || !hyperGlanceSessionDate || recordedRef.current) return;
    const project = projects.find(p => p.id === hyperGlanceProjectId);
    if (!project) return;
    recordedRef.current = true;
    const hg = project.hyperglance || {};
    // Use updateProject so updatedAt is bumped — cloud sync uses updatedAt for
    // conflict resolution, so a raw setProjects would let stale remote copies win.
    updateProject(hyperGlanceProjectId, {
      hyperglance: { ...hg, completions: withCompletion(hg.completions, hyperGlanceSessionDate, stats, new Date().toISOString()) },
    });
    setHgTimerRunning(false);
    setHgExitConfirm(false);
    // Don't close the modal here — the modal handles showing the summary screen
    // and the user dismisses it via the "Done" button (exitHyperGlanceMode).
  };

  const startHyperGlanceTimer = () => {
    setHgShowSettings(false);
    setHgTimerSeconds(hgWorkMinutes * 60);
    setHgTimerRunning(true);
    setHgTimerPhase('work');
    setHgCycleCount(0);
  };

  const skipHyperGlancePhase = () => {
    if (hgTimerPhase === 'work') {
      const cycles = hgCycleCount + 1;
      const long = cycles % 4 === 0;
      setHgCycleCount(cycles);
      setHgTimerPhase(long ? 'longBreak' : 'shortBreak');
      setHgTimerSeconds((long ? hgLongBreakMinutes : hgBreakMinutes) * 60);
    } else {
      setHgTimerPhase('work');
      setHgTimerSeconds(hgWorkMinutes * 60);
    }
  };

  return { enterHyperGlanceMode, exitHyperGlanceMode, completeHyperGlanceSession, startHyperGlanceTimer, skipHyperGlancePhase };
}
