import { useEffect, useRef } from 'react';
import { holdTimersAwake } from '../utils/backgroundTimers.js';

// A countdown that reads the clock instead of counting its own ticks (#2623).
//
// The focus and HyperGlance timers used to take one second off for every
// setInterval tick. A browser slows the timers of a page that is hidden: a
// background tab, and in the desktop app a window that is minimised or covered
// by other apps (macOS reports it occluded). Down to one tick a minute after a
// few minutes, so the countdown lost time and the menu bar looked frozen.
// Here the countdown keeps the moment the phase ends, and every tick shows
// what is left of it: a slow tick shows the right time late, never a wrong one.
//
// `seconds` stays the source the app reads and sets. A value set by anyone
// else (a new phase, a skip) while the countdown runs moves the end to match;
// a pause keeps what was left at that moment.

export const TICK_MS = 250;

/** Whole seconds left until `endAt` (epoch ms) at `now`, rounded up, never below 0. */
export function secondsLeft(endAt, now) {
  return Math.max(0, Math.ceil((endAt - now) / 1000));
}

/**
 * @param {number} seconds     the remaining seconds, as state
 * @param {(n: number) => void} setSeconds
 * @param {boolean} active     whether the countdown runs (running, and above 0)
 * @param {{ now?: () => number }} [opts]
 */
export default function useEndTimeCountdown(seconds, setSeconds, active, { now = Date.now } = {}) {
  const endAtRef = useRef(null);
  // The last value this countdown showed, to tell its own updates from others'.
  const shownRef = useRef(seconds);

  useEffect(() => {
    // Stopping is the countdown effect's cleanup, which reads the end first.
    if (!active) return;
    if (endAtRef.current === null || seconds !== shownRef.current) endAtRef.current = now() + seconds * 1000;
    shownRef.current = seconds;
  }, [active, seconds]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active) return undefined;
    const show = () => {
      if (endAtRef.current === null) return;
      const left = secondsLeft(endAtRef.current, now());
      shownRef.current = left;
      setSeconds(left);
    };
    const id = setInterval(show, TICK_MS);
    // Back in view: correct the time at once rather than at the next tick.
    const onVisible = () => { if (document.visibilityState === 'visible') show(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    // The desktop app keeps this window's timers at full speed while a countdown
    // runs, so a phase ends on time behind other apps.
    const release = holdTimersAwake();
    return () => {
      clearInterval(id);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      release();
      // A pause (or anything that stops the countdown) keeps what is left now.
      show();
      endAtRef.current = null;
    };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
}
