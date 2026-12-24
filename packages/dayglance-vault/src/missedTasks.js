// Missed tasks (docs/missed-tasks-log.md, #2261): the record a one-off task
// leaves on the day it was planned for when it is logged as missed. The task
// itself goes to the Recycle Bin; the record is what the day still shows, so
// that a day someone missed does not look like a day with nothing planned.
//
// The ONE definition of a row's shape, merge and retention, shared by every
// consumer, so the tiers cannot disagree:
//
//   - useMissedTasks (storage + React state)
//   - mergeSync.js (file-tier WebDAV/iCloud merge wrapper)
//   - adapter.js (GLANCEvault singleton-bundle merge)
//
// A missed OCCURRENCE has no row here: its record is the skip on its series
// (`exceptions[date].skip`). One reader puts the two together
// (packages/jobo-core/src/missedRows.js).
//
// WHY NOT A FIELD ON THE TASK: every reader of tasks would have to know it, or
// it would nag about a task that is over; an older build would call it overdue
// again; and a task that is a line in the vault goes with its line.
//
// SHAPE: { [`${taskId}|${date}`]: row }, a row being
//   { taskId, date, title, color, projectId, assignedUserSyncIds?,
//     plan: { startTime, duration, isAllDay }, fromInbox?, reason?,
//     at, updatedAt }
// `at` is the stamp of the Recycle Bin entry the miss made (its `deletedAt`),
// which is how the two are told to belong together. The key is the task and
// the day, so two devices that log one miss make one row.
//
// A REMOVED ROW IS A ROW (`deleted: true`, its text dropped), never a missing
// key: a deletion cannot travel through a merge.
//
// MERGE: per key the newer `updatedAt` wins; on equal stamps a removal, then a
// fixed order over what differs, so the merge gives the same answer in either
// order and applied any number of times. Rows whose DATE is older than the
// retention window go, removed ones included, on every merge and every write,
// at one UTC-day-floored cutoff, so two devices prune the same set.

export const MISSED_TASKS_STORAGE_KEY = 'day-planner-missed-tasks';
export const MISSED_TASK_RETENTION_DAYS = 365;
/** Longer text is cut on write: the note's line holds it whole. */
export const MISSED_TEXT_MAX = 500;

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const EPOCH = new Date(0).toISOString();

