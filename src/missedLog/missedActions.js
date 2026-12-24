// What a missed task drawn on its day offers (docs/missed-tasks-log.md,
// "Taking it back"): Restore while there is something to restore, Add again
// once the Recycle Bin has let go of the task, and Remove from the timeline.
// Pure: hooks/useMissedActions.js gives these the app's state.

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
