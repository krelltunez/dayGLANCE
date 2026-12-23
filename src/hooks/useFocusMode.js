import { useState, useRef, useEffect, useCallback } from 'react';
import { isNativeAndroid, nativeShowFocusTimerNotification, nativeDismissFocusTimerNotification, nativeGetFocusPendingAction } from '../native.js';
import { writeItem } from '../utils/storageWrites.js';
import useEndTimeCountdown from './useEndTimeCountdown.js';

const useFocusMode = ({ onTimerTransition } = {}) => {
  const [showFocusMode, setShowFocusMode] = useState(false);
  const [focusPhase, applyFocusPhase] = useState('work'); // 'work' | 'shortBreak' | 'longBreak'
  const [focusTimerSeconds, setFocusTimerSeconds] = useState(0);
  const [focusCycleCount, setFocusCycleCount] = useState(0);
  const [focusSessionStart, setFocusSessionStart] = useState(null);
  const [focusWorkMinutes, setFocusWorkMinutes] = useState(25);
  const [focusBreakMinutes, setFocusBreakMinutes] = useState(5);
  const [focusLongBreakMinutes, setFocusLongBreakMinutes] = useState(15);
  const [focusCompletedTasks, setFocusCompletedTasks] = useState(new Set());
  const [focusShowStats, setFocusShowStats] = useState(false);
  const [focusShowSettings, setFocusShowSettings] = useState(true);
  const [focusTimerRunning, applyFocusTimerRunning] = useState(false);
  // Away: the session is kept, paused, while the user is in the calendar (#2629).
  const [focusAway, setFocusAway] = useState(false);
  const [focusAwayMs, setFocusAwayMs] = useState(0);
  const [focusTaskMinutes, setFocusTaskMinutes] = useState({});
  const [focusBlockTasks, setFocusBlockTasks] = useState([]);
  const [focusLog, setFocusLog] = useState(() => {
    const saved = localStorage.getItem('day-planner-focus-log');
    return saved ? JSON.parse(saved) : {};
  });
  const [focusLogModalDate, setFocusLogModalDate] = useState(null);
  const wakeLockSentinel = useRef(null);
  const focusTimerRef = useRef(null);
  const handleFocusTimerEndRef = useRef(null);
  const exitFocusModeRef = useRef(null);
  const returnToFocusRef = useRef(null);
  // hyperGLANCE is on screen over a session left for the calendar: the
  // notification's buttons are its own, so they are not taken here.
  const focusActionsHeldRef = useRef(false);
  const focusModeAvailableRef = useRef(false);

  // Observe commands synchronously, including native notification and tray paths.
  // An effect cannot see pause + resume batched into the same render.
  const timerState = useRef({ phase: 'work', running: false });
  const transition = useRef(onTimerTransition);
  transition.current = onTimerTransition;
  const updateTimer = useCallback((field, value) => {
    const before = timerState.current;
    const next = typeof value === 'function' ? value(before[field]) : value;
    if (next === before[field]) return;
    const after = { ...before, [field]: next };
    if (transition.current?.({ before, after, at: Date.now() }) === false) return;
    timerState.current = after;
    if (field === 'phase') applyFocusPhase(next);
    else applyFocusTimerRunning(next);
  }, []);
  const setFocusPhase = useCallback(value => updateTimer('phase', value), [updateTimer]);
  const setFocusTimerRunning = useCallback(value => updateTimer('running', value), [updateTimer]);

  // A session away is paused. One resumed from elsewhere (the Android
  // notification, a Stream Deck) is one the user has come back to.
  useEffect(() => {
    if (focusAway && focusTimerRunning) returnToFocusRef.current?.();
  }, [focusAway, focusTimerRunning]);

  // Persist focusLog to localStorage
  useEffect(() => {
    writeItem('day-planner-focus-log', JSON.stringify(focusLog));
  }, [focusLog]);

  // Focus Mode countdown: to the moment the phase ends, so a window the system
  // slows (hidden, covered, a background tab) shows the right time (#2623).
  const focusTimerActive = showFocusMode && focusTimerRunning && focusTimerSeconds > 0;
  useEndTimeCountdown(focusTimerSeconds, setFocusTimerSeconds, focusTimerActive);

  // Focus Mode timer end detection (reads from ref to avoid stale closure)
  useEffect(() => {
    if (showFocusMode && focusTimerRunning && focusTimerSeconds === 0 && !focusShowSettings) {
      setFocusTimerRunning(false);
      handleFocusTimerEndRef.current?.();
    }
  }, [focusTimerSeconds, showFocusMode, focusTimerRunning, focusShowSettings, setFocusTimerRunning]);

  // Keep a ref to the current remaining seconds so the notification effect can read
  // it without depending on it — we only want to fire on meaningful transitions,
  // not every 1-second tick (which would reset the native chronometer and cause flicker).
  const focusTimerSecondsRef = useRef(focusTimerSeconds);
  useEffect(() => { focusTimerSecondsRef.current = focusTimerSeconds; }, [focusTimerSeconds]);

  // Sync the Android notification on state transitions only: start, pause, resume,
  // phase change, and session end. The native chronometer ticks independently between
  // these calls — calling notify() every second would reset it and cause flicker.
  useEffect(() => {
    if (!isNativeAndroid()) return;
    if (!showFocusMode || focusShowSettings || focusShowStats) {
      nativeDismissFocusTimerNotification();
      return;
    }
    nativeShowFocusTimerNotification(focusPhase, focusTimerSecondsRef.current, !focusTimerRunning, focusCycleCount);
  }, [showFocusMode, focusTimerRunning, focusPhase, focusShowSettings, focusShowStats]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll for notification button actions while a focus session is active.
  // visibilitychange doesn't fire when the app is already in the foreground, so polling
  // is needed to pick up Pause / Resume / Stop taps promptly.
  useEffect(() => {
    if (!isNativeAndroid() || !showFocusMode || focusShowSettings || focusShowStats) return;
    const interval = setInterval(() => {
      if (focusActionsHeldRef.current) return;
      const action = nativeGetFocusPendingAction();
      if (!action) return;
      if (action === 'focus-pause') setFocusTimerRunning(false);
      else if (action === 'focus-resume') setFocusTimerRunning(true);
      else if (action === 'focus-stop') exitFocusModeRef.current?.(false);
    }, 500);
    return () => clearInterval(interval);
  }, [showFocusMode, focusShowSettings, focusShowStats]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    showFocusMode, setShowFocusMode,
    focusPhase, setFocusPhase,
    focusTimerSeconds, setFocusTimerSeconds,
    focusCycleCount, setFocusCycleCount,
    focusSessionStart, setFocusSessionStart,
    focusWorkMinutes, setFocusWorkMinutes,
    focusBreakMinutes, setFocusBreakMinutes,
    focusLongBreakMinutes, setFocusLongBreakMinutes,
    focusCompletedTasks, setFocusCompletedTasks,
    focusShowStats, setFocusShowStats,
    focusShowSettings, setFocusShowSettings,
    focusTimerRunning, setFocusTimerRunning,
    focusAway, setFocusAway,
    focusAwayMs, setFocusAwayMs,
    focusTaskMinutes, setFocusTaskMinutes,
    focusBlockTasks, setFocusBlockTasks,
    focusLog, setFocusLog,
    focusLogModalDate, setFocusLogModalDate,
    wakeLockSentinel,
    focusTimerRef,
    handleFocusTimerEndRef,
    exitFocusModeRef,
    returnToFocusRef,
    focusActionsHeldRef,
    focusModeAvailableRef,
  };
};

export default useFocusMode;
