import { useEffect, useRef, useState } from 'react';
import { stripWikilinks, completionTimestamp } from '../utils/taskUtils.js';
import { isStreamPosture } from '../utils/obsidianVaultPosture.js';
import { dailyNotesSyncable } from '../utils/dailyNotesStore.js';
import { skipOccurrence, restoreOccurrence, updateTemplate } from '../jobo/skipOccurrence.js';
import {
  missedTarget, missedTargetKey, canLogMissed as canLogMissedAt, liveTarget, missedLogWrite, missedLogRoute,
  binEntry, unbinEntry, missedRecord, appNoteText, vaultLineOf,
} from '../missedLog/core.js';
import { appendMissedLine, removeMissedLine, setVaultLineCancelled } from '../missedLog/routes.js';
import { pluginCancelsLines, LINE_CANCEL_MIN_PLUGIN } from '../missedLog/pluginSupport.js';
import { missedTaskKey } from '@glance-apps/dayglance-vault';
import { isLineRetired } from '../utils/obsidianBinRestore.js';

// Log as missed (docs/missed-tasks-log.md, #2261): one line in the planned
// day's note, then the task out of the way, as one undo step.
//
// THE ORDER IS THE RULE. The line is written first, and the task is changed
// only once the note holds it (or, through the Bridge, once it is queued for
// the plugin). A task is never removed while its line is unwritten: if the
// line cannot be written, the task stays where it was and the toast says so.
//
// THE HOLD. Until the daily notes have loaded, the app's copy of a note is not
// the real one, and a line added to it would be written over the user's note
// on every device (the "not loaded is not empty" rule, dailyNotesStore.js).
// So an action taken then is held, in memory only, and applied once its
// route is ready; if the notes cannot be loaded this session, it is refused
// and nothing changes. Through the Bridge nothing is held: the line travels
// alone and needs no note here. Without Obsidian the hold also covers this
// session's first sync pull (`syncSettled`): the app's copy of a note syncs
// whole, newest wins, and a line added to a copy the pull was about to
// replace would replace the other device's text instead.
//
// A vault that stays unreachable (a folder whose permission has to be given
// again, a phone whose vault is not mounted) must not hold an action for
// good: after VAULT_WAIT_MAX_MS it is let go, nothing changed, and the toast
// says the vault could not be reached.
//
// ONE ACTION PER TASK AT A TIME. A second press while the first is still
// being written (Enter twice in the prompt) is the same action, not a new
// one. Run after the first, it found the task still listed (the lists had
// not re-rendered), wrote nothing because the line was there, then saw the
// task gone and took back the line the FIRST action had written: a binned
// task with no record. So the key being written is remembered, and a line
// the note already held is never this action's to remove.
//
// A TASK WITH A LINE IN THE VAULT (vaultLineOf). The vault decides whether
// such a task exists: binned while its line is open, it is put back. So its
// line is marked cancelled (`- [-]`) before the task is binned, and the bin
// entry is marked so that an open line read from an older copy of the note
// does not undo that (utils/obsidianBinRestore.js). Where the line cannot be
// reached (no vault on this device, or a Bridge plugin from before it could
// cancel a line) the action is refused and says why, rather than binning a
// task the vault would return.

//
// LOG AND RESCHEDULE (#2667) is this action, then the new-task form on the same
// work (missedActions.js rescheduleDraft). Only after the miss is logged: one
// that failed left the task where it was, to be moved. The form opens by itself
// only straight after the press and over no form already up; an action that had
// been held offers it in the toast instead.

export const MISSED_LOG_HEADING_KEY = 'dayglance-missed-log-heading';
/** How long an action waits for a vault that is not reachable before it is let go. */
export const VAULT_WAIT_MAX_MS = 60 * 1000;

/** The heading the user's notes already use, or null before the first miss. */
export function readMissedLogHeading(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(MISSED_LOG_HEADING_KEY);
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch { return null; }
}

/** The heading a first miss writes: a level-two heading in the app's language. */
export const defaultMissedLogHeading = (t) => `## ${t('missedLog.heading')}`;

/**
 * The heading to write under. Kept once written (decision 3), so a later
 * change of the app's language does not start a second section.
 */
export function missedLogHeadingForWrite(t, storage = globalThis.localStorage) {
  const stored = readMissedLogHeading(storage);
  if (stored) return stored;
  const heading = defaultMissedLogHeading(t);
  try { storage?.setItem(MISSED_LOG_HEADING_KEY, heading); } catch { /* written again next time */ }
  return heading;
}