const ts = (v) => {
  if (v == null) return 0;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => String(v ?? '').trim().slice(0, MISSED_TEXT_MAX);
const stamp = (v) => (ts(v) ? v : EPOCH);

export const missedTaskKey = (taskId, date) => `${taskId}|${date}`;

/** The oldest date ('YYYY-MM-DD', UTC) a miss is kept, and shown, for. */
export function missedTaskCutoff(nowMs = Date.now()) {
  const floored = Math.floor(nowMs / DAY_MS) * DAY_MS;
  return new Date(floored - MISSED_TASK_RETENTION_DAYS * DAY_MS).toISOString().slice(0, 10);
}

/** One row as every consumer reads it, or null for anything that is not one. */
export function normalizeMissedTask(raw) {
  if (!isMap(raw) || raw.taskId == null || raw.taskId === '') return null;
  if (typeof raw.date !== 'string' || !DATE_RE.test(raw.date)) return null;
  const base = { taskId: String(raw.taskId), date: raw.date, at: stamp(raw.at), updatedAt: stamp(raw.updatedAt) };
  if (raw.deleted === true) return { ...base, deleted: true };
  const plan = isMap(raw.plan) ? raw.plan : {};
  const startTime = typeof plan.startTime === 'string' && TIME_RE.test(plan.startTime) ? plan.startTime : null;
  const isAllDay = plan.isAllDay === true || !startTime;
  const row = {
    ...base,
    title: text(raw.title),
    color: typeof raw.color === 'string' ? raw.color : null,
    projectId: raw.projectId ?? null,
    plan: {
      startTime: isAllDay ? null : startTime,
      duration: Number.isFinite(Number(plan.duration)) ? Math.max(0, Number(plan.duration)) : 0,
      isAllDay,
    },
  };
  if (Array.isArray(raw.assignedUserSyncIds) && raw.assignedUserSyncIds.length) {
    row.assignedUserSyncIds = raw.assignedUserSyncIds.map(String);
  }
  if (raw.fromInbox === true) row.fromInbox = true;
  const reason = text(raw.reason);
  if (reason) row.reason = reason;
  return row;
}

/** Whatever is in storage or a payload, as a map of well-formed rows. */
export function normalizeMissedTasks(raw) {
  if (!isMap(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const row = normalizeMissedTask(value);
    if (row && key === missedTaskKey(row.taskId, row.date)) out[key] = row;
  }
  return out;
}

/** The map without the rows older than the cutoff. */
export function pruneMissedTasks(map, cutoff = missedTaskCutoff()) {
  const m = map || {};
  let out = null;
  for (const [key, row] of Object.entries(m)) {
    if (row?.date >= cutoff) continue;
    if (!out) out = { ...m };
    delete out[key];
  }
  return out ?? m;
}

// A row as one string, its fields in a fixed order (normalizeMissedTask's), its
// stamp left out: the tie-break, and the comparison.
const content = (row) => {
  const { updatedAt: _updatedAt, ...rest } = normalizeMissedTask(row) ?? {};
  return JSON.stringify(rest);
};

function pick(a, b) {
  const d = ts(b.updatedAt) - ts(a.updatedAt);
  if (d > 0) return b;
  if (d < 0) return a;
  if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b;
  return content(b) > content(a) ? b : a;
}

/** True when the two maps hold the same rows. */
export function missedTasksEqual(a, b) {
  const x = a || {};
  const y = b || {};
  const kx = Object.keys(x);
  if (kx.length !== Object.keys(y).length) return false;
  return kx.every((k) => isMap(x[k]) && isMap(y[k])
    && ts(x[k].updatedAt) === ts(y[k].updatedAt) && content(x[k]) === content(y[k]));
}

/**
 * Per-row merge of two maps, pruned at the cutoff. Returns the LOCAL
 * reference when nothing changes, so a caller can use identity as a cheap
 * did-anything-change check.
 */
export function mergeMissedTasks(local, remote, cutoff = missedTaskCutoff()) {
  const l = normalizeMissedTasks(local);
  const r = normalizeMissedTasks(remote);
  const out = { ...l };
  for (const [key, row] of Object.entries(r)) out[key] = l[key] ? pick(l[key], row) : row;
  const merged = pruneMissedTasks(out, cutoff);
  return isMap(local) && missedTasksEqual(merged, local) ? local : merged;
}

// A stamp that outranks the row it replaces, on a clock that may be behind.
const after = (row, at) => (row && ts(row.updatedAt) >= ts(at)
  ? new Date(ts(row.updatedAt) + 1).toISOString() : at);

/** The map with one miss recorded, over a removed row of the same key too. */
export function recordMissedTask(map, raw, cutoff = missedTaskCutoff()) {
  const m = map || {};
  const row = normalizeMissedTask({ ...raw, deleted: false, updatedAt: raw?.updatedAt ?? raw?.at });
  if (!row || row.date < cutoff) return m;
  const key = missedTaskKey(row.taskId, row.date);
  return pruneMissedTasks({ ...m, [key]: { ...row, updatedAt: after(m[key], row.updatedAt) } }, cutoff);
}

/** The map with one miss removed: kept as a tombstone, its text dropped. */
export function removeMissedTask(map, key, at = new Date().toISOString(), cutoff = missedTaskCutoff()) {
  const m = map || {};
  const row = m[key];
  if (!row || row.deleted) return m;
  return pruneMissedTasks({
    ...m,
    [key]: { taskId: row.taskId, date: row.date, at: row.at, updatedAt: after(row, at), deleted: true },
  }, cutoff);
}

/**
 * The misses overtaken by their own task: it is back in a list, with a newer
 * stamp than the row's. It can come back by a way that knows nothing of the
 * row (an older build's Restore, its line opened again in Obsidian), and the
 * row has to go then, or deleting the task next month would show the old miss
 * again. A live copy that is OLDER is one this device has not caught up on:
 * the row stays, and is only not shown (missedRows.js).
 */
export function overtakenMissedTasks(map, liveTasks) {
  const rows = Object.entries(map || {}).filter(([, row]) => row && !row.deleted);
  if (rows.length === 0) return [];
  const live = new Map((liveTasks || []).map((task) => [String(task?.id), ts(task?.lastModified)]));
  return rows.filter(([, row]) => (live.get(row.taskId) ?? 0) > ts(row.updatedAt)).map(([key]) => key);
}
