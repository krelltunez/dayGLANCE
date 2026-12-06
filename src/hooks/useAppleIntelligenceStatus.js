import { useEffect, useSyncExternalStore } from 'react';
import { appleStatus, refreshAppleStatus, subscribeAppleStatus } from '../appleIntelligence.js';

/**
 * What the device says about Apple's on-device model, as React state:
 * `{ state, contextSize }` (src/appleIntelligence.js).
 *
 * The first render asks, and so does every return to the app: Apple
 * Intelligence is switched on in the system's settings and its model
 * downloads on its own schedule, so the answer changes while the app is in
 * the background and nothing else would notice.
 */
export default function useAppleIntelligenceStatus() {
  const status = useSyncExternalStore(subscribeAppleStatus, appleStatus, appleStatus);
  useEffect(() => {
    refreshAppleStatus();
    const again = () => { if (document.visibilityState !== 'hidden') refreshAppleStatus(); };
    // The iPhone shell announces the foreground itself; the desktop and a
    // browser tab report it as visibility.
    document.addEventListener('dayglanceForeground', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      document.removeEventListener('dayglanceForeground', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, []);
  return status;
}
