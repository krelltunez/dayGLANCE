import {
  ACTIONS,
  ENTITY_TYPES,
  EVENTS,
  SOURCE_APPS,
  TABS,
  QUERY_RETURN_VARS,
  RETURN_VAR_TYPES,
  CreateSchema,
  CompleteSchema,
  OpenSchema,
  QuerySchema,
  NotifySchema,
  normalizePriority,
  normalizeTags,
  normalizeDue,
  normalizeRecurring,
  createKey,
  deterministicTaskId,
} from '@glance-apps/intents';
import { hasTaskEnded, overnightSpillMinutes, shiftDateStr } from '@glance-apps/agenda-core';

export const DEFAULT_TASK_COLOR = 'bg-blue-500';

// localStorage key holding the goal tombstone map ({ id → deletedAt ISO }).
// Kept in sync with useGoalsProjects.deleteGoal, which writes it.
const DELETED_GOAL_IDS_KEY = 'day-planner-deleted-goal-ids';

/**
 * Clear a stale tombstone for a goal id, if present.
 *
 * An inbound cross-app CREATE is authoritative: it must supersede any local
 * tombstone left by a prior deletion of the same (deterministic) id, otherwise
 * the tombstone wins the last-writer-wins sync merge and re-drops the goal we
 * just created — which the notify emitter then echoes back as a spurious
 * `deleted`. Removing the tombstone as part of the create lets the merge keep
 * the goal. No-ops safely when storage is unavailable (skeleton/tests) or the
 * id was never tombstoned.
 */
function clearGoalTombstone(goalId) {
  if (!goalId || typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(DELETED_GOAL_IDS_KEY);
    if (!raw) return;
    const tombstones = JSON.parse(raw);
    if (Object.prototype.hasOwnProperty.call(tombstones, String(goalId))) {
      delete tombstones[String(goalId)];
      localStorage.setItem(DELETED_GOAL_IDS_KEY, JSON.stringify(tombstones));
    }
  } catch (_) { /* malformed/absent storage — nothing to clear */ }
}

// The deterministic task id: two devices processing the same intent create
// tasks with the same id, so the sync engine merges them as one rather than
// keeping both copies. It lives in @glance-apps/intents beside createKey
// (1.5.0), so lastGLANCE, which names the task before dayGLANCE has seen the
// intent, derives the same id from the same copy. Re-exported for the tests.
export { deterministicTaskId };

/**
 * The stamp an inbound intent's write carries: when the intent was EMITTED
 * (the envelope's emitted_at), never later than now, as an ISO string. Null
 * when the transport has no emit time (an Android broadcast, a URL action).
 *
 * WHY NOT THE TIME IT IS PROCESSED. Every device on the account drains the
 * same intent, each when it gets to it, and a task created from one has a
 * deterministic id so the copies merge as one row. Sync keeps the copy with
 * the newer lastModified, WHOLE. Stamped at processing time, the copy made by
 * the device that got to the intent LAST was the newest: a desktop that woke
 * from sleep and drained a chore sent that morning rebuilt it as it was sent,
 * all-day, stamped now, and that copy replaced the one the user had since
 * scheduled on their phone, on every device. Stamped at emit time, every
 * device builds the same row with the same stamp, and anything the user did
 * to the task after it arrived is newer, whichever device drains when. The
 * rule the bridge's task creates already keep (utils/obsidianBridgeCreates.js).
 *
 * Never later than now: an emitter whose clock runs ahead must not make a
 * row that outranks the edits of the next few minutes.
 */
export function intentWriteStamp(emittedAt, nowMs = Date.now()) {
  const emittedMs = typeof emittedAt === 'string' ? Date.parse(emittedAt) : NaN;
  if (!Number.isFinite(emittedMs)) return null;
  return new Date(Math.min(emittedMs, nowMs)).toISOString();
}

function ok(extra = {}) {
  return { success: true, task_id: '', error: '', warning: '', ...extra };
}

