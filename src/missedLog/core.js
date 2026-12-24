// Log as missed (docs/missed-tasks-log.md, #2261): the pure half. Which tasks
// the action is offered on, which day's note a miss belongs to, the line it
// writes there, where the line goes, and what the action does to the task.
// No React, no storage, no clock: callers pass all three in.
//
// The line itself is formatted by @glance-apps/obsidian-format
// (formatMissedLogEntry), as the completion log's is, so the app, the plugin
// and an MCP host all read one shape.
import { hasTaskEnded } from '@glance-apps/agenda-core';
import {
  formatMissedLogEntry, dailyNoteFilename, renderNoteTemplateSubset, applyBridgeIntent, removeLogEntry, logHeadingAsWritten,
} from '@glance-apps/obsidian-format';
import { occurrencePlan } from '../jobo/skipOccurrence.js';
import { projectLogName } from '../utils/obsidianProjectNotes.js';
import { writebackTargetFor } from '../utils/obsidianWritebackTarget.js';

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * What a miss is logged against, or null when the task cannot be logged as
 * missed at all: completed, imported from a calendar, an example, or an
 * Inbox task with no deadline (it was never planned for a day).
 *
 *  - { kind: 'occurrence', templateId, date }: one date of a series;
 *  - { kind: 'task', id, date, fromInbox }: a one-off task. Its day is its
 *    date, or an Inbox task's deadline.
 */
export function missedTarget(task) {
  if (!task || task.completed || task.imported || task.isExample || task._native) return null;
  if (task.recurringTemplateId != null) {
    return isDate(task.date) ? { kind: 'occurrence', templateId: task.recurringTemplateId, date: task.date } : null;
  }
  if (task.id == null) return null;
  if (isDate(task.date)) return { kind: 'task', id: task.id, date: task.date, fromInbox: false };
  if (isDate(task.deadline)) return { kind: 'task', id: task.id, date: task.deadline, fromInbox: true };
  return null;
}

/**
 * Whether the action is offered on `task` now: a task that is not completed
 * and whose planned end has passed (an Inbox task once its deadline day is
 * over). Any past day, recurring occurrences included (decision 5).
 */
export function canLogMissed(task, { todayStr, nowMinutes }) {
  const target = missedTarget(task);
  if (!target) return false;
  if (target.kind === 'task' && target.fromInbox) return target.date < todayStr;
  return hasTaskEnded(task, { todayStr, nowMinutes });
}

/**
 * The line a task has in the Obsidian vault, or null when it has none: a
 * task read from a note, or made here with #obsidian. Where the line is
 * (the daily note it was read from, or its project's note) and what names
 * it there (its block id, else its raw title).
 *
 * Such a task cannot simply go to the Recycle Bin: while its line is open
 * in the vault, the vault puts the task back (utils/obsidianBinRestore.js).
 * So Log as missed marks the line cancelled first, and the task follows.
 */
export function vaultLineOf(task, obsidianConfig) {
  if (!task || task.importSource !== 'obsidian' || !task.obsidianRawTitle) return null;
  const at = writebackTargetFor(task, obsidianConfig);
  if (!at) return null;
  return {
    path: at.path,
    date: at.isNoteTask ? null : at.date,
    isNoteTask: at.isNoteTask,
    blockId: task.obsidianBlockId || null,
    obsidianRawTitle: task.obsidianRawTitle,
  };
}

/** Stable key of a target, for the held actions and the rows that show them. */
export const missedTargetKey = (target) => (target.kind === 'occurrence'
  ? `occurrence:${target.templateId}:${target.date}`
  : `task:${target.id}`);

/**
 * The target as it stands NOW, or null when it changed since the action was
 * taken: completed, moved, deleted, or already skipped or moved off that
 * date, here or from another device. The occurrence form returns its series.
 */
export function liveTarget(target, { tasks = [], unscheduledTasks = [], recurringTasks = [] }) {
  if (target.kind === 'occurrence') {
    const template = recurringTasks.find((row) => sameId(row?.id, target.templateId));
    if (!template) return null;
    const exception = template.exceptions?.[target.date];
    if (exception?.skipped || exception?.deleted || exception?.completed) return null;
    if ((template.completedDates || []).includes(target.date)) return null;
    return { template };
  }
  const list = target.fromInbox ? unscheduledTasks : tasks;
  const task = list.find((row) => sameId(row?.id, target.id));
  if (!task || task.completed) return null;
  if (target.fromInbox ? task.deadline !== target.date : task.date !== target.date) return null;
  return { task };
}

