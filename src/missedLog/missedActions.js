// What a missed task drawn on its day offers (docs/missed-tasks-log.md,
// "Taking it back"): Restore while there is something to restore, Add again
// once the Recycle Bin has let go of the task, and Remove from the timeline.
// Pure: hooks/useMissedActions.js gives these the app's state.
import { followedDeadline, nextCivilDate } from '../jobo/carryForward.js';
import { carryEnergy } from '../utils/energyAxis.js';

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

/** The bin entry a missed one-off task would be restored from, or null. */
export function missedBinEntry(row, recycleBin = []) {
  if (row?.missedKind !== 'task') return null;
  return (recycleBin || []).find((entry) => sameId(entry?.id, row.taskId)) ?? null;
}

/**
 * What the panel offers. An occurrence's record is its skip, so it is restored
 * at any time and never merely taken off the timeline.
 */
export function missedOffers(row, { recycleBin = [] } = {}) {
  if (!row?.missed) return { restore: false, addAgain: false, remove: false };
  if (row.missedKind === 'occurrence') return { restore: true, addAgain: false, remove: false };
  const restore = !!missedBinEntry(row, recycleBin);
  return { restore, addAgain: !restore, remove: true };
}

const openProject = (projects, id) => (projects || []).find((project) => (
  sameId(project?.id, id) && project.status !== 'archived' && project.status !== 'completed'));

/**
 * The new-task form filled in from the record, on `date`: the title with its
 * tags, colour, project while that is open, assignees and duration. Its
 * planned time has passed, so a timed one takes `startTime`, the next free
 * quarter the form opens on; an all-day one stays all-day. An Inbox task had
 * no time either, only its deadline day.
 */
export function addAgainDraft(row, { date, startTime, projects = [], defaultDuration = 30 }) {
  const project = row.projectId != null ? openProject(projects, row.projectId) : null;
  return {
    title: row.title ?? '',
    date,
    startTime,
    duration: Number(row.duration) || defaultDuration,
    isAllDay: row.isAllDay === true,
    recurrence: null,
    ...(row.color ? { color: row.color } : {}),
    ...(project ? { projectId: project.id } : {}),
    ...(row.assignedUserSyncIds?.length ? { assignedUserSyncIds: [...row.assignedUserSyncIds] } : {}),
  };
}

/**
 * "Log and reschedule" (#2667): the new-task form for the same work, filled in
 * from the one-off `task` as it stood when it was logged. A NEW task, never the
 * missed one moved: a miss is not shown while its own task is live, and goes
 * once that task is edited (missedRows.js, overtakenMissedTasks).
 *
 * Unlike a follow-up it takes the notes and the subtasks too, ticks included,
 * under ids of their own; `note`, the line that links back, comes after the
 * notes. A scheduled task opens on the day after `today`, as JOBO's Continue
 * does, at the time it had, with its deadline kept as a follow-up keeps it. An
 * Inbox task was planned for its deadline day, so that is what moves.
 * `followUp` gives the form its switch between the Inbox and the timeline.
 */
export function rescheduleDraft(task, {
  today, startTime, projects = [], defaultDuration = 30, note = '', newId = () => crypto.randomUUID(),
}) {
  const project = task.projectId != null ? openProject(projects, task.projectId) : null;
  const tomorrow = nextCivilDate(today);
  const fromInbox = !task.date;
  return {
    title: task.title ?? '',
    date: tomorrow,
    startTime: (!task.isAllDay && task.startTime) || startTime,
    duration: Number(task.duration) || defaultDuration,
    isAllDay: !fromInbox && task.isAllDay === true,
    recurrence: null,
    openInInbox: fromInbox,
    followUp: true,
    priority: fromInbox ? task.priority ?? 0 : 0,
    ...(fromInbox ? { deadline: tomorrow } : { deadline: null, ...followedDeadline(task) }),
    notes: [(task.notes || '').trimEnd(), note].filter(Boolean).join('\n\n'),
    subtasks: (task.subtasks || []).map((subtask) => ({ ...subtask, id: newId() })),
    ...carryEnergy(task),
    ...(task.color ? { color: task.color } : {}),
    ...(project ? { projectId: project.id } : {}),
    ...(task.assignedUserSyncIds?.length ? { assignedUserSyncIds: [...task.assignedUserSyncIds] } : {}),
  };
}

/**
 * The one undo step of Remove from the timeline: the record as it was, put
 * back under a new stamp so it outranks the removal on every device. Only over
 * the removal it made, so a miss recorded again meanwhile is not replaced.
 */
export function missedRemovalStep({ key, row, readMap, recordMiss, removeMiss, title, t, now = () => new Date() }) {
  const held = () => readMap()?.[key];
  return {
    said: t('missedLog.removed', { title }),
    action: {
      undo: async () => {
        if (held() && !held().deleted) return { ok: false };
        recordMiss({ ...row, updatedAt: now().toISOString() });
        return { ok: true, message: t('missedLog.removeUndone', { title }) };
      },
      redo: async () => {
        if (!held() || held().deleted) return { ok: false };
        removeMiss(key);
        return { ok: true, message: t('missedLog.removed', { title }) };
      },
    },
  };
}
