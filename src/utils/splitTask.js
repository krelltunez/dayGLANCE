// "Split…" (#2666): one task becomes several, one for each sitting. Pure: the
// dialog (components/SplitTaskDialog.jsx) asks, useSplitTask writes.
//
// The parts are tasks like any other. Nothing on them says they were split:
// the title carries "(2/6)", as people already write it, and the notes of
// every part but the first link to the first (utils/followUp.js taskLink), so
// the thread of linked tasks (utils/taskLinks.js) lists them all with what is
// done. No field is added to a task.
//
// The first part IS the original: its id, day, history and links stay. The
// others are new and go to the Inbox, for the user to place.
import { canFollowUp } from './followUp.js';
import { parseRecurringId } from './recurringId.js';
import { carryEnergy } from './energyAxis.js';
import { FALLBACK_TASK_DURATION } from './defaultTaskDuration.js';

export const MIN_PARTS = 2;
export const MAX_PARTS = 8;
const STEP = 5;

/**
 * Whether a task can be split: a one-off task that only dayGLANCE holds, not
 * done. A line in the vault, a Todoist task, a calendar's or a lastGLANCE one
 * is also held by the app it came from, which would not know of the split. A
 * Bucket List item has no sitting to plan.
 */
export function canSplitTask(task) {
  if (!canFollowUp(task) || task._native || task.imported || task.isTaskCalendar) return false;
  if (task.importSource || task.source_app === 'app.lastglance') return false;
  if (task.isRecurring || task.recurrence || parseRecurringId(task.id)) return false;
  return !task.completed && !task.archived && !task.bucketId;
}

/** `total` minutes over `count` parts, in steps of five, the first ones longer. Adds up to `total` unless that leaves a part under five minutes. */
export function splitMinutes(total, count) {
  const minutes = Number.isFinite(total) && total > 0 ? Math.round(total) : FALLBACK_TASK_DURATION;
  const base = Math.floor(minutes / count / STEP) * STEP;
  if (base < STEP) return Array(count).fill(STEP);
  let left = minutes - base * count;
  return Array.from({ length: count }, () => {
    const extra = Math.min(STEP, left);
    left -= extra;
    return base + extra;
  });
}