/**
 * The line's fields for a live target: the plan the task shows now (an
 * occurrence's own over the series', frozen as Skip freezes it), its title,
 * project, priority and deadline, and the user's reason.
 */
export function missedLineFields(target, live, { reason = '', projects = [] } = {}) {
  const projectName = (id) => (id ? projectLogName((projects || []).find((p) => sameId(p.id, id))) : null);
  if (target.kind === 'occurrence') {
    const { template } = live;
    const exception = template.exceptions?.[target.date];
    const plan = occurrencePlan(template, target.date);
    return {
      title: exception?.title ?? template.title,
      startTime: plan.startTime,
      duration: plan.duration,
      allDay: plan.isAllDay,
      reason,
      projectName: projectName(template.projectId),
      priority: template.priority,
      deadline: null,
      recurring: true,
    };
  }
  const { task } = live;
  return {
    title: task.title,
    startTime: target.fromInbox ? null : task.startTime ?? null,
    duration: Number(task.duration) || 0,
    allDay: task.isAllDay === true,
    reason,
    projectName: projectName(task.projectId),
    priority: task.priority,
    deadline: isDate(task.deadline) ? task.deadline : null,
    recurring: false,
  };
}

/**
 * Everything one write of the line needs, in the completion_log_append
 * intent's shape: the note's path in the vault, its date, the heading, the
 * template for a note that does not exist, and the line.
 */
export function missedLogWrite(target, live, { reason, projects, heading, obsidianConfig, dailyNoteTemplate, noteText }) {
  const prefix = obsidianConfig?.dailyNotesPath ? `${obsidianConfig.dailyNotesPath.replace(/\/+$/, '')}/` : '';
  return {
    path: prefix + dailyNoteFilename(target.date, obsidianConfig?.dailyNotePattern || 'yyyy-MM-dd'),
    date: target.date,
    // The heading as the day's note already writes it, in any case or
    // spacing (`## Missed Tasks` in the user's template), from the app's
    // copy of the note: the line joins that section. It matters for the
    // Bridge, whose applier is the plugin's own copy, and plugin builds
    // before this rule matched a heading exactly.
    heading: logHeadingAsWritten(noteText, heading) ?? heading,
    template: dailyNoteTemplate || '',
    entry: formatMissedLogEntry(missedLineFields(target, live, { reason, projects })),
  };
}

/**
 * Where the line goes, this moment:
 *  - 'bridge': the vault is paired and this device is on the stream side;
 *    the line travels alone, as the intent, and needs no note loaded here;
 *  - 'direct': Obsidian is connected here without the Bridge: the vault's
 *    note is read fresh, the line added and the note written back;
 *  - 'app': no Obsidian: the app's own copy of the note, which both sync
 *    tiers carry;
 *  - 'wait': the route is not ready (the notes are loading, or the vault is
 *    reconnecting): the action is held;
 *  - 'refuse': the notes could not be loaded this session, so a line added
 *    here would be written over the real note. Nothing changes.
 *
 * The direct route reads the vault, but it also waits for the app's notes:
 * its guard against an empty read (emptyReadIsAbsent) needs to know whether
 * the app holds content for that day.
 */
export function missedLogRoute({ obsidianEnabled, streamPosture, vaultHandle, notesState, syncSettled = true }) {
  if (obsidianEnabled && streamPosture) return 'bridge';
  if (notesState === 'failed') return 'refuse';
  if (notesState !== 'ready') return 'wait';
  // The app's own copy syncs as the whole note, newest wins. Before this
  // session's first pull it may be older than another device's, and a line
  // added to it then would replace that device's text for the day.
  if (!obsidianEnabled) return syncSettled ? 'app' : 'wait';
  return vaultHandle ? 'direct' : 'wait';
}

// The longest the app route waits for a first pull, from the app's start: a
// sync that never answers must not hold the action for good (the intents'
// own bound, intents/intentDrainGate.js).
export const SYNC_WAIT_MAX_MS = 3 * 60 * 1000;

