import { useEffect, useSyncExternalStore } from 'react';
import { nanoStatus, refreshNanoStatus, subscribeNanoStatus } from '../geminiNano.js';

/**
 * What the device says about Gemini Nano, as React state:
 * `{ state, tokenLimit, model, sdk, reason, download, downloadError }`
 * (src/geminiNano.js).
 *
 * `watch` is whether to ask the device at all. Asking wakes the system's AI
 * service, so a device is asked only where the answer is used: while the AI
 * settings are open, or while a feature runs on this provider. Then the first
 * render asks, and so does every return to the app (the model downloads and
 * updates on the system's schedule), and while a download runs it is asked
 * every few seconds, since a download started in an earlier session reports
 * to nobody.
 */
export default function useGeminiNanoStatus({ watch = true } = {}) {
  const status = useSyncExternalStore(subscribeNanoStatus, nanoStatus, nanoStatus);
  useEffect(() => {
    if (!watch) return undefined;
    refreshNanoStatus();
    const again = () => { if (document.visibilityState !== 'hidden') refreshNanoStatus(); };
    document.addEventListener('visibilitychange', again);
    return () => { document.removeEventListener('visibilitychange', again); };
  }, [watch]);
  const downloading = watch && status.state === 'downloading';
  useEffect(() => {
    if (!downloading) return undefined;
    const timer = setInterval(refreshNanoStatus, 5000);
    return () => clearInterval(timer);
  }, [downloading]);
  return status;
}