const PART = /\((\d+)\/(\d+)\)(?=(?:\s+#\S+)*\s*$)/;

/** "Paper draft #uni" → "Paper draft (2/6) #uni": before the tags that end a title. */
export function partTitle(title, number, count) {
  const text = String(title ?? '').trim();
  const tags = text.match(/(?:\s+#[^\s#]+)+$/)?.[0] ?? '';
  return `${text.slice(0, text.length - tags.length)} (${number}/${count})${tags}`.trim();
}

/** The part a title says it is, `{ number, count }`, or null. */
export function partOf(title) {
  const match = PART.exec(String(title ?? ''));
  if (!match) return null;
  const [number, count] = [Number(match[1]), Number(match[2])];
  return number >= 1 && number <= count ? { number, count } : null;
}

/**
 * The split: `{ first, rest }`. `parts` is each part's minutes, `subtaskParts`
 * maps a subtask's id to the part it goes to (1 when it has none). `linkLine`
 * is the note line that links to the first part.
 *
 * A new part takes what describes the work (tags, colour, project, people,
 * energy, notes, deadline), never what happened to the original: its day, its
 * plan history, its deferrals. An Inbox task's priority goes along.
 */
export function splitTask(task, { parts, subtaskParts = {}, linkLine = '', newId = () => crypto.randomUUID() }) {
  const count = parts.length;
  const subtasks = task.subtasks || [];
  const partFor = (subtask) => {
    const n = subtaskParts[subtask.id];
    return n >= 1 && n <= count ? n : 1;
  };
  const subtasksOf = (number) => subtasks.filter((s) => partFor(s) === number);
  const notes = [String(task.notes ?? '').trimEnd(), linkLine].filter(Boolean).join('\n\n');
  const ordered = Number.isFinite(task.projectOrder);
  const first = {
    ...task,
    title: partTitle(task.title, 1, count),
    duration: parts[0],
    ...(subtasks.length ? { subtasks: subtasksOf(1) } : {}),
    transitionId: newId(),
  };
  const rest = parts.slice(1).map((duration, i) => ({
    id: newId(),
    title: partTitle(task.title, i + 2, count),
    duration,
    color: task.color,
    completed: false,
    isAllDay: false,
    notes,
    subtasks: subtasksOf(i + 2),
    priority: task.priority || 0,
    ...(task.deadline ? { deadline: task.deadline } : {}),
    ...(task.projectId ? { projectId: task.projectId } : {}),
    ...(task.assignedUserSyncIds?.length ? { assignedUserSyncIds: task.assignedUserSyncIds } : {}),
    ...carryEnergy(task),
    // Straight after the first in the project's own order, which sorts by
    // this number: between it and the next.
    ...(ordered ? { projectOrder: task.projectOrder + (i + 1) / (count + 1) } : {}),
  }));
  return { first, rest };
}

/**
 * The lists with `id` split: the first part where it was; the others after it
 * in the Inbox, or at its end when the task is on the timeline.
 */
export function applySplit({ tasks, unscheduledTasks }, id, { first, rest }) {
  const at = unscheduledTasks.findIndex((t) => t.id === id);
  if (at === -1) return { tasks: tasks.map((t) => (t.id === id ? first : t)), unscheduledTasks: [...unscheduledTasks, ...rest] };
  return { tasks, unscheduledTasks: [...unscheduledTasks.slice(0, at), first, ...rest, ...unscheduledTasks.slice(at + 1)] };
}

const stampAfter = (task, nowMs) => new Date(Math.max(nowMs, (Date.parse(task.lastModified) || 0) + 1000)).toISOString();

/**
 * Undo: the first part is the whole task again, and the others go to the
 * Recycle Bin, as Delete puts them there (a brain dump's undo does the same).
 * Dropped from the lists instead, a part that had already synced came back
 * from the other device beside the whole task; and a note written in one since
 * is still in the bin. Subtasks come back as they are now, ticks included.
 * Null when the first part is gone.
 */
export function undoSplit({ tasks, unscheduledTasks, recycleBin }, original, partIds, nowMs) {
  const live = [...tasks, ...unscheduledTasks];
  const first = live.find((t) => t.id === original.id);
  if (!first) return null;
  const gone = new Set(partIds);
  const parts = live.filter((t) => gone.has(t.id));
  const now = new Map([first, ...parts].flatMap((t) => t.subtasks || []).map((s) => [s.id, s]));
  const had = (original.subtasks || []).map((s) => now.get(s.id) || s);
  const added = (first.subtasks || []).filter((s) => !had.some((h) => h.id === s.id));
  const whole = {
    ...first, title: original.title, duration: original.duration,
    ...(original.subtasks || added.length ? { subtasks: [...had, ...added] } : {}),
    lastModified: stampAfter(first, nowMs),
  };
  const without = (list) => list.filter((t) => !gone.has(t.id)).map((t) => (t.id === original.id ? whole : t));
  const inbox = new Set(unscheduledTasks.map((t) => t.id));
  return {
    tasks: without(tasks),
    unscheduledTasks: without(unscheduledTasks),
    recycleBin: [...recycleBin, ...parts.map((t) => {
      const stamp = stampAfter(t, nowMs);
      return { ...t, _deletedFrom: inbox.has(t.id) ? 'inbox' : 'calendar', deletedAt: stamp, lastModified: stamp };
    })],
  };
}

/** Redo: the parts come back out of the bin. Null when the task or a part is no longer there. */
export function redoSplit({ tasks, unscheduledTasks, recycleBin }, { first, rest }, nowMs) {
  const live = [...tasks, ...unscheduledTasks].find((t) => t.id === first.id);
  const binned = rest.map((part) => recycleBin.find((t) => t.id === part.id));
  if (!live || binned.some((t) => !t)) return null;
  const back = binned.map(({ _deletedFrom, deletedAt, ...t }) => ({ ...t, lastModified: stampAfter(t, nowMs) }));
  const moved = new Set(back.flatMap((t) => t.subtasks || []).map((s) => s.id));
  const again = {
    ...live, title: first.title, duration: first.duration,
    ...(live.subtasks ? { subtasks: live.subtasks.filter((s) => !moved.has(s.id)) } : {}),
    lastModified: stampAfter(live, nowMs),
  };
  const ids = new Set(rest.map((t) => t.id));
  return {
    ...applySplit({ tasks, unscheduledTasks }, first.id, { first: again, rest: back }),
    recycleBin: recycleBin.filter((t) => !ids.has(t.id)),
  };
}

const same = (a, b) => (a ?? null) === (b ?? null);

/**
 * Whether the task editor holds an edit not saved yet, so that a split from
 * there saves it first and one with nothing to save adds no undo step.
 * `title` is the draft's as the save writes it (cleanTitle).
 */
export function editorHasEdits(task, draft, { title, isInbox = false, assignees } = {}) {
  if (title !== task.title || draft.duration !== task.duration || draft.color !== task.color) return true;
  if (!same(draft.projectId || null, task.projectId || null)) return true;
  if (JSON.stringify(assignees ?? task.assignedUserSyncIds ?? []) !== JSON.stringify(task.assignedUserSyncIds ?? [])) return true;
  if (task.date) {
    return !!draft.keepUnscheduled || draft.date !== task.date || !!draft.isAllDay !== !!task.isAllDay
      || (!task.isAllDay && draft.startTime !== task.startTime);
  }
  if (!isInbox && !draft.keepUnscheduled) return true;
  return !same(draft.deadline || null, task.deadline || null) || (isInbox && (draft.priority || 0) !== (task.priority || 0));
}