/**
 * Whether this device's notes are as current as sync can make them: every
 * sync tier that is on has pulled once this session (the file tier, the
 * vault, and the snapshot files: iCloud and Direct Access, which answer for
 * themselves, useSnapshotFileSync's `settled`). Also true when nothing
 * can be pulled (offline) or the wait has run out: the copy is then the best
 * there is, as it is for a note the user edits by hand.
 */
export function syncSettledFor({ fileSyncOn, fileSyncPulled, vaultSyncOn, vaultSyncPulled, snapshotSettled = true, online = true, msSinceStart = 0 }) {
  if ((!fileSyncOn || fileSyncPulled) && (!vaultSyncOn || vaultSyncPulled) && snapshotSettled) return true;
  if (!online) return true;
  return msSinceStart >= SYNC_WAIT_MAX_MS;
}

/** The text of an app note entry, or null when the day has none (or a deletion tombstone). */
export const appNoteText = (entry) => (entry && !entry.deleted && typeof entry.text === 'string' ? entry.text : null);

/**
 * The app's own note for `write.date` with the line added, or null when the
 * line is already there. A day with no note starts from the user's daily
 * note template, as the note editor seeds one, without the vault's
 * frontmatter.
 */
export function appendToAppNote(entry, write) {
  const current = appNoteText(entry);
  const base = current ?? (write.template ? renderNoteTemplateSubset(write.template, { title: write.date, date: write.date }) : '');
  const applied = applyBridgeIntent(base, { type: 'completion_log_append', ...write, template: '' });
  if (!applied.changed) return null;
  // The applier keeps a blank line before a new heading; a note that was
  // empty has nothing to keep it from.
  return base.trim() ? applied.text : applied.text.replace(/^\n+/, '');
}

/** The app's own note with the exact line removed, or null when the note no longer holds it. */
export function removeFromAppNote(entry, write) {
  const removed = removeLogEntry(appNoteText(entry), write);
  return removed.changed ? removed.text : null;
}

/**
 * The Recycle Bin entry for a one-off task, stamped as Delete stamps it: a
 * fresh stamp strictly newer than the task's own, for both deletedAt and
 * lastModified, so the bin entry wins the cross-list reconciliation on every
 * device (useTaskActions.moveToRecycleBin explains the zombie it prevents).
 */
export function binEntry(task, { fromInbox, nowMs, lineRetired = false }) {
  const stamp = new Date(Math.max(nowMs, (task.lastModified ? Date.parse(task.lastModified) : 0) + 1000)).toISOString();
  const { _lineRetiredAt: _stale, ...row } = task;
  return {
    ...row,
    _deletedFrom: fromInbox ? 'inbox' : 'calendar',
    deletedAt: stamp,
    lastModified: stamp,
    // Its vault line was asked to be cancelled just now: an open line read
    // from an older copy of the note must not put the task back
    // (isLineRetired, utils/obsidianBinRestore.js).
    ...(lineRetired ? { _lineRetiredAt: stamp } : {}),
  };
}

/**
 * What the day keeps of a one-off task once it is binned (`missedTasks`,
 * packages/dayglance-vault/src/missedTasks.js): the plan it showed, and why it
 * was missed. Stamped as the bin entry is, which ties the two together and
 * puts the record after the task's own last edit.
 */
export function missedRecord(target, task, { reason = '', binnedAt }) {
  const allDay = target.fromInbox || task.isAllDay === true || !task.startTime;
  return {
    taskId: String(task.id),
    date: target.date,
    title: task.title,
    color: task.color,
    projectId: task.projectId ?? null,
    assignedUserSyncIds: task.assignedUserSyncIds,
    plan: { startTime: allDay ? null : task.startTime, duration: Number(task.duration) || 0, isAllDay: allDay },
    ...(target.fromInbox ? { fromInbox: true } : {}),
    reason,
    at: binnedAt,
    updatedAt: binnedAt,
  };
}

/** A bin entry back as a task, re-stamped to win over the bin entry (useRecycleBin.undeleteTask). */
export function unbinEntry(entry, { nowMs }) {
  const { _deletedFrom: _from, deletedAt: _at, _lineRetiredAt: _retired, ...task } = entry;
  return { ...task, lastModified: new Date(nowMs).toISOString() };
}
