import { useEffect, useRef } from 'react';
import { directAccessTransport } from '../sync/directAccessTransport.js';
import { getDirectAccessIntentsEnabledFlag } from './directAccessIntentsConfig.js';
import { runEventSetCycle, receiveEnvelope, withEventsLock, retentionMsFrom } from './folderIntents.js';
import { INTENT_CONFIG_KEY } from './useIntentPoller.js';
import { isTrayMode } from '../utils/trayMode.js';
import { intentDrainAllowed } from './intentDrainGate.js';
import { getDeviceId } from '../sync/deviceId.js';
import { directAccessEncryptsWrites } from '../sync/directAccessTransport.js';
import { resolveDirectAccessIntentsKey } from './directAccessIntentsKey.js';
import { getSyncPassphrase } from '../utils/crypto.js';
import { timeAsync } from '../utils/perfTrace.js';
import { announceDirectAccess } from './capabilities.js';

/**
 * Polls the Direct Access event set (intents/folderIntents.js) on the
 * snapshot cycle's cadence, handling new envelopes through handleIntent, and
 * carries this device's own events back into a copy of the file that lost
 * them. Mounted beside the WebDAV, iCloud and vault pollers with the same
 * context shape; inert unless the Direct Access intents opt-in is on and the
 * platform has the bridge. The opt-in is read at mount, and saving it
 * reloads the app, as the other intents switches do.
 *
 * Kicks: the poll, the window coming to the foreground, and the transport's
 * change signal (the file changed under us). A cycle already running makes a
 * kick a no-op; the next tick is the next attempt. The first cycle of a
 * session waits for the sync drain gate like the other pollers.
 */
export function useDirectAccessIntents(context, { transport = directAccessTransport, onKeyNeeded } = {}) {
  const contextRef = useRef(context);
  contextRef.current = context;
  const onKeyNeededRef = useRef(onKeyNeeded);
  onKeyNeededRef.current = onKeyNeeded;

  useEffect(() => {
    if (isTrayMode) return;
    if (!getDirectAccessIntentsEnabledFlag() || !transport.isSupported()) return;

    const config = (() => {
      try { const raw = localStorage.getItem(INTENT_CONFIG_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
    })();
    let destroyed = false;
    let running = false;
    let keyChecked = false;
    let state = { lastWriteAt: 0, pendingWrite: null };

    const run = () => timeAsync('folder intents cycle', runInner);
    const runInner = async () => {
      if (destroyed || running) return;
      if (!intentDrainAllowed()) return;
      if (!transport.isAvailable()) return;
      running = true;
      try {
        // Announce before reading (capabilities.js). Direct Access has no
        // capability store (one bookmarked file), so this announces nothing.
        await announceDirectAccess();
        const r = await withEventsLock(() => runEventSetCycle({
          transport,
          io: {
            storage: localStorage,
            retentionMs: retentionMsFrom(localStorage),
            eventsPath: config?.eventsPath,
            deviceId: getDeviceId,
            receive: (raw, meta) => receiveEnvelope(raw, contextRef.current, { salt: meta?.salt ?? null }),
          },
          state,
        }));
        state = r.state;
        if (r.outcome.kind === 'error') console.warn('[intent/direct-access] unavailable:', r.outcome.error);
        // A sealed envelope this device cannot open, or (once per session) a
        // sender whose encrypt switch is on with no key and no passphrase in
        // memory: ask for the passphrase, the same prompt the sync file uses.
        let wantKey = r.outcome.kind === 'merged' && r.outcome.keyNeeded;
        if (!keyChecked && directAccessEncryptsWrites()) {
          keyChecked = true;
          try {
            const k = await resolveDirectAccessIntentsKey({ transport, eventsPath: config?.eventsPath });
            if (!k.key && !getSyncPassphrase()) wantKey = true;
          } catch { /* the deliverer reports its own hold */ }
        }
        if (wantKey) onKeyNeededRef.current?.();
      } catch (err) {
        console.warn('[intent/direct-access] cycle failed:', err?.message ?? err);
      } finally {
        running = false;
      }
    };

    const timer = setInterval(run, transport.pollMs);
    const onVisible = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', onVisible);
    const unsubscribe = transport.onChanged?.(run) ?? null;
    run();

    return () => {
      destroyed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe?.();
    };
  }, [transport]);
}