function fail(message) {
  return { success: false, task_id: '', error: message, warning: '' };
}

function validate(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    return { ok: false, error: result.error.issues[0]?.message ?? 'Invalid payload' };
  }
  return { ok: true, data: result.data };
}

/**
 * Re-embed tags into the title so dayGLANCE's tag-in-title storage model is
 * satisfied. normalizeTags strips inline #tags from the title; this puts the
 * full merged+deduped set back.
 */
function rebuildTitle(cleanedTitle, tags) {
  if (!tags?.length) return cleanedTitle;
  return `${cleanedTitle} ${tags.map(t => `#${t}`).join(' ')}`;
}

/**
 * Split a normalized ISO `due` string into the dayGLANCE task scheduling fields.
 * Date-only strings (YYYY-MM-DD) and explicit all_day=true produce isAllDay tasks.
 */
function parseDue(due, allDay) {
  if (!due) return null;

  // All-day tasks carry startTime '00:00', as every app-side create and edit
  // writes them. A null start reads as "not scheduled" to postpone, the
  // original-plan baseline and deferral tracking.
  const dateOnly = !due.includes('T');
  if (dateOnly || allDay) {
    return { date: due.slice(0, 10), startTime: '00:00', isAllDay: true };
  }

  const d = new Date(due);
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
  const startTime = [
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
  ].join(':');

  return { date, startTime, isAllDay: false };
}

/**
 * Convert a normalizeRecurring-produced `FREQ=…` string to dayGLANCE's
 * internal recurrence object `{ type, startDate, daysOfWeek?, … }`.
 */
function freqToRecurrence(freqStr, startDate) {
  const DAY_MAP = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 0 };
  const parts = Object.fromEntries(
    freqStr.split(';').map(p => {
      const eq = p.indexOf('=');
      return [p.slice(0, eq).toUpperCase(), p.slice(eq + 1).toUpperCase()];
    })
  );

  const base = { startDate };

  switch (parts.FREQ) {
    case 'DAILY':
      return { ...base, type: 'daily' };
    case 'WEEKLY': {
      if (parts.BYDAY) {
        const daysOfWeek = parts.BYDAY.split(',')
          .map(d => DAY_MAP[d.trim()])
          .filter(d => d !== undefined);
        return { ...base, type: 'weekly', daysOfWeek };
      }
      return { ...base, type: 'weekly' };
    }
    case 'MONTHLY':
      return { ...base, type: 'monthly' };
    case 'YEARLY':
      return { ...base, type: 'yearly' };
    default:
      return { ...base, type: 'daily' };
  }
}

/** Match a project name or ID against the projects list. Returns projectId or undefined. */
function resolveProjectId(nameOrId, projects) {
  if (!nameOrId || !projects?.length) return undefined;
  return (
    projects.find(p => p.id === nameOrId)?.id ??
    projects.find(p => p.name?.toLowerCase() === nameOrId.toLowerCase())?.id
  );
}

async function handleCreateGoal(payload, context) {
  const { goals = [], addGoal } = context;

  // Idempotency: skip if a goal with this source_app + source_entity_id already exists.
  if (payload.source_app && payload.source_entity_id) {
    const existing = goals.find(
      g => g.source_app === payload.source_app && g.source_entity_id === payload.source_entity_id
    );
    if (existing) {
      // Still supersede any stale tombstone for the existing goal so a pending
      // sync merge can't drop it out from under us (same reasoning as the create
      // path below).
      clearGoalTombstone(existing.id);
      return ok({ task_id: existing.id, warning: 'Goal already exists' });
    }
  }

  if (!addGoal) {
    return ok({ warning: '', _normalized: payload });
  }

  const targetDate = payload.due ? payload.due.slice(0, 10) : undefined;

  // Deterministic ID so two devices processing the same intent create the same
  // goal ID — the sync engine then merges them as one rather than keeping both.
  const goalId = payload.source_app && payload.source_entity_id
    ? await deterministicTaskId(`${payload.source_app}|${payload.source_entity_id}`)
    : crypto.randomUUID();

  // This inbound create supersedes any stale tombstone for this id (a prior
  // deletion). Clear it BEFORE adding so the next sync merge keeps the new goal
  // instead of re-dropping it against the tombstone (which the notify emitter
  // would then echo outbound as a spurious `deleted`).
  clearGoalTombstone(goalId);

  const newGoal = addGoal({
    id: goalId,
    title: payload.title,
    ...(targetDate ? { targetDate } : {}),
    ...(payload.source_app ? { source_app: payload.source_app } : {}),
    ...(payload.source_entity_id ? { source_entity_id: payload.source_entity_id } : {}),
  });

  return ok({ task_id: newGoal.id });
}

