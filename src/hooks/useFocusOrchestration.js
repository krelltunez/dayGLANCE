import { useRef } from 'react';
import { triggerHaptic } from '../native.js';
import { dateToString } from '../utils/taskUtils.js';
import { isFocusTaskActive, refreshFocusBlock } from '../utils/focusBlock.js';
import { holdFocusScreen, releaseFocusScreen } from '../utils/focusScreen.js';

// Focus entry, phase boundaries and settlement share the timer and ledger hooks.
// Keep legacy accounting frozen at its event boundary while a write is pending.
export default function useFocusOrchestration({
  joboEnabled, focusDoRef,
  showFocusMode, setShowFocusMode,
  focusPhase, setFocusPhase,
  focusTimerSeconds, setFocusTimerSeconds,
  focusCycleCount, setFocusCycleCount,
  focusSessionStart, setFocusSessionStart,
  focusWorkMinutes, setFocusWorkMinutes,
  focusBreakMinutes, setFocusBreakMinutes,
  focusLongBreakMinutes, setFocusLongBreakMinutes,
  focusCompletedTasks, setFocusCompletedTasks,
  setFocusShowStats, focusShowSettings, setFocusShowSettings,
  focusTimerRunning, setFocusTimerRunning,
  focusAway, setFocusAway, setFocusAwayMs,
  focusTaskMinutes, setFocusTaskMinutes,
  focusBlockTasks, setFocusBlockTasks, setFocusLog,
  focusTimerRef, wakeLockSentinel,
  setTasks, computeFocusBlockTasks, getTasksForDate,
  playFocusSound, onboardingProgress, setOnboardingProgress,
}) {
  const focusEndedRef = useRef(false);
  const focusExitBoundaryRef = useRef(null);
  // Going to the calendar and back (#2629): the stretches of the session before
  // the current one, when the current one began (null: with the session), and
  // what to put back. `since` is set only while away.
  const freshVisits = () => ({ stretches: [], stretchStart: null, since: null, wasRunning: false, wasFullscreen: false });
  const visitsRef = useRef(freshVisits());

  // How many session spans one day keeps for the Day Dial's focus rail.
  // A day cannot hold many real sessions; this only bounds the pathological
  // open-and-close case.
  const FOCUS_SPANS_PER_DAY = 60;

  // `taskId` (optional): the task a request named — the Up Next widget's
  // Focus button (dayglance://startFocus?id=). It joins the session when the
  // block derived from NOW does not already hold it, and is the session on its
  // own when there is no block. A completed one joins too, marked `refocused`
  // (utils/focusBlock.js). Only an id counts: this is also a click handler,
  // and an event is not a task.
  const namedTask = (taskId) => {
    if ((typeof taskId !== 'string' && typeof taskId !== 'number') || taskId === '') return null;
    const named = getTasksForDate(new Date()).find(t => String(t.id) === String(taskId));
    return named ? { ...named, ...(named.completed ? { refocused: true } : {}) } : null;
  };
  const withNamed = (block, named) => {
    if (!named) return block;
    const held = block.find(t => String(t.id) === String(named.id));
    if (!held) return [named, ...block];
    return named.refocused && !held.refocused ? block.map(t => (t === held ? named : t)) : block;
  };

  const enterFocusMode = (taskId) => {
    if (focusDoRef.current?.isPending()) return;
    // A session is waiting: every way in goes back to it, never over it.
    if (showFocusMode && focusAway) { returnToFocus(taskId); return; }
    if (joboEnabled && showFocusMode) return;
    focusEndedRef.current = false;
    focusExitBoundaryRef.current = null;
    setShowFocusMode(true);
    setFocusShowSettings(true);
    setFocusShowStats(false);
    setFocusPhase('work');
    setFocusTimerSeconds(0);
    setFocusCycleCount(0);
    setFocusSessionStart(null);
    setFocusCompletedTasks(new Set());
    setFocusTimerRunning(false);
    setFocusTaskMinutes({});
    visitsRef.current = freshVisits();
    setFocusAway(false);
    setFocusAwayMs(0);
    const block = withNamed(computeFocusBlockTasks(), namedTask(taskId));
    setFocusBlockTasks(block);
    focusDoRef.current?.begin(block);
    setFocusWorkMinutes(25);
    setFocusBreakMinutes(5);
    setFocusLongBreakMinutes(15);
    holdFocusScreen(wakeLockSentinel);
  };

  // To the calendar, keeping the session (#2629): paused, off the screen, with
  // everything where it was. The timer pauses because time spent rearranging
  // the day is neither work nor the break.
  const leaveFocusMode = () => {
    if (!showFocusMode || focusAway || focusShowSettings || focusDoRef.current?.isPending()) return;
    const now = new Date();
    const visits = visitsRef.current;
    visitsRef.current = {
      stretches: [...visits.stretches, { start: visits.stretchStart ?? focusSessionStart, end: now }],
      stretchStart: null, since: now, wasRunning: focusTimerRunning, wasFullscreen: !!document.fullscreenElement,
    };
    setFocusTimerRunning(false);
    setFocusAway(true);
    releaseFocusScreen(wakeLockSentinel);
  };

  // Close the time away: it counts in neither the session's length nor its log.
  const endVisit = (now) => {
    const { since } = visitsRef.current;
    if (!since) return;
    setFocusAwayMs(ms => ms + Math.max(0, now - since));
    visitsRef.current = { ...visitsRef.current, since: null, stretchStart: now };
  };

  const returnToFocus = (taskId) => {
    if (!showFocusMode || !focusAway) return;
    const { wasRunning, wasFullscreen } = visitsRef.current;
    endVisit(new Date());
    // A settlement opened meanwhile (Stop or Skip from the tray or a
    // notification) is what there is to come back to: its tasks are frozen.
    if (!focusDoRef.current?.isPending()) {
      const liveOf = old => getTasksForDate(old.date ? new Date(old.date + 'T12:00:00') : new Date()).find(t => t.id === old.id);
      const block = withNamed(refreshFocusBlock(focusBlockTasks, liveOf, computeFocusBlockTasks()), namedTask(taskId));
      setFocusBlockTasks(block);
      // One marked not complete in the calendar is open again here.
      const reopened = new Set(block.filter(t => !t.completed).map(t => t.id));
      setFocusCompletedTasks(prev => new Set([...prev].filter(id => !reopened.has(id))));
      focusDoRef.current?.updateBlock(block);
      if (wasRunning) setFocusTimerRunning(true);
    }
    setFocusAway(false);
    // Full screen only if it was left in it: someone who turned it off keeps it off.
    holdFocusScreen(wakeLockSentinel, { fullscreen: wasFullscreen });
  };

  const startFocusTimer = () => {
    if ((joboEnabled && !focusShowSettings) || focusDoRef.current?.isPending()) return;
    setFocusShowSettings(false);
    setFocusSessionStart(new Date());
    visitsRef.current = freshVisits();
    setFocusAway(false);
    setFocusAwayMs(0);
    setFocusPhase('work');
    setFocusTimerSeconds(focusWorkMinutes * 60);
    setFocusTimerRunning(true);
    playFocusSound('work');
    triggerHaptic('medium');
    if (!onboardingProgress.hasUsedFocusMode) {
      setOnboardingProgress(prev => ({ ...prev, hasUsedFocusMode: true }));
    }
  };

  // Freeze legacy accounting at the event that used to run it. Do review may
  // complete a task or wait for storage, but cannot change those recipients.
  const captureFocusBoundary = () => ({
    endedAt: new Date(), phase: focusPhase, timerSeconds: focusTimerSeconds, workMinutes: focusWorkMinutes,
    cycleCount: focusCycleCount, taskMinutes: { ...focusTaskMinutes },
    completedTasks: new Set(focusCompletedTasks), blockTasks: focusBlockTasks,
    sessionStart: focusSessionStart,
  });
  // The session as the stretches it ran in, without the time away.
  const sessionStretches = (boundary) => {
    const { stretches, stretchStart, since } = visitsRef.current;
    const last = since ? [] : [{ start: stretchStart ?? boundary.sessionStart, end: boundary.endedAt }];
    return [...stretches, ...last].filter(s => s.end > s.start);
  };
  const finishExitFocusMode = (showStats = true, completedActionId = null, boundary = captureFocusBoundary()) => {
    if (joboEnabled && focusEndedRef.current) return;
    focusEndedRef.current = joboEnabled;
    focusDoRef.current?.finish();
    setFocusTimerRunning(false);
    if (focusTimerRef.current) {
      clearInterval(focusTimerRef.current);
      focusTimerRef.current = null;
    }
    // Distribute partial work time for current in-progress work cycle
    const minutesCopy = { ...boundary.taskMinutes };
    if (boundary.phase === 'work' && boundary.timerSeconds < boundary.workMinutes * 60) {
      const elapsedMinutes = (boundary.workMinutes * 60 - boundary.timerSeconds) / 60;
      const activeTasks = boundary.blockTasks.filter(t => isFocusTaskActive(t, boundary.completedTasks));
      if (activeTasks.length > 0) {
        const perTask = elapsedMinutes / activeTasks.length;
        activeTasks.forEach(t => {
          minutesCopy[t.id] = (minutesCopy[t.id] || 0) + perTask;
        });
      }
    }
    if (Object.keys(minutesCopy).length > 0) {
      setTasks(prev => prev.map(t => {
        if (minutesCopy[t.id]) {
          return { ...t, focusMinutes: (t.focusMinutes || 0) + minutesCopy[t.id] };
        }
        return t;
      }));
    }
    // Record session in daily focus log
    if (boundary.sessionStart) {
      const stretches = sessionStretches(boundary);
      const sessionMinutes = Math.round(stretches.reduce((sum, s) => sum + (s.end - s.start), 0) / 60000);
      if (sessionMinutes > 0) {
        const sessionDateStr = dateToString(new Date(boundary.sessionStart));
        // WHEN the session ran, not just how long — the Day Dial places it
        // against the block it happened in. Minutes-of-day from the start,
        // with the end left unwrapped past 1440 when a session crosses
        // midnight (the log is keyed by the date the session STARTED).
        const startMin = boundary.sessionStart.getHours() * 60 + boundary.sessionStart.getMinutes();
        const spans = stretches.map(s => {
          const start = startMin + Math.round((s.start - boundary.sessionStart) / 60000);
          return { start, end: start + Math.round((s.end - s.start) / 60000) };
        }).filter(s => s.end > s.start);
        setFocusLog(prev => {
          const existing = prev[sessionDateStr] || { totalMinutes: 0, sessions: 0, cyclesCompleted: 0, tasksCompleted: 0 };
          const updated = {
            ...existing,
            totalMinutes: existing.totalMinutes + sessionMinutes,
            sessions: existing.sessions + 1,
            cyclesCompleted: existing.cyclesCompleted + boundary.cycleCount,
            tasksCompleted: existing.tasksCompleted + new Set([...boundary.completedTasks, ...(completedActionId != null ? [completedActionId] : [])]).size,
            // Bounded so that repeatedly opening and closing focus mode can't
            // grow one day's entry without limit; the newest are kept, and
            // totalMinutes above stays complete either way.
            spans: [...(existing.spans || []), ...spans].slice(-FOCUS_SPANS_PER_DAY),
          };
          return { ...prev, [sessionDateStr]: updated };
        });
      }
    }
    // Ended from outside while away (tray, notification): what follows is shown.
    endVisit(boundary.endedAt);
    setFocusAway(false);
    if (showStats) {
      setFocusShowStats(true);
    } else {
      // Exit fullscreen and release wake lock only when closing entirely
      releaseFocusScreen(wakeLockSentinel);
      setShowFocusMode(false);
    }
  };
  const exitFocusMode = (showStats = true) => {
    if (joboEnabled && focusEndedRef.current) { dismissFocusStats(); return; }
    const boundary = focusExitBoundaryRef.current ?? captureFocusBoundary();
    setFocusTimerRunning(false);
    if (focusDoRef.current?.settle(({ completedActionId }) => finishExitFocusMode(showStats, completedActionId, boundary), { exiting: true })) {
      focusExitBoundaryRef.current = boundary;
      return;
    }
    finishExitFocusMode(showStats, null, boundary);
  };

  const dismissFocusStats = () => {
    if (focusDoRef.current?.isPending()) return;
    releaseFocusScreen(wakeLockSentinel);
    setFocusShowStats(false);
    setShowFocusMode(false);
  };

  const advanceFocusPhase = () => {
    const boundary = captureFocusBoundary();
    if (focusPhase === 'work') {
      boundary.cycleCount = focusCycleCount + 1;
      boundary.phase = boundary.cycleCount % 4 === 0 ? 'longBreak' : 'shortBreak';
      boundary.timerSeconds = (boundary.phase === 'longBreak' ? focusLongBreakMinutes : focusBreakMinutes) * 60;
      setFocusCycleCount(boundary.cycleCount);
    } else {
      boundary.phase = 'work';
      boundary.timerSeconds = focusWorkMinutes * 60;
    }
    setFocusPhase(boundary.phase);
    setFocusTimerSeconds(boundary.timerSeconds);
    return boundary;
  };

  const skipFocusPhase = () => {
    if (focusDoRef.current?.isPending() || (joboEnabled && focusEndedRef.current)) return;
    const wasRunning = focusTimerRunning;
    if (focusPhase === 'work') {
      setFocusTimerRunning(false);
      const boundary = advanceFocusPhase();
      const next = ({ allCompleted, completedActionId } = {}) => {
        if (allCompleted) {
          finishExitFocusMode(true, completedActionId, { ...boundary, endedAt: new Date() });
          return;
        }
        setFocusTimerRunning(wasRunning);
      };
      if (!focusDoRef.current?.settle(next, { autoRecordSingle: true })) next();
    } else advanceFocusPhase();
  };

  const advanceFocusTimerEnd = () => {
    const boundary = advanceFocusPhase();
    if (focusPhase === 'work') {
      // Keep the original equal split at expiry, before Do attribution or completion.
      const activeTasks = focusBlockTasks.filter(t => isFocusTaskActive(t, focusCompletedTasks));
      if (activeTasks.length > 0) {
        const perTask = focusWorkMinutes / activeTasks.length;
        activeTasks.forEach(t => {
          boundary.taskMinutes[t.id] = (boundary.taskMinutes[t.id] || 0) + perTask;
        });
        setFocusTaskMinutes(boundary.taskMinutes);
      }
      playFocusSound('break');
    } else playFocusSound('work');
    return boundary;
  };
  const handleFocusTimerEnd = () => {
    if (focusDoRef.current?.isPending() || (joboEnabled && focusEndedRef.current)) return;
    setFocusTimerRunning(false);
    const boundary = advanceFocusTimerEnd();
    const next = ({ allCompleted, completedActionId } = {}) => {
      if (allCompleted) finishExitFocusMode(true, completedActionId, { ...boundary, endedAt: new Date() });
      else setFocusTimerRunning(true);
    };
    if (focusPhase !== 'work' || !focusDoRef.current?.settle(next, { autoRecordSingle: true })) next();
  };

  return { enterFocusMode, leaveFocusMode, returnToFocus, startFocusTimer, exitFocusMode, dismissFocusStats, skipFocusPhase, handleFocusTimerEnd };
}
