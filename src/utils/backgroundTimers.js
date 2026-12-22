// Full-speed timers while a countdown runs, in the desktop app (#2623).
//
// Electron slows a window's timers while it is hidden, minimised or covered.
// The focus and HyperGlance countdowns read the clock, so they never show a
// wrong time, but a slowed timer would still end a phase (its chime, the next
// phase) up to a minute late. Each running countdown holds this; the window's
// throttling is off while any hold is open, and back on when the last closes.
// Elsewhere (web, phones) there is no bridge and a hold does nothing.

let holds = 0;

const setThrottling = (allowed) => {
  try { globalThis.window?.electronAPI?.setBackgroundThrottling?.(allowed); } catch { /* no bridge */ }
};

/** Opens a hold; returns its release, which is safe to call more than once. */
export function holdTimersAwake() {
  holds += 1;
  if (holds === 1) setThrottling(false);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (holds === 0) setThrottling(true);
  };
}

/** Open holds, for tests. */
export const openHolds = () => holds;
