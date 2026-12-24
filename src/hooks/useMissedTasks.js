import { useCallback, useEffect, useRef, useState } from 'react';
import { schedulePush as scheduleVaultPush } from '../sync/dirtyTracker.js';
import { useNotifyTrayOnChange } from '../utils/trayNotify.js';
import {
  MISSED_TASKS_STORAGE_KEY,
  normalizeMissedTasks,
  pruneMissedTasks,
  mergeMissedTasks,
  recordMissedTask,
  removeMissedTask,
  overtakenMissedTasks,
} from '@glance-apps/dayglance-vault';

// The records of one-off tasks logged as missed (docs/missed-tasks-log.md,
// "Staying on the timeline"). This hook is the ONLY writer of the slice; Log
// as missed (useMissedLog.js) records and takes back through it.
//
// SYNCED: the map rides the sync payload as `missedTasks`, merged per row on
// the file tier (mergeSync.js) and as a vault singleton bundle (adapter.js),
// through the shared primitives in packages/dayglance-vault/src/missedTasks.js.
//
// A miss goes when its task comes back (overtakenMissedTasks), whichever way
// it came back, so no path out of the Recycle Bin has to know of the record.
// `tidy` is false where this instance must not write on its own: the tray
// popup, and until the task lists have loaded. The headless root passes no
// lists: it reads and merges only.

const readStored = () => {
  try {
    return pruneMissedTasks(normalizeMissedTasks(JSON.parse(localStorage.getItem(MISSED_TASKS_STORAGE_KEY) || 'null')));
  } catch {
    return {};
  }
};

const NONE = [];

export default function useMissedTasks({ tasks = NONE, unscheduledTasks = NONE, recycleBin = NONE, tidy = false } = {}) {
  const [missedTasks, setMissedTasks] = useState(readStored);

  // buildSyncPayload runs from closures that can be a render stale.
  const missedTasksRef = useRef(missedTasks);
  missedTasksRef.current = missedTasks;
  // The tray's GLANCE draws today's misses from storage: tell it of a change.
  useNotifyTrayOnChange(missedTasks);

  // Persist inside the mutators, not an effect: the tray popup and the
  // headless root run this hook too and must not write on mount.
  const persist = (next) => {
    try { localStorage.setItem(MISSED_TASKS_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  };

  // One change made here: write, then push-on-write to the vault (debounced; a
  // no-op when it is off). The file tier picks it up through App's change keys.
  const write = useCallback((change) => {
    setMissedTasks((prev) => {
      const next = change(prev);
      return next === prev ? prev : persist(next);
    });
    scheduleVaultPush();
  }, []);

  const recordMiss = useCallback((row) => { write((prev) => recordMissedTask(prev, row)); }, [write]);
  const removeMiss = useCallback((key) => { write((prev) => removeMissedTask(prev, key)); }, [write]);

  /**
   * Merge a pulled map into local state. Called by the sync apply: not a user
   * edit, so it schedules no push.
   */
  const applyRemoteMissedTasks = useCallback((remoteMap) => {
    setMissedTasks((prev) => {
      const merged = mergeMissedTasks(prev, remoteMap);
      return merged === prev ? prev : persist(merged);
    });
  }, []);

  // Rows removed because their task came back, this session. Undo of that
  // Restore puts the task in the bin again as it was, under the same stamp,
  // and the miss belongs to it: the row returns with it.
  const overtakenRef = useRef(new Map());
  useEffect(() => {
    if (!tidy) return;
    for (const key of overtakenMissedTasks(missedTasks, [...tasks, ...unscheduledTasks])) {
      overtakenRef.current.set(key, missedTasks[key]);
      removeMiss(key);
    }
    for (const [key, row] of overtakenRef.current) {
      if (!missedTasks[key]?.deleted) continue;
      if (!recycleBin.some((entry) => String(entry?.id) === row.taskId && entry.deletedAt === row.at)) continue;
      overtakenRef.current.delete(key);
      recordMiss({ ...row, updatedAt: new Date().toISOString() });
    }
  }, [tidy, missedTasks, tasks, unscheduledTasks, recycleBin, removeMiss, recordMiss]);

  return { missedTasks, missedTasksRef, recordMiss, removeMiss, applyRemoteMissedTasks };
}
