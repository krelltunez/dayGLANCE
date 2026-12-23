import { nativeEnterFocusMode, nativeExitFocusMode } from '../native.js';

// The screen as a focus session holds it, for Focus Mode and hyperGLANCE both:
// full screen, kept awake, and on Android the native immersive mode with Do
// Not Disturb and the app's notifications held. `sentinelRef` keeps the wake
// lock between the two calls.

export function holdFocusScreen(sentinelRef, { fullscreen = true } = {}) {
  // Web and desktop; Android uses the native immersive mode below.
  if (fullscreen) try { document.documentElement.requestFullscreen?.(); } catch { /* refused */ }
  (async () => {
    try {
      if (navigator.wakeLock) sentinelRef.current = await navigator.wakeLock.request('screen');
    } catch { /* refused */ }
  })();
  nativeEnterFocusMode();
}

export function releaseFocusScreen(sentinelRef) {
  try { if (document.fullscreenElement) document.exitFullscreen?.(); } catch { /* already out */ }
  try { sentinelRef.current?.release(); sentinelRef.current = null; } catch { /* already gone */ }
  // Android: system bars, Do Not Disturb and notifications as they were.
  nativeExitFocusMode();
}