function handleNotify(payload, context) {
  const v = validate(NotifySchema, payload);
  if (!v.ok) return fail(v.error);

  const { goals = [], updateGoal, deleteGoal } = context;
  const { source_app, source_entity_id, event, entity_type, due, title } = v.data;

  // Skip notifies about tasks — only handle goal notifies here.
  if (entity_type && entity_type !== ENTITY_TYPES.GOAL) {
    return ok({ warning: 'entity_type not goal — skipped' });
  }

  // When source_app is dayGLANCE, source_entity_id IS the goal's own id.
  // Otherwise match by source_app + source_entity_id (goal created by lifeGLANCE).
  const goal =
    source_app === SOURCE_APPS.DAYGLANCE
      ? goals.find(g => g.id === source_entity_id)
      : goals.find(g => g.source_app === source_app && g.source_entity_id === source_entity_id);

  if (!goal) return ok({ warning: 'no matching goal' });
  if (!updateGoal && !deleteGoal) return ok({ warning: '', _normalized: v.data });

  switch (event) {
    case EVENTS.COMPLETED:
      updateGoal(goal.id, { status: 'completed' });
      break;
    case EVENTS.UNCOMPLETED:
      updateGoal(goal.id, { status: 'active' });
      break;
    case EVENTS.DELETED:
      deleteGoal?.(goal.id);
      break;
    case EVENTS.RESCHEDULED:
      updateGoal(goal.id, { targetDate: due ? due.slice(0, 10) : null });
      break;
    case EVENTS.UPDATED:
      updateGoal(goal.id, { title });
      break;
    default:
      return fail(`Unknown event: ${event}`);
  }

  return ok({ task_id: goal.id });
}

