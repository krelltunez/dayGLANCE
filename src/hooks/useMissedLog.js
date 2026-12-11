import { useEffect, useRef, useState } from 'react';
import { stripWikilinks, completionTimestamp } from '../utils/taskUtils.js';
import { isStreamPosture } from '../utils/obsidianVaultPosture.js';
import { dailyNotesSyncable } from '../utils/dailyNotesStore.js';
import { skipOccurrence, restoreOccurrence, updateTemplate } from '../jobo/skipOccurrence.js';
import {
  missedTarget, missedTargetKey, canLogMissed as canLogMissedAt, liveTarget, missedLogWrite, missedLogRoute,
  binEntry, unbinEntry, appNoteText,
} from '../missedLog/core.js';
import { appendMissedLine, removeMissedLine } from '../missedLog/routes.js';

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
// alone and needs no note here.

export const MISSED_LOG_HEADING_KEY = 'dayglance-missed-log-heading';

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
  notesSyncable = dailyNotesSyncable,
  now = () => new Date(),
  io,
}) {
  // The latest state, for a write that finishes after a render or two.
  const live = useRef({});
  live.current = { tasks, unscheduledTasks, recurringTasks, recycleBin, dailyNotes, projects, obsidianConfig, dailyNoteTemplate };

  // The reason prompt: { task, kind, onLogged } or null.
  const [prompt, setPrompt] = useState(null);
  // Held actions, in the order taken: { key, target, reason, title, onLogged }.
  const [held, setHeld] = useState([]);
  const heldRef = useRef(held);
  heldRef.current = held;
  const runningRef = useRef(false);

  const say = (key, options) => t(key, options);
  const titleOf = (task) => stripWikilinks(task?.title || '');

  const route = () => missedLogRoute({
    obsidianEnabled: !!obsidianConfig?.enabled,
    streamPosture: isStreamPosture(bridgeHeartbeatRef?.current),
    vaultHandle: obsidianVaultHandleRef?.current ?? null,
    notesState: notesStateOf(dataLoaded, notesSyncable),
  });

  const routeDeps = () => ({
    vaultHandle: obsidianVaultHandleRef?.current ?? null,
    obsidianConfig: live.current.obsidianConfig,
    dailyNotes: live.current.dailyNotes,
    setDailyNotes,
    ...(io ? { io } : {}),
  });

  // The task half, and its inverse. One-off: to the Recycle Bin as Delete
  // stamps it, and back. Occurrence: Skip's own record and inverse.
  function resolveTask(target, found) {
    if (target.kind === 'occurrence') {
      const at = completionTimestamp(now());
      const lastModified = now().toISOString();
      setRecurringTasks((prev) => updateTemplate(prev, target.templateId,
        (template) => skipOccurrence(template, target.date, { at, lastModified })) || prev);
      return { at };
    }
    const entry = binEntry(found.task, { fromInbox: target.fromInbox, nowMs: now().getTime() });
    setRecycleBin((prev) => [...prev.filter((row) => !sameId(row.id, entry.id)), entry]);
    if (target.fromInbox) setUnscheduledTasks((prev) => prev.filter((row) => !sameId(row.id, entry.id)));
    else setTasks((prev) => prev.filter((row) => !sameId(row.id, entry.id)));
    return { binnedAt: entry.deletedAt };
  }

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
    return true;
  }

  const changedMessage = () => say('missedLog.changed');
  const failedMessage = (reason) => say(reason === 'queue' ? 'missedLog.failedQueue' : reason === 'empty' ? 'missedLog.failedEmpty' : 'missedLog.failed');

  /**
   * Write the line by `via`, then change the task: { ok, write, resolved }
   * or { ok: false, message }. Shared by the first press, a held action
   * and Redo.
   */
  async function apply(target, reason, via) {
    const before = liveTarget(target, live.current);
    if (!before) return { ok: false, message: changedMessage() };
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
    // The task as it stands after the write: changed meanwhile (completed
    // on another device, say), the line is taken back where it can be and
    // the task left alone.
    const after = liveTarget(target, live.current);
    if (!after) {
      await removeMissedLine(via, write, routeDeps());
      return { ok: false, message: changedMessage() };
    }
    return { ok: true, write, resolved: resolveTask(target, after) };
  }

  // One undo step for both halves. Undo takes the task back first, only as
  // far as it is still this action's, then the line, only while the note
  // still holds it exactly; through the Bridge the user removes it by hand
  // (decision 6). Redo writes the line and changes the task again.
  function pushStep(target, reason, title, state) {
    pushUndoAction?.({
      undo: async () => {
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

  async function run({ target, reason, title, onLogged }, via) {
    const result = await apply(target, reason, via);
    if (!result.ok) {
      setUndoToast?.({ message: result.message, kind: 'warning' });
      return false;
    }
    pushStep(target, reason, title, { via, write: result.write, resolved: result.resolved });
    playUISound?.('swoosh');
    setUndoToast?.({ message: say('missedLog.logged', { title }), actionable: true });
    onLogged?.(target);
    return true;
  }

  /**
   * Log `task` as missed with `reason`. Applied now when the route is ready,
   * held when it is not, refused when the notes could not be loaded.
   */
  function logMissed(task, reason = '', { onLogged } = {}) {
    const target = missedTarget(task);
    if (!target) return 'unavailable';
    const action = { key: missedTargetKey(target), target, reason, title: titleOf(task), onLogged };
    if (heldRef.current.some((item) => item.key === action.key)) return 'held';
    const via = route();
    if (via === 'refuse') {
      setUndoToast?.({ message: say('missedLog.notesFailed'), kind: 'warning' });
      return 'refused';
    }
    if (via === 'wait' || runningRef.current) {
      const next = [...heldRef.current, action];
      heldRef.current = next;
      setHeld(next);
      setUndoToast?.({ message: say('missedLog.waiting', { title: action.title }) });
      return 'held';
    }
    runningRef.current = true;
    run(action, via).finally(() => { runningRef.current = false; drain(); });
    return 'logging';
  }

  // Apply what is held, one at a time, once the route is ready. Refused
  // when the notes failed: nothing has changed, so the task is where it was.
  function drain() {
    if (runningRef.current || heldRef.current.length === 0) return;
    const via = route();
    if (via === 'wait') return;
    if (via === 'refuse') {
      heldRef.current = [];
      setHeld([]);
      setUndoToast?.({ message: say('missedLog.notesFailed'), kind: 'warning' });
      return;
    }
    const [action, ...rest] = heldRef.current;
    heldRef.current = rest;
    setHeld(rest);
    runningRef.current = true;
    run(action, via).finally(() => { runningRef.current = false; drain(); });
  }

  // The notes loading re-renders; the vault reconnecting does not (refs), so
  // a hold also looks again every two seconds while it waits.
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

  return {
    /** Whether the action is offered on `task` now. */
    canLogMissed: (task) => canLogMissedAt(task, clock()),
    /** Open the reason prompt. `kind: 'skip'` is JOBO's Skip, which is this action (decision 4). */
    openLogMissed: (task, { kind = 'missed', onLogged } = {}) => { if (missedTarget(task)) setPrompt({ task, kind, onLogged }); },
    closeLogMissed: () => setPrompt(null),
    prompt,
    /** The prompt's Log button: Enter, with or without a reason. */
    confirmLogMissed: (reason) => {
      if (!prompt) return;
      setPrompt(null);
      logMissed(prompt.task, reason, { onLogged: prompt.onLogged });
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