/** Settings: a blank value goes back to the default, written at the next miss. */
export function saveMissedLogHeading(value, storage = globalThis.localStorage) {
  const text = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  try {
    if (text) storage?.setItem(MISSED_LOG_HEADING_KEY, text);
    else storage?.removeItem(MISSED_LOG_HEADING_KEY);
  } catch { /* the field shows what is stored */ }
}

/** Where the notes stand: 'loading' until loaded, then 'ready' or 'failed'. */
export const notesStateOf = (dataLoaded, syncable = dailyNotesSyncable) => (!dataLoaded ? 'loading' : syncable() ? 'ready' : 'failed');

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

export default function useMissedLog({
  tasks, unscheduledTasks, recurringTasks, recycleBin,
  setTasks, setUnscheduledTasks, setRecurringTasks, setRecycleBin,
  dailyNotes, setDailyNotes, dataLoaded,
  obsidianConfig, dailyNoteTemplate, obsidianVaultHandleRef, bridgeHeartbeatRef,
  projects, pushUndoAction, setUndoToast, playUISound, t,
  // Every sync tier that is on has pulled once this session (App.jsx;
  // missedLog/core.js syncSettledFor). Absent: nothing to wait for.
  syncSettled = () => true,
  // The day's record of a one-off miss (useMissedTasks.js).
  recordMiss = () => {}, removeMiss = () => {},
  // Open the new-task form on a task just logged: false when a form is already
  // up, and then the toast offers it.
  onReschedule = () => false,
  // The vault's plugin can mark a line cancelled (missedLog/pluginSupport.js).
  pluginCanCancel = pluginCancelsLines,
  notesSyncable = dailyNotesSyncable,
  now = () => new Date(),
  io,
}) {
  // The latest state, for a write that finishes after a render or two.
  const live = useRef({});
  live.current = { tasks, unscheduledTasks, recurringTasks, recycleBin, dailyNotes, projects, obsidianConfig, dailyNoteTemplate };

  // The reason prompt: { task, kind, onLogged, onLeave } or null.
  const [prompt, setPrompt] = useState(null);
  // Held actions, in the order taken: { key, target, reason, title, onLogged, reschedule }.
  const [held, setHeld] = useState([]);
  const heldRef = useRef(held);
  heldRef.current = held;
  const runningRef = useRef(false);
  // The key of the action being written now, or null.
  const runningKeyRef = useRef(null);

  const say = (key, options) => t(key, options);
  const titleOf = (task) => stripWikilinks(task?.title || '');

  const route = () => missedLogRoute({
    obsidianEnabled: !!obsidianConfig?.enabled,
    streamPosture: isStreamPosture(bridgeHeartbeatRef?.current),
    vaultHandle: obsidianVaultHandleRef?.current ?? null,
    notesState: notesStateOf(dataLoaded, notesSyncable),
    syncSettled: syncSettled() !== false,
  });

  const routeDeps = () => ({
    vaultHandle: obsidianVaultHandleRef?.current ?? null,
    obsidianConfig: live.current.obsidianConfig,
    dailyNotes: live.current.dailyNotes,
    setDailyNotes,
    ...(io ? { io } : {}),
  });

  // The task half, and its inverse. One-off: to the Recycle Bin as Delete
  // stamps it, and back, with the record its day keeps. Occurrence: Skip's own
  // record and inverse.
  function resolveTask(target, found, { reason, lineRetired = false } = {}) {
    if (target.kind === 'occurrence') {
      const at = completionTimestamp(now());
      const lastModified = now().toISOString();
      setRecurringTasks((prev) => updateTemplate(prev, target.templateId,
        (template) => skipOccurrence(template, target.date, { at, reason, lastModified })) || prev);
      return { at };
    }
    const entry = binEntry(found.task, { fromInbox: target.fromInbox, nowMs: now().getTime(), lineRetired });
    setRecycleBin((prev) => [...prev.filter((row) => !sameId(row.id, entry.id)), entry]);
    if (target.fromInbox) setUnscheduledTasks((prev) => prev.filter((row) => !sameId(row.id, entry.id)));
    else setTasks((prev) => prev.filter((row) => !sameId(row.id, entry.id)));
    recordMiss(missedRecord(target, found.task, { reason, binnedAt: entry.deletedAt }));
    return { binnedAt: entry.deletedAt };
  }

  // Whether the bin entry this action made is still there to restore.
  const canUnresolve = (target, resolved) => target.kind === 'occurrence'
    || (live.current.recycleBin || []).some((row) => sameId(row.id, target.id) && row.deletedAt === resolved.binnedAt);

  function unresolveTask(target, resolved) {
    if (target.kind === 'occurrence') {
      const lastModified = now().toISOString();
      const change = (template) => restoreOccurrence(template, target.date, resolved.at, { lastModified });
      if (!updateTemplate(live.current.recurringTasks, target.templateId, change)) return false;
      setRecurringTasks((prev) => updateTemplate(prev, target.templateId, change) || prev);
      return true;
    }
    // Only the bin entry this action made: a task restored and deleted again
    // since is another step's.
    const entry = (live.current.recycleBin || []).find((row) => sameId(row.id, target.id) && row.deletedAt === resolved.binnedAt);
    if (!entry) return false;
    const task = unbinEntry(entry, { nowMs: now().getTime() });
    setRecycleBin((prev) => prev.filter((row) => !sameId(row.id, entry.id)));
    if (target.fromInbox) setUnscheduledTasks((prev) => [...prev.filter((row) => !sameId(row.id, task.id)), task]);
    else setTasks((prev) => [...prev.filter((row) => !sameId(row.id, task.id)), task]);
    removeMiss(missedTaskKey(target.id, target.date));
    return true;
  }

  const changedMessage = () => say('missedLog.changed');
  const FAILED = { queue: 'missedLog.failedQueue', empty: 'missedLog.failedEmpty', missing: 'missedLog.failedMissing', vault: 'missedLog.needsVault' };
  const failedMessage = (reason) => say(FAILED[reason] || 'missedLog.failed');

  // The task's own line in the vault, for a one-off task that has one.
  const lineOf = (target, found) => (target.kind === 'task' ? vaultLineOf(found.task, live.current.obsidianConfig) : null);
  // Why the line cannot be cancelled by `via`, or null when it can be tried.
  const lineBlocked = (line, via) => {
    if (!line) return null;
    if (via === 'app') return say('missedLog.needsVault');
    // A line in a project's note is the plugin's to write: the direct
    // writers reach daily notes only (setVaultLineCancelled).
    if (via === 'direct' && (line.isNoteTask || !line.date)) return say('missedLog.needsVault');
    if (via === 'bridge' && !pluginCanCancel()) return say('missedLog.needsPlugin', { version: LINE_CANCEL_MIN_PLUGIN });
    return null;
  };

  /**
   * Write the line by `via`, then change the task: { ok, write, resolved, task }
   * (`task`: the one-off task as it was logged)
   * or { ok: false, message }. Shared by the first press, a held action
   * and Redo.
   */
  async function apply(target, reason, via) {
    const before = liveTarget(target, live.current);
    if (!before) return { ok: false, message: changedMessage() };
    // A vault task whose line cannot be reached from here: nothing is
    // written, since the vault would put the task back.
    const line = lineOf(target, before);
    const blocked = lineBlocked(line, via);
    if (blocked) return { ok: false, message: blocked };
    const heading = missedLogHeadingForWrite(t);
    const write = missedLogWrite(target, before, {
      reason, heading,
      projects: live.current.projects,
      obsidianConfig: live.current.obsidianConfig,
      dailyNoteTemplate: live.current.dailyNoteTemplate,
      noteText: appNoteText(live.current.dailyNotes?.[target.date]),
    });
    const added = await appendMissedLine(via, write, routeDeps());
    if (!added.ok) return { ok: false, message: failedMessage(added.reason) };
    // Taken back only if this action wrote it (routes.js, `existed`).
    const takeBack = () => (added.existed ? null : removeMissedLine(via, write, routeDeps()));
    // The task as it stands after the write: changed meanwhile (completed
    // on another device, say), the line is taken back where it can be and
    // the task left alone.
    const after = liveTarget(target, live.current);
    if (!after) {
      await takeBack();
      return { ok: false, message: changedMessage() };
    }
    // The task's own line, marked cancelled before the task goes: a line
    // left open would bring the task back. If it cannot be, the missed line
    // is taken back where it can be and the task is left alone.
    if (line) {
      const cancelled = await setVaultLineCancelled(via, line, true, routeDeps());
      if (!cancelled.ok) {
        await takeBack();
        return { ok: false, message: failedMessage(cancelled.reason) };
      }
      const still = liveTarget(target, live.current);
      if (!still) {
        await setVaultLineCancelled(via, line, false, routeDeps());
        await takeBack();
        return { ok: false, message: changedMessage() };
      }
      return { ok: true, write, resolved: { ...resolveTask(target, still, { reason, lineRetired: true }), line }, task: still.task };
    }
    return { ok: true, write, resolved: resolveTask(target, after, { reason }), task: after.task };
  }

  // One undo step for both halves. Undo takes the task back first, only as
  // far as it is still this action's, then the line, only while the note
  // still holds it exactly; through the Bridge the user removes it by hand
  // (decision 6). Redo writes the line and changes the task again.
  function pushStep(target, reason, title, state) {
    pushUndoAction?.({
      undo: async () => {
        // A vault task's line is opened again before the task comes back,
        // so the task is never live beside a cancelled line (the vault
        // would remove it again). Asked only while the task is still this
        // action's to restore.
        const line = state.resolved?.line;
        if (line) {
          if (!canUnresolve(target, state.resolved)) return { ok: false, message: changedMessage() };
          const reopened = await setVaultLineCancelled(state.via, line, false, routeDeps());
          if (!reopened.ok) return { ok: false, message: failedMessage(reopened.reason) };
        }
        if (!unresolveTask(target, state.resolved)) return { ok: false, message: changedMessage() };
        const removed = await removeMissedLine(state.via, state.write, routeDeps());
        const message = removed.removed ? say('missedLog.undone', { title })
          : removed.reason === 'manual' ? say('missedLog.undoneManual', { title })
            : say('missedLog.undoneLineKept', { title });
        return { ok: true, message };
      },
      redo: async () => {
        const via = route();
        if (via === 'wait' || via === 'refuse') return { ok: false, message: say('missedLog.notReady') };
        const result = await apply(target, reason, via);
        if (!result.ok) return result;
        Object.assign(state, { via, write: result.write, resolved: result.resolved });
        return { ok: true, message: say('missedLog.logged', { title }) };
      },
    });
  }

  async function run({ target, reason, title, onLogged, reschedule, heldAt }, via) {
    const result = await apply(target, reason, via);
    if (!result.ok) {
      setUndoToast?.({ message: result.message, kind: 'warning' });
      return false;
    }
    pushStep(target, reason, title, { via, write: result.write, resolved: result.resolved });
    playUISound?.('swoosh');
    // `reschedule` closes what the prompt was opened from, if anything.
    const offer = reschedule && result.task ? { task: result.task, onLeave: reschedule.onLeave } : null;
    const opened = !!offer && heldAt == null && onReschedule(offer) !== false;
    setUndoToast?.({ message: say('missedLog.logged', { title }), actionable: true, ...(offer && !opened ? { reschedule: offer } : {}) });
    onLogged?.(target);
    return true;
  }

  /**
   * Log `task` as missed with `reason`. Applied now when the route is ready,
   * held when it is not, refused when the notes could not be loaded.
   * `reschedule` ({ onLeave } or null) then opens the form on the same work.
   */
  function logMissed(task, reason = '', { onLogged, reschedule = null } = {}) {
    const target = missedTarget(task);
    if (!target) return 'unavailable';
    const action = { key: missedTargetKey(target), target, reason, title: titleOf(task), onLogged, reschedule };
    if (heldRef.current.some((item) => item.key === action.key)) return 'held';
    if (runningKeyRef.current === action.key) return 'logging';
    const via = route();
    if (via === 'refuse') {
      setUndoToast?.({ message: say('missedLog.notesFailed'), kind: 'warning' });
      return 'refused';
    }
    if (via === 'wait' || runningRef.current) {
      const next = [...heldRef.current, { ...action, heldAt: Date.now() }];
      heldRef.current = next;
      setHeld(next);
      // Say what it is held for: the notes, the vault, or the first sync.
      const WAITING = { vault: 'missedLog.waitingVault', sync: 'missedLog.waitingSync' };
      setUndoToast?.({ message: say((via === 'wait' && WAITING[waitingFor()]) || 'missedLog.waiting', { title: action.title }) });
      return 'held';
    }
    start(action, via);
    return 'logging';
  }

  // What a 'wait' is waiting for: the notes to load, the vault to be
  // reachable, or this session's first sync.
  function waitingFor() {
    if (notesStateOf(dataLoaded, notesSyncable) !== 'ready') return 'notes';
    return obsidianConfig?.enabled ? 'vault' : 'sync';
  }

  // Run one action now; what is held follows when it has finished.
  function start(action, via) {
    runningRef.current = true;
    runningKeyRef.current = action.key;
    run(action, via).finally(() => { runningRef.current = false; runningKeyRef.current = null; drain(); });
  }

  // Apply what is held, one at a time, once the route is ready. Refused
  // when the notes failed: nothing has changed, so the task is where it was.
  function drain() {
    if (runningRef.current || heldRef.current.length === 0) return;
    const via = route();
    if (via === 'wait') {
      // A vault that has not come back in time: let those actions go.
      if (waitingFor() !== 'vault') return;
      const kept = heldRef.current.filter((item) => Date.now() - item.heldAt < VAULT_WAIT_MAX_MS);
      if (kept.length === heldRef.current.length) return;
      heldRef.current = kept;
      setHeld(kept);
      setUndoToast?.({ message: say('missedLog.vaultUnreachable'), kind: 'warning' });
      return;
    }
    if (via === 'refuse') {
      heldRef.current = [];
      setHeld([]);
      setUndoToast?.({ message: say('missedLog.notesFailed'), kind: 'warning' });
      return;
    }
    const [action, ...rest] = heldRef.current;
    heldRef.current = rest;
    setHeld(rest);
    start(action, via);
  }

  // The notes loading re-renders; the vault reconnecting and a first sync
  // finishing do not (refs), so a hold also looks again every two seconds
  // while it waits.
  useEffect(() => { drain(); });
  useEffect(() => {
    if (held.length === 0) return undefined;
    const timer = setInterval(drain, 2000);
    return () => clearInterval(timer);
  }, [held.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const clock = () => {
    const d = now();
    const pad = (n) => String(n).padStart(2, '0');
    return { todayStr: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, nowMinutes: d.getHours() * 60 + d.getMinutes() };
  };

  const heldKey = (task) => {
    const target = missedTarget(task);
    return target ? missedTargetKey(target) : null;
  };

  /**
   * A task restored from the Recycle Bin whose vault line this action
   * cancelled: the line is opened again, or the vault, which holds no open
   * line for it, would remove the task once more. Best effort and silent:
   * the restore is the user's, and a line that has changed since is theirs.
   */
  function reopenVaultLine(entry) {
    if (!isLineRetired(entry)) return;
    const line = vaultLineOf(entry, live.current.obsidianConfig);
    const via = route();
    if (!line || (via !== 'bridge' && via !== 'direct')) return;
    setVaultLineCancelled(via, line, false, routeDeps()).catch((error) => {
      console.error('[missed log] could not reopen the vault line of a restored task:', error);
    });
  }

  return {
    /** Whether the action is offered on `task` now. */
    canLogMissed: (task) => canLogMissedAt(task, clock()),
    /** The Recycle Bin's Restore, for a task whose vault line Log as missed cancelled. */
    reopenVaultLine,
    /** Whether `task` has a line in the vault that the action will mark cancelled (the prompt's hint). */
    hasVaultLine: (task) => !!vaultLineOf(task, live.current.obsidianConfig),
    /**
     * Open the reason prompt. `kind: 'skip'` is JOBO's Skip, which is this
     * action (decision 4). `onLeave` runs as the reschedule form opens, for a
     * surface that would cover it (JOBO's Check).
     */
    openLogMissed: (task, { kind = 'missed', onLogged, onLeave } = {}) => { if (missedTarget(task)) setPrompt({ task, kind, onLogged, onLeave }); },
    closeLogMissed: () => setPrompt(null),
    prompt,
    /** The prompt's Log button: Enter, with or without a reason. */
    confirmLogMissed: (reason, { reschedule = false } = {}) => {
      if (!prompt) return;
      setPrompt(null);
      logMissed(prompt.task, reason, { onLogged: prompt.onLogged, reschedule: reschedule ? { onLeave: prompt.onLeave } : null });
    },
    logMissed,
    /** "Logging…" on a row while its action is held. */
    isMissedHeld: (task) => {
      const key = heldKey(task);
      return key != null && held.some((item) => item.key === key);
    },
    /** Take back a held action: nothing has changed yet. */
    cancelHeldMissed: (task) => {
      const key = heldKey(task);
      const next = heldRef.current.filter((item) => item.key !== key);
      heldRef.current = next;
      setHeld(next);
    },
  };
}
