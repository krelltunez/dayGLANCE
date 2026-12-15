import { useCallback, useRef, useState } from 'react';
import { schedulePush as scheduleVaultPush } from '../sync/dirtyTracker.js';
import {
  SKIPPED_EVENTS_STORAGE_KEY,
  normalizeSkippedEvents,
  pruneSkippedEvents,
  mergeSkippedEvents,
  markSkippedEvent,
  isSkippedKey,
  skippedEventKey,
} from '@glance-apps/dayglance-vault';

// Calendar events the user marked as skipped (#2554): "I will miss this" (or
// "I missed it"). A skipped event stays on the timeline, drawn as skipped, and
// a task placed over it is not moved past it.
//
// Only a calendar event can be skipped: not a task, not a task-calendar
// reminder, not an all-day event (which holds no time on the timeline).
//
// SYNCED: the map rides the sync payload as `skippedEvents`, merged per key on
// the file tier (mergeSync.js) and as a vault singleton bundle (dbAdapter.js),
// through the shared primitives in packages/dayglance-vault/src/skippedEvents.js,
// which also hold the key (date, start, title) and why it is not an event id.
//
// `scopeId` is the member's sync id under multi-user, null otherwise: one
// member's skip does not skip a shared event for the rest of the household.

export const isSkippableEvent = (task) => !!task && !!task.imported && !task.isTaskCalendar && !task.isAllDay;

const readStored = () => {
  try {
    return pruneSkippedEvents(normalizeSkippedEvents(JSON.parse(localStorage.getItem(SKIPPED_EVENTS_STORAGE_KEY) || 'null')));
  } catch {
    return {};
  }
};

export default function useSkippedEvents({ scopeId = null } = {}) {
  const [skipped, setSkipped] = useState(readStored);

  // buildSyncPayload runs from closures that can be a render stale.
  const skippedRef = useRef(skipped);
  skippedRef.current = skipped;

  // Persist inside the mutators, not an effect: the tray popup runs this hook
  // too and must not write on mount (the same rule as useDayWindows).
  const persist = (next) => {
    try { localStorage.setItem(SKIPPED_EVENTS_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  };

  /** True when this calendar event is marked skipped for this user. */
  const isEventSkipped = useCallback(
    (task) => isSkippableEvent(task) && isSkippedKey(skipped, skippedEventKey(task, scopeId)),
    [skipped, scopeId],
  );

  /** Mark (or unmark) one occurrence. Stamped, so the change wins on every device. */
  const setEventSkipped = useCallback((task, value) => {
    if (!isSkippableEvent(task)) return;
    const key = skippedEventKey(task, scopeId);
    if (!key) return;
    setSkipped((prev) => persist(markSkippedEvent(prev, key, value)));
    // Push-on-write to the vault (debounced; a no-op when it is off). The file
    // tier picks the change up through its change keys in App.jsx.
    scheduleVaultPush();
  }, [scopeId]);

  /**
   * Merge a pulled map into local state. Called by the sync apply: not a user
   * edit, so it schedules no push.
   */
  const applyRemoteSkippedEvents = useCallback((remoteMap) => {
    setSkipped((prev) => {
      const merged = mergeSkippedEvents(prev, remoteMap);
      return merged === prev ? prev : persist(merged);
    });
  }, []);

  return {
    skippedEvents: skipped,
    skippedEventsRef: skippedRef,
    isEventSkipped,
    setEventSkipped,
    applyRemoteSkippedEvents,
  };
}