async function handleCreate(payload, context) {
  const {
    tasks = [],
    unscheduledTasks = [],
    recurringTasks = [],
    recycleBin = [],
    setTasks,
    setUnscheduledTasks,
    setRecurringTasks,
    projects = [],
    goals = [],
    addGoal,
    eventId,
    emittedAt, // the envelope's emitted_at, where the transport has one (intentWriteStamp)
    deletedTaskIds, // optional override for the tombstone lookup (tests)
  } = context;
  const stamp = intentWriteStamp(emittedAt);

  const v = validate(CreateSchema, payload);
  if (!v.ok) return fail(v.error);

  if (v.data.entity_type === ENTITY_TYPES.GOAL) {
    return handleCreateGoal(v.data, context);
  }

  // A CREATE carrying any other entity_type is meant for another GLANCE app on
  // the shared channel (lastGLANCE sends lifeGLANCE timeline entries as
  // `milestone`). Turning it into a task would put "Sam reached out" on the
  // timeline here, so it is acknowledged and left alone.
  if (v.data.entity_type && v.data.entity_type !== ENTITY_TYPES.TASK) {
    return ok({ warning: `entity_type ${v.data.entity_type} is not for dayGLANCE; skipped` });
  }

  const raw = v.data;

  const { title: cleanedTitle, tags } = normalizeTags({ title: raw.title, tags: raw.tags });
  const { due, all_day: inferredAllDay } = normalizeDue(raw.due);
  const priority = normalizePriority(raw.priority);

  let recurring;
  try {
    recurring = normalizeRecurring(raw.recurring);
  } catch {
    return fail(`Invalid recurring value: ${raw.recurring}`);
  }

  const allDay = raw.all_day !== undefined ? raw.all_day : inferredAllDay;

  const normalized = {
    title: cleanedTitle,
    tags,
    due,
    all_day: allDay,
    duration: raw.duration,
    deadline: raw.deadline,
    notes: raw.notes,
    project: raw.project,
    priority,
    recurring,
    source_app: raw.source_app,
    source_entity_id: raw.source_entity_id,
    // What source_entity_id names in the source app (protocol feature
    // create.source_entity_kind): lastGLANCE's chore, person or date. Sent
    // only once every receiver accepts it, so older tasks have none.
    source_entity_kind: raw.source_entity_kind,
  };

  let intentKey = null;

  if (raw.source_app && raw.source_entity_id) {
    intentKey = await createKey(raw.source_app, raw.source_entity_id, due);

    const existing =
      tasks.find(t => t._intentKey === intentKey && !t.completed) ||
      unscheduledTasks.find(t => t._intentKey === intentKey && !t.completed) ||
      recurringTasks.find(t => t._intentKey === intentKey);

    if (existing) {
      // An intent no newer than the task's last write changes nothing. This
      // is the same intent arriving on a second device (it made the task, or
      // the task was edited since), and its title and notes are the ones the
      // task was created with: applied, they overwrote a rename or a note the
      // user made in between, and restamped the row to carry that fleet-wide.
      // A create the source emits LATER (the chore renamed there) is newer
      // than the row and still updates it. Without an emit time there is
      // nothing to compare, and the update applies as it always did.
      const lastWrite = Date.parse(existing.lastModified);
      if (stamp && Number.isFinite(lastWrite) && Date.parse(stamp) <= lastWrite) {
        return ok({ task_id: existing.id, warning: 'Task already exists; this create is not newer than it' });
      }
      if (setTasks || setUnscheduledTasks || setRecurringTasks) {
        // Execute: update the existing task in whichever list it lives in.
        const projectId = resolveProjectId(normalized.project, projects);
        const taskTitle = rebuildTitle(cleanedTitle, tags);
        const updates = {
          title: taskTitle,
          notes: normalized.notes ?? existing.notes,
          priority: priority ?? existing.priority,
          ...(projectId !== undefined ? { projectId } : {}),
          ...(normalized.source_entity_kind ? { source_entity_kind: normalized.source_entity_kind } : {}),
        };

        if (tasks.find(t => t.id === existing.id)) {
          setTasks(prev => prev.map(t => t.id === existing.id ? { ...t, ...updates } : t));
        } else if (unscheduledTasks.find(t => t.id === existing.id)) {
          setUnscheduledTasks(prev => prev.map(t => t.id === existing.id ? { ...t, ...updates } : t));
        } else {
          setRecurringTasks(prev => prev.map(t => t.id === existing.id ? { ...t, ...updates } : t));
        }

        return ok({ task_id: existing.id, warning: 'Updated existing task' });
      }

      // Skeleton: no setters — return normalized result with warning.
      const warning = `Task already exists; will update (id: ${existing.id})`;
      return ok({ warning, _normalized: normalized, _intentKey: intentKey });
    }
  }

  // Skeleton mode: no setters provided, return normalized result only.
  if (!setTasks && !setUnscheduledTasks && !setRecurringTasks) {
    return ok({ warning: '', _normalized: normalized, _intentKey: intentKey });
  }

  // Execute: create a new task.
  // Use a deterministic ID so two devices creating from the same source produce
  // the same task ID — the sync engine then merges them as one rather than
  // keeping both copies.
  // Priority: intentKey (source_app+entity+due triple) > event_id > random.
  // intentKey covers the case where two devices independently emit a create for
  // the same chore; event_id covers unassigned intents received by multiple devices.
  const taskId = intentKey
    ? await deterministicTaskId(intentKey)
    : eventId
      ? await deterministicTaskId(eventId)
      : crypto.randomUUID();

  // Re-delivery guards: transports can re-present old create events (a file
  // transport whose files outlive the local cursor, a wiped cursor after a
  // reinstall/restore). The incomplete-match branch above upgrades live
  // copies; here we make the create a NO-OP instead of a resurrection when:
  //   (a) the same intentKey already exists COMPLETED in either list — the
  //       completion synced through another channel and must stand;
  //   (b) the deterministic id already exists anywhere (cross-list — e.g. the
  //       task was created unscheduled and later scheduled) or is tombstoned
  //       (completed copy deleted or aged past the retention window).
  if (intentKey) {
    const completedExisting =
      tasks.find(t => t._intentKey === intentKey && t.completed) ||
      unscheduledTasks.find(t => t._intentKey === intentKey && t.completed);
    if (completedExisting) {
      return ok({ task_id: completedExisting.id, warning: 'Task already completed; ignored re-delivered create' });
    }
  }
  // A task in the recycle bin is neither live nor tombstoned (the tombstone
  // is written when the bin is emptied), so it counts as existing here: a
  // re-delivered create must not bring back what the user binned.
  const idExists =
    tasks.some(t => t.id === taskId) ||
    unscheduledTasks.some(t => t.id === taskId) ||
    recurringTasks.some(t => t.id === taskId) ||
    recycleBin.some(t => t && t.id === taskId);
  const isTombstoned = (() => {
    if (deletedTaskIds) return !!deletedTaskIds[taskId];
    try {
      return !!JSON.parse(localStorage.getItem('day-planner-deleted-task-ids') || '{}')[taskId];
    } catch { return false; }
  })();
  if (idExists || isTombstoned) {
    return ok({ task_id: taskId, warning: 'Task already exists or was deleted; ignored re-delivered create' });
  }

  const projectId = resolveProjectId(normalized.project, projects);
  const taskTitle = rebuildTitle(cleanedTitle, tags);

  const baseTask = {
    id: taskId,
    title: taskTitle,
    duration: normalized.duration ?? 30,
    color: DEFAULT_TASK_COLOR,
    completed: false,
    notes: normalized.notes ?? '',
    subtasks: [],
    ...(intentKey || eventId ? { transitionId: intentKey ?? eventId } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    ...(normalized.source_app ? { source_app: normalized.source_app } : {}),
    ...(normalized.source_entity_id ? { source_entity_id: normalized.source_entity_id } : {}),
    ...(normalized.source_entity_kind ? { source_entity_kind: normalized.source_entity_kind } : {}),
    ...(intentKey ? { _intentKey: intentKey } : {}),
    ...(raw.assigned_user_ids?.length ? { assignedUserSyncIds: raw.assigned_user_ids } : {}),
    // When the intent was emitted, so every device's copy carries one stamp
    // and none outranks what the user did to the task since (intentWriteStamp).
    // Without one the save pass stamps it now, as before.
    ...(stamp ? { lastModified: stamp } : {}),
  };

  if (recurring) {
    const scheduled = parseDue(due, allDay);
    const startDate = scheduled?.date ?? new Date().toISOString().slice(0, 10);
    const newRecurring = {
      ...baseTask,
      startTime: scheduled && !scheduled.isAllDay ? scheduled.startTime : '00:00',
      isAllDay: allDay ?? true,
      recurrence: freqToRecurrence(recurring, startDate),
      completedDates: [],
      exceptions: {},
      lastModified: stamp ?? new Date().toISOString(),
    };
    setRecurringTasks(prev => prev.some(t => t.id === taskId) ? prev : [...prev, newRecurring]);
  } else if (due) {
    const scheduled = parseDue(due, allDay);
    const newTask = { ...baseTask, date: scheduled.date, startTime: scheduled.startTime, isAllDay: scheduled.isAllDay };
    setTasks(prev => prev.some(t => t.id === taskId) ? prev : [...prev, newTask]);
  } else {
    const newTask = { ...baseTask, priority: priority ?? 0, ...(normalized.deadline ? { deadline: normalized.deadline } : {}) };
    setUnscheduledTasks(prev => prev.some(t => t.id === taskId) ? prev : [...prev, newTask]);
  }

  return ok({ task_id: taskId });
}

function handleComplete(payload, context) {
  const v = validate(CompleteSchema, payload);
  if (!v.ok) return fail(v.error);

  const { title: searchTitle, completed_at } = v.data;
  const { tasks = [], unscheduledTasks = [], setTasks, setUnscheduledTasks } = context;

  // Skeleton mode: no setters provided.
  if (!setTasks && !setUnscheduledTasks) {
    return ok({ _normalized: v.data });
  }

  // Collect all incomplete tasks, tagging each with which list it came from.
  const candidates = [
    ...tasks.map(t => ({ ...t, _list: 'tasks' })),
    ...unscheduledTasks.map(t => ({ ...t, _list: 'unscheduled' })),
  ].filter(t => !t.completed);

  const norm = s => s.toLowerCase().trim();
  const needle = norm(searchTitle);

  // Exact match first, then partial.
  let matches = candidates.filter(t => norm(t.title) === needle);
  if (!matches.length) {
    matches = candidates.filter(t => norm(t.title).includes(needle));
  }

  if (!matches.length) {
    return fail('no matching task');
  }

  let warning = '';
  let target = matches[0];

  if (matches.length > 1) {
    // Soonest-due tiebreak: scheduled date, then deadline, then no-date (sorts last).
    const dueOf = t => t.date || t.deadline || null;
    matches.sort((a, b) => {
      const da = dueOf(a), db = dueOf(b);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return da < db ? -1 : da > db ? 1 : 0;
    });
    target = matches[0];
    warning = `${matches.length} tasks matched "${searchTitle}"; completed soonest-due (${target.date || target.deadline || 'no date'})`;
  }

  const completedAt = completed_at || new Date().toISOString();
  const patch = { completed: true, completedAt };

  if (target._list === 'tasks') {
    setTasks(prev => prev.map(t => t.id === target.id ? { ...t, ...patch } : t));
  } else {
    setUnscheduledTasks(prev => prev.map(t => t.id === target.id ? { ...t, ...patch } : t));
  }

  return ok({ task_id: target.id, warning });
}

function handleOpen(payload, context) {
  const v = validate(OpenSchema, payload);
  if (!v.ok) return fail(v.error);

  const requested = v.data.tab;
  const tab = Object.values(TABS).includes(requested) ? requested : TABS.GLANCE;

  // navigate(tab) is provided by the transport layer; it handles device-specific
  // routing (mobileActiveTab vs tabletActiveTab) and the goals-enabled fallback.
  context.navigate?.(tab);

  return ok({ _normalized: { tab } });
}

function handleQuery(payload, context) {
  const v = validate(QuerySchema, payload);
  if (!v.ok) return fail(v.error);

  const { tasks = [], unscheduledTasks = [], now = new Date() } = context;

  const todayStr = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');

  const weekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 6);
  const weekEndStr = [
    weekEnd.getFullYear(),
    String(weekEnd.getMonth() + 1).padStart(2, '0'),
    String(weekEnd.getDate()).padStart(2, '0'),
  ].join('-');

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const toMinutes = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

  const activeTasks = tasks.filter(t => !t._native && !t.archived && !t.completed);
  const activeInbox = unscheduledTasks.filter(t => !t._native && !t.archived && !t.completed);

  const countToday = activeTasks.filter(t => t.date === todayStr).length;
  // Overdue from a task's REAL end (#2278): last night's 23:00 task of two
  // hours is still running at 00:30, and is overdue from 01:00.
  const countOverdue = activeTasks.filter(t =>
    t.date && t.date < todayStr && hasTaskEnded(t, { todayStr, nowMinutes })).length;
  const countWeek = activeTasks.filter(t => t.date >= todayStr && t.date <= weekEndStr).length;
  const countTotal = activeTasks.length + activeInbox.length;
  const countInbox = activeInbox.length;

  const todayTimed = activeTasks.filter(t => t.date === todayStr && !t.isAllDay && t.startTime);

  let inProgressTitle = '';
  let inProgressEnd = '';
  let inProgressRemainingMin = 0;

  // Last night's task still running after midnight (#2278) is in progress
  // first: it started before anything today did.
  const yesterdayStr = shiftDateStr(todayStr, -1);
  const overnight = activeTasks.find(t => t.date === yesterdayStr && nowMinutes < overnightSpillMinutes(t));
  if (overnight) {
    const end = overnightSpillMinutes(overnight);
    inProgressTitle = overnight.title;
    inProgressEnd = `${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
    inProgressRemainingMin = end - nowMinutes;
  }

  for (const t of overnight ? [] : todayTimed) {
    const start = toMinutes(t.startTime);
    const end = start + (t.duration ?? 30);
    if (nowMinutes >= start && nowMinutes < end) {
      const endH = Math.floor(end / 60) % 24;
      const endM = end % 60;
      inProgressTitle = t.title;
      inProgressEnd = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
      inProgressRemainingMin = end - nowMinutes;
      break;
    }
  }

  const nextTask = todayTimed
    .filter(t => toMinutes(t.startTime) > nowMinutes)
    .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime))[0] ?? null;

  return ok({
    [QUERY_RETURN_VARS.COUNT_TODAY]: countToday,
    [QUERY_RETURN_VARS.COUNT_OVERDUE]: countOverdue,
    [QUERY_RETURN_VARS.COUNT_WEEK]: countWeek,
    [QUERY_RETURN_VARS.COUNT_TOTAL]: countTotal,
    [QUERY_RETURN_VARS.COUNT_INBOX]: countInbox,
    [QUERY_RETURN_VARS.IN_PROGRESS_TITLE]: inProgressTitle,
    [QUERY_RETURN_VARS.IN_PROGRESS_END]: inProgressEnd,
    [QUERY_RETURN_VARS.IN_PROGRESS_REMAINING_MIN]: inProgressRemainingMin,
    [QUERY_RETURN_VARS.NEXT_TITLE]: nextTask?.title ?? '',
    [QUERY_RETURN_VARS.NEXT_TIME]: nextTask?.startTime ?? '',
  });
}

/**
 * Core intent handler. Validates, normalizes, and checks idempotency.
 * Executes state changes when setters are provided in context.
 *
 * @param {string} action - One of the ACTIONS constants
 * @param {object} payload - Raw payload from the transport layer
 * @param {object} context - { tasks?, unscheduledTasks?, recurringTasks?, projects?,
 *                             setTasks?, setUnscheduledTasks?, setRecurringTasks? }
 * @returns {Promise<object>} Result: { success, task_id, error, warning, ...queryVars? }
 */
export async function handleIntent(action, payload, context = {}) {
  switch (action) {
    case ACTIONS.CREATE:
      return handleCreate(payload, context);
    case ACTIONS.COMPLETE:
      return handleComplete(payload, context);
    case ACTIONS.NOTIFY:
      return handleNotify(payload, context);
    case ACTIONS.OPEN:
      return handleOpen(payload, context);
    case ACTIONS.QUERY:
      return handleQuery(payload, context);
    default:
      return fail(`Unknown action: ${action}`);
  }
}
