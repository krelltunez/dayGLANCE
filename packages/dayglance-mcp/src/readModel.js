// Pure read models for the MCP tool surface (docs/mcp-server-spec.md §5.1),
// following the trayFetchGate.js precedent from PR #1302: the React-coupled
// part (the app's src/hooks/useMcpBridge.js) stays a thin subscription, and
// every decision that matters lives here, dependency-free and unit-tested.
// Formerly the app's src/utils/mcpReadModel.js; in this package so the desktop
// app and a GLANCEvault-client host answer the same tools through the same
// code (#2280).
//
// READ SOURCE: these functions take the state buildMcpReadState
// (readState.js) assembles. In the app that is LIVE React state — what the
// user sees in the main window right now — never localStorage. That is
// deliberate: _native device-calendar events are never persisted
// (useDataPersistence.js filters them out of every write), so a localStorage
// read could never include them, and everything else would lag state by one
// commit for no benefit. A host hands it its own reassembled copy.
//
// _native events (spec §5.1, revision 4): flagged with the distinct type
// 'device_calendar_event' plus read_only: true in ALL output, and included
// only when the caller (the Electron main process, which owns the consent
// tier) asks for them via include_native. The tier decision never lives here.

import {
  calculateGoalProgress,
  calculateProjectProgress,
  notBucketed,
  BUCKET_LIST_IDS,
  DEFAULT_BUCKET_CONFIG,
  buildRoutineBlocks,
  noteLinkOf,
  continuationsFromPreviousDay,
  shiftDateStr,
  sortProjectInbox,
  TASK_SORT_DEADLINE,
  blockEnergySource,
  colorNameOf,
  getProjectColor,
} from '@glance-apps/agenda-core';
import { buildFrames } from './frames.js';
import { expandRecurringForDate, isEventSkipped, rowsForDate } from './dayRows.js';
import { missedReader } from './missed.js';
import { recurrenceToWire } from './repeat.js';
import { wireStamp } from './wireStamp.js';
import { wirePlanHistory } from './planHistory.js';
import { blockEnd } from './blockEnd.js';
import { buildHabits } from './habits.js';
import { buildWishes, wishOfGoal, wishesOf } from './wishes.js';
import { buildJoboDay, buildJoboTimeSummary } from './jobo.js';
import { energyScoreOn } from './energyScore.js';

export { expandRecurringForDate };

/**
 * Subtasks on the wire (2026-10-04): the task's own checklist, in order,
 * omitted when the task has none so unchanged consumers see no new key.
 */
export function wireSubtasks(task) {
  const list = Array.isArray(task?.subtasks) ? task.subtasks : [];
  if (list.length === 0) return undefined;
  return list.filter((st) => st && typeof st.id !== 'undefined').map((st) => ({
    id: String(st.id), title: st.title ?? '', completed: !!st.completed,
  }));
}

/** A goal's or project's linked Obsidian note, when it has one. */
function wireNote(entity) {
  const link = noteLinkOf(entity);
  if (!link) return undefined;
  return { path: link.path, name: link.name, missing: link.missing };
}

/**
 * Where a task came from, when another GLANCE app created it (a lastGLANCE
 * chore sent here, a reach-out to a person): { app, id }, the app's short name
 * ("lastglance") and the id there. Such a task reports its completion,
 * reopening, rescheduling and deletion back to that app (useNotifyEmitter's
 * shouldEmit: source_app and source_entity_id), so a reader can see that
 * completing it here is completing it there too. Undefined otherwise.
 *
 * `kind` says what the item is, where dayGLANCE knows it: the kind the create
 * carried (`source_entity_kind`: "chore", "person" or "date"; lastGLANCE sends
 * it once every dayGLANCE that receives its intents accepts it, protocol
 * feature create.source_entity_kind), else "date" where the id itself shows
 * it (a lastGLANCE birthday or date is `<date id>:<year>`). A task created
 * before the kind was sent, from a chore or a person, has none:
 * lastglance_resolve_link answers for any id.
 */
const LASTGLANCE_DATE_ID = /^[^:]+:\d{4}$/;
const LINK_KINDS = new Set(['chore', 'person', 'date']);

export function wireLink(t) {
  if (!t?.source_app || !t?.source_entity_id) return undefined;
  const app = String(t.source_app).replace(/^app\./, '');
  const id = String(t.source_entity_id);
  const kind = LINK_KINDS.has(t.source_entity_kind)
    ? t.source_entity_kind
    : app === 'lastglance' && LASTGLANCE_DATE_ID.test(id) ? 'date' : undefined;
  return kind ? { app, id, kind } : { app, id };
}

/**
 * The energy in effect and where it came from (#2613), as the app's card
 * marks it and its summary strip counts it (agenda-core energy.js):
 * `energy` 'effort' or 'restore'; `energy_source` 'set' (the user's or a
 * write's own value, or the project's New task default), 'title' (a restore
 * word or phrase in the title) or 'default' (effort, the fallback). Only
 * 'set' is stored on the task; a write's clear_fields "energy" removes it.
 */
export function wireEnergy(task) {
  const { energy, source } = blockEnergySource(task);
  return { energy, energy_source: source };
}

/**
 * Inbox-item wire shape, shared by the inbox read and the write responses.
 * `timeZone` (an IANA name) is the zone created_at and completed_at are
 * reported in; omitted, they are on this machine's clock, as the app reports
 * them. A host on a server passes the user's.
 */
export function inboxItem(t, { timeZone } = {}) {
  const item = {
    id: t.id,
    type: 'task',
    title: t.title ?? '',
    priority: typeof t.priority === 'number' ? t.priority : 0,
    completed: !!t.completed,
  };
  // When it was created and completed (#2135), null when not known: tasks
  // from before createdAt existed have none, and an open task no completion.
  item.created_at = wireStamp(t.createdAt, timeZone);
  item.completed_at = t.completed ? wireStamp(t.completedAt, timeZone) : null;
  // Its plan history (original_plan, deferrals, plan_trail), each omitted
  // when there is nothing to tell (planHistory.js). An inbox task keeps the
  // history it gathered while it was scheduled.
  Object.assign(item, wirePlanHistory(t, timeZone));
  if (t.deadline) item.deadline = t.deadline;
  if (t.projectId) item.project_id = t.projectId;
  if (t.notes) item.notes = t.notes;
  // The duration scheduling will default to (applyScheduleTask), so a reader
  // can plan a slot before it schedules.
  if (typeof t.duration === 'number') item.duration_minutes = t.duration;
  // The energy it will count as once scheduled (wireEnergy).
  Object.assign(item, wireEnergy(t));
  if (t.assignedUserSyncIds?.length) item.assignee_id = t.assignedUserSyncIds[0];
  const link = wireLink(t);
  if (link) item.link = link;
  const subtasks = wireSubtasks(t);
  if (subtasks) item.subtasks = subtasks;
  return item;
}

/**
 * The day's note (2026-10-04), read-only: the app's own record for the date,
 * which the Obsidian sync fills from the vault's daily note where one is
 * connected, so what the app shows is what this returns. Null when the date
 * has no note, an empty one, or a deleted one.
 */
export function dailyNoteFor(state, date) {
  const note = state.dailyNotes?.[date];
  if (!note || note.deleted || typeof note.text !== 'string' || !note.text.trim()) return null;
  return { text: note.text, ...(note.lastModified ? { last_modified: note.lastModified } : {}) };
}

/**
 * The Bucket List (someday/maybe): the two lists with the user's headings and
 * their open and completed items, archived ones left out as the modal leaves
 * them out. Items are inbox-shaped minus priority and deadline, which
 * demotion strips, plus bucket_id.
 */
export function buildBucketList(state) {
  const { unscheduledTasks = [], isVisibleForUser = () => true } = state;
  const headings = { ...DEFAULT_BUCKET_CONFIG.headings, ...(state.bucketConfig?.headings ?? {}) };
  return {
    lists: BUCKET_LIST_IDS.map((id) => ({
      id,
      heading: headings[id] ?? id,
      items: unscheduledTasks
        .filter((t) => t && t.bucketId === id && !t.archived && isVisibleForUser(t))
        .map((t) => {
          // Nor an energy: a Bucket List idea is not a block yet (#2613).
          const { priority: _p, deadline: _d, energy: _e, energy_source: _es, ...item } = inboxItem(t, { timeZone: state.timeZone });
          return { ...item, bucket_id: id };
        }),
    })),
  };
}

/**
 * The §5.1 distinct type flag. 'device_calendar_event' marks data that came
 * from the user's device calendar (EventKit) rather than from dayGLANCE, so
 * neither the model nor a human reading a transcript can confuse the two.
 */
export function blockType(task) {
  if (task._native) return 'device_calendar_event';
  if (isImportedEvent(task)) return 'calendar_event';
  if (task.isRecurring) return 'recurring_task';
  return 'task';
}

/**
 * An event imported from an ICS or CalDAV calendar feed (2026-10-04): not a
 * dayGLANCE task, and not movable even in the app (useDragDrop refuses the
 * drag). A CalDAV task-calendar task is a task with a calendar behind it and
 * stays type 'task' with `source: 'caldav_tasks'`.
 */
export function isImportedEvent(task) {
  return !!task?.imported && !task.nativeEventId && !task.isTaskCalendar;
}

/**
 * One scheduled block in tool output. Field names are snake_case wire names.
 * `timeZone` as for inboxItem.
 */
export function toBlock(task, { timeZone } = {}) {
  const type = blockType(task);
  const block = {
    id: task.id,
    type,
    title: task.title ?? '',
    date: task.date ?? null,
    start_time: task.isAllDay ? null : (task.startTime ?? null), // local wall-clock HH:MM (§5.3)
    duration_minutes: typeof task.duration === 'number' ? task.duration : null,
    all_day: !!task.isAllDay,
    completed: !!task.completed,
  };
  // Its energy (wireEnergy, #2613). On every block, as the app derives one for
  // every block; the summary strip counts the timed ones. Only a task's and a
  // series' can be set: an event's comes from its title.
  Object.assign(block, wireEnergy(task));
  // Its planned end, which may be on the next date (blockEnd.js, #2429).
  Object.assign(block, blockEnd(block));
  if (task.projectId) block.project_id = task.projectId;
  // When a task was created and completed (#2135), as on inbox items. Not on
  // events or routines: they are not tasks dayGLANCE created or completes.
  if (type === 'task' || type === 'recurring_task') {
    block.created_at = wireStamp(task.createdAt, timeZone);
    block.completed_at = task.completed ? wireStamp(task.completedAt, timeZone) : null;
    // And its plan history, on the same terms (planHistory.js). Not on
    // events: a feed or the device calendar moves those, and the app keeps
    // no history for them. A recurring occurrence carries none in practice:
    // the app records it on one-off tasks, and an occurrence's moves are
    // exceptions on its series (expandRecurringForDate copies no history).
    Object.assign(block, wirePlanHistory(task, timeZone));
  }
  // Notes and subtasks ride the block too (2026-10-04): the inbox shape has
  // carried notes since Phase 2, and a scheduled task's notes are no less
  // the task's. Neither is a device event's.
  if (type !== 'device_calendar_event') {
    if (task.notes) block.notes = task.notes;
    const subtasks = wireSubtasks(task);
    if (subtasks) block.subtasks = subtasks;
  }
  // Whose task it is, when assigned (multi-user). The write responses have
  // always said; the reads now say too.
  if (task.assignedUserSyncIds?.length) block.assignee_id = task.assignedUserSyncIds[0];
  if (task.isTaskCalendar) block.source = 'caldav_tasks';
  // A task another GLANCE app created (a lastGLANCE chore): completing it here
  // is reported back there (wireLink).
  const link = wireLink(task);
  if (link) block.link = link;
  // A recurring occurrence says which series it belongs to and how it repeats
  // (#2066), in the shape dayglance_update_recurring_task accepts back.
  if (type === 'recurring_task' && task.recurrence) {
    block.series_id = String(task.recurringTemplateId);
    block.repeat = recurrenceToWire(task.recurrence);
    block.series_start_date = task.recurrence.startDate ?? null;
  }
  // Device calendar events cannot be modified through dayGLANCE (EventKit
  // read access only) — carried on every item, not just in tool descriptions.
  // An imported calendar event is read-only the same way: the feed owns it.
  if (type === 'device_calendar_event' || type === 'calendar_event') block.read_only = true;
  return block;
}

/**
 * A task from the previous date that runs past midnight, as a block on this
 * date (#2278): the same task (same id, type and fields), placed at 00:00 for
 * the minutes it still runs, and marked `continues_from: <the date it
 * started>`. It occupies that time like any block. The task is the previous
 * date's: its own block there is unchanged and carries the full duration, and
 * a write targets it by its id as usual.
 */
export function continuationBlock(continuation, date, { timeZone } = {}) {
  return {
    ...toBlock(continuation.task, { timeZone }),
    date,
    start_time: '00:00',
    duration_minutes: continuation.minutes,
    continues_from: continuation.fromDate,
    // end_date and end_time are the task's own, from toBlock: the part after
    // midnight ends where the whole task ends.
  };
}

/**
 * The blocks for one local calendar date: concrete tasks on that date,
 * recurring instances expanded for it, and (when include_native) device
 * calendar events. Sorted all-day first, then by wall-clock start. A task
 * from the previous date that runs past midnight leads the timed blocks as a
 * continuation (continuationBlock). An event the user marked as skipped
 * (#2554) carries `skipped: true`, on its continuation too; the field is
 * omitted on every other block.
 *
 * `missed` lists the tasks planned for the date that were missed (missed.js),
 * beside the blocks and not among them: their time is free. `missedOn` lets a
 * read of several days walk the records once.
 */
export function buildDayBlocks(state, params, missedOn = missedReader(state)) {
  const { date, include_native: includeNative = false } = params;

  const { concrete, recurring } = rowsForDate(state, date, includeNative);
  const prev = rowsForDate(state, shiftDateStr(date, -1), includeNative);
  const skippedMark = (t) => (isEventSkipped(state, t) ? { skipped: true } : {});
  const continuations = continuationsFromPreviousDay([...prev.concrete, ...prev.recurring])
    .map((c) => ({ ...continuationBlock(c, date, { timeZone: state.timeZone }), ...skippedMark(c.task) }));

  // Routines are already block-shaped and already owner-scoped (the renderer
  // passes the filtered list, since isVisibleForUser cannot judge them), so
  // they join AFTER the map rather than going through toBlock, which reads
  // .title and .date and would silently type them as plain tasks.
  //
  // Not gated on include_native: a routine is dayGLANCE data the user created,
  // not device calendar data, so it rides the base read consent tier (§6.3).
  const routines = buildRoutineBlocks(state, date).map((r) => ({ ...r, ...blockEnd(r) }));

  const toMinutes = (hhmm) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : Number.MAX_SAFE_INTEGER;
  };
  const blocks = continuations.concat([...concrete, ...recurring].map((t) => ({ ...toBlock(t, { timeZone: state.timeZone }), ...skippedMark(t) }))).concat(routines).sort((a, b) => {
    if (a.all_day !== b.all_day) return a.all_day ? -1 : 1;
    return toMinutes(a.start_time) - toMinutes(b.start_time);
  });

  // Frames ride ALONGSIDE blocks, not inside them. A block is a thing on the
  // day; a frame is a window the user set aside, and the useful part of it is
  // what is still empty. Putting frames in `blocks` would make every existing
  // caller that iterates blocks start seeing windows as if they were work.
  const frames = buildFrames(state, date, { includeNative });
  return { blocks, frames, missed: missedOn(date), daily_note: dailyNoteFor(state, date), energy_score: energyScoreOn(state, date) };
}

/**
 * The 7 local calendar dates of the week containing `dateStr`, starting on the
 * user's weekStartDay setting (App.jsx: 0=Sunday, 1=Monday, any 0-6). Pure
 * y/m/d arithmetic via a local Date at noon — noon so no DST transition can
 * shift the calendar date when adding days.
 *
 * This is the STRICT calendar week (the week containing today), deliberately
 * ignoring the weekViewMode='rolling' display preference: a rolling 7-day
 * strip anchored at today is a view of the NEXT seven days, not "the current
 * week", which is what the dayglance://schedule/week/current URI names.
 */
export function weekDatesFor(dateStr, weekStartDay) {
  const start = Number.isInteger(weekStartDay) && weekStartDay >= 0 && weekStartDay <= 6 ? weekStartDay : 0;
  const [y, m, d] = dateStr.split('-').map(Number);
  const base = new Date(y, m - 1, d, 12, 0, 0);
  const diff = (base.getDay() - start + 7) % 7;
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(y, m - 1, d - diff + i, 12, 0, 0);
    const p = (n) => String(n).padStart(2, '0');
    return `${day.getFullYear()}-${p(day.getMonth() + 1)}-${p(day.getDate())}`;
  });
}

/** The week resource payload: the day model repeated across the strict week. */
export function buildWeek(state, params) {
  const { date, include_native: includeNative = false } = params;
  const weekStartDay = Number.isInteger(state.weekStartDay) ? state.weekStartDay : 0;
  const missedOn = missedReader(state);
  const days = weekDatesFor(date, weekStartDay).map((dayDate) => ({
    date: dayDate,
    ...buildDayBlocks(state, { date: dayDate, include_native: includeNative }, missedOn),
  }));
  return { week_start_day: weekStartDay, days };
}

/** The unscheduled inbox, unpaginated — the main process owns paging (§5.1). */
export function buildUnscheduledItems(state, filter = {}) {
  const { unscheduledTasks = [], projects = [], isVisibleForUser = () => true } = state;
  // Filter selection over structural fields, resolved by the main process
  // (inboxFilter.js, in the tool layer) and applied HERE, before the array crosses
  // IPC to paginate — so total/truncated/next_cursor are computed against
  // the filtered set by construction, never by post-filtering a page. The
  // predicates are the app's own Inbox (utils/inboxFilter.js): 'standalone'
  // is a task with no project it can be listed under, with completion a
  // separate axis.
  const { scope = 'all', includeCompleted = true, includeArchived = false } = filter;
  // What the app's Inbox hides by default is hidden here too (2026-11-27):
  // an archived task, and a task in an archived project. A task whose project
  // this state does not hold is not a project task (it has no project to be
  // listed under) and is flagged project_missing; judged only when there are
  // projects at all, as the app judges it (utils/inboxFilter.js).
  const projectById = new Map((projects ?? []).filter(Boolean).map((p) => [String(p.id), p]));
  const missing = (t) => projectById.size > 0 && !!t.projectId && !projectById.has(String(t.projectId));
  const inArchivedProject = (t) => !!t.projectId && projectById.get(String(t.projectId))?.status === 'archived';
  const attached = (t) => !!t.projectId && !missing(t);
  return {
    // Bucket List items never appear in Inbox output — the unconditional
    // exclusion bucketList.js (agenda-core) documents for EVERY consumer feeding
    // inbox lists or counts. This was the one consumer that missed the
    // invariant (bucket items leaked into MCP results). Unconditional by
    // design: not a scope value, not behind an argument — a caller wanting
    // bucket items needs a separate tool, so this list stays one thing.
    items: unscheduledTasks
      .filter(notBucketed)
      .filter(isVisibleForUser)
      .filter((t) => includeArchived || (!t.archived && !inArchivedProject(t)))
      .filter((t) => (scope === 'standalone' ? !attached(t) : scope === 'project' ? attached(t) : true))
      .filter((t) => includeCompleted || !t.completed)
      .map((t) => {
        const item = inboxItem(t, { timeZone: state.timeZone });
        if (missing(t)) item.project_missing = true;
        if (t.archived) item.archived = true;
        if (inArchivedProject(t)) item.project_archived = true;
        return item;
      }),
  };
}

/**
 * The rows project and goal progress are measured over: the user's visible
 * tasks, scheduled and not. Device calendar events are left out: they are not
 * completable dayGLANCE work and would dilute every percentage.
 */
function progressRows(state) {
  const { tasks = [], unscheduledTasks = [], isVisibleForUser = () => true } = state;
  return [...tasks, ...unscheduledTasks].filter(isVisibleForUser).filter((t) => !t._native);
}

/**
 * Of those rows, the ones a project's tasks_done and tasks_total count, the
 * same test calculateProjectProgress applies. buildProjectTasks lists exactly
 * this set, so a client can reconcile the counters task by task (#2393).
 */
const inProject = (projectId) => (t) => t.projectId === projectId && !t.archived;

/**
 * How a project orders its unscheduled tasks, on the wire (#2394): 'deadline'
 * (dated tasks first, soonest first, the rest as the user dragged them) or
 * 'manual' (the dragged order alone). Always present: it is a mode, and a
 * reader that never sees the key cannot know there is one to set.
 */
export const projectTaskOrder = (project) => (project?.taskSort === TASK_SORT_DEADLINE ? 'deadline' : 'manual');

/** The colour the app shows a project in (#2675), by name: its own, else its goal's, else the default. */
const projectColorName = (project, goals) =>
  colorNameOf(getProjectColor(project, project.goalId ? (goals ?? []).find((g) => g.id === project.goalId) : null));

/**
 * A project as the goal tree reports it (2026-10-04: the record's own fields
 * beside the progress). `description` is the record's notes box; for a
 * project linked to an Obsidian note the box lives in that note's opening
 * section and the record is empty, which `obsidian_note` tells the reader.
 */
export function projectItem(p, progressTasks = [], goals = []) {
  const projectTasks = progressTasks.filter(inProject(p.id));
  const progress = calculateProjectProgress(p.id, progressTasks);
  const item = {
    id: p.id,
    title: p.title,
    status: p.status,
    description: typeof p.description === 'string' ? p.description : '',
    // null, not 0, when the project has nothing to measure — a reader that
    // cannot tell those apart will report "no progress" on a project that is
    // simply not measurable in tasks.
    progress_percent: progress === null ? null : Math.round(progress * 100),
    tasks_done: projectTasks.filter((t) => t.completed).length,
    tasks_total: projectTasks.length,
    task_order: projectTaskOrder(p),
    color: projectColorName(p, goals),
  };
  if (p.goalId) item.goal_id = p.goalId;
  if (p.assignedUserSyncIds?.length) item.assignee_ids = [...p.assignedUserSyncIds];
  // The project's own target date (2026-10-21), the same field a goal carries
  // as target_date; omitted when unset so unchanged consumers see no new key.
  if (p.targetDate) item.target_date = p.targetDate;
  const note = wireNote(p);
  if (note) item.obsidian_note = note;
  return item;
}

/**
 * A goal as the goal tree reports it, without its projects. `wishes` is the
 * user's wishes (wishesOf), passed by a caller that lists many goals.
 */
export function goalItem(g, state, progressTasks = [], wishes = wishesOf(state)) {
  const item = {
    id: g.id,
    title: g.title,
    status: g.status,
    description: typeof g.description === 'string' ? g.description : '',
    start_date: g.startDate ?? null,
    target_date: g.targetDate ?? null,
    progress_percent: Math.round(calculateGoalProgress(g.id, state.projects ?? [], progressTasks) * 100),
  };
  if (g.areaId) {
    const area = (state.areas ?? []).find((a) => a && a.id === g.areaId);
    item.area_id = g.areaId;
    if (area) item.area_name = area.name ?? '';
  }
  if (g.assignedUserSyncIds?.length) item.assignee_ids = [...g.assignedUserSyncIds];
  // The wish the goal answers (#1686): its why, in the user's words. Only
  // with Aspire on, and only a wish this user holds.
  const wish = wishOfGoal(g, state, wishes);
  if (wish) Object.assign(item, wish);
  const note = wireNote(g);
  if (note) item.obsidian_note = note;
  return item;
}

/** The areas goals can belong to, for dayglance_list_areas and create/update goal. */
export function buildAreas(state) {
  return {
    areas: [...(state.areas ?? [])]
      .filter((a) => a && a.id !== undefined)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((a) => ({ id: a.id, name: a.name ?? '' })),
  };
}

/**
 * Goal and project progress (§5.1: needs scope arguments — unscoped it returns
 * either too little or an unbounded tree).
 *
 *  - goal_id: narrow to one goal; unknown id is a not_found the tool layer
 *    turns into a typed error.
 *  - window: 'active' (default) or 'all' — goal/project status filter.
 *
 * Progress math reuses the exact functions the UI uses (agenda-core's
 * progress.js), so MCP never reports numbers the window would not show.
 */
export function buildGoalProgress(state, params) {
  const {
    goals = [], projects = [],
    isVisibleForUser = () => true,
  } = state;
  const { goal_id: goalId, window: windowParam } = params ?? {};

  const scope = windowParam === undefined || windowParam === 'active' ? 'active'
    : windowParam === 'all' ? 'all'
      : null;
  if (scope === null) {
    return { notFound: false, invalid: `window must be 'active' or 'all', got ${JSON.stringify(windowParam)}` };
  }

  // 'active' is everything but archived and completed, as documented: an
  // on-hold project is open, and reports its status so the reader knows it
  // is paused.
  const inScope = (entity) => scope === 'all' || (entity.status !== 'archived' && entity.status !== 'completed');
  const progressTasks = progressRows(state);

  const visibleGoals = goals.filter((g) => isVisibleForUser(g) && inScope(g));
  const selected = goalId === undefined ? visibleGoals : visibleGoals.filter((g) => g.id === goalId);
  if (goalId !== undefined && selected.length === 0) {
    return { notFound: true, invalid: null };
  }

  const mapProject = (p) => projectItem(p, progressTasks, goals);
  const wishes = wishesOf(state);

  const result = selected.map((g) => ({
    ...goalItem(g, state, progressTasks, wishes),
    projects: projects
      .filter((p) => p.goalId === g.id && isVisibleForUser(p) && inScope(p))
      .map(mapProject),
  }));

  // Projects with no parent goal are real work the model should see when the
  // question is unscoped; under a goal_id they are out of scope by definition.
  const standalone = goalId === undefined
    ? projects.filter((p) => !p.goalId && isVisibleForUser(p) && inScope(p)).map(mapProject)
    : [];

  return { notFound: false, invalid: null, goals: result, standalone_projects: standalone };
}

/**
 * One project's tasks (#2392): the set its tasks_done and tasks_total count,
 * so with completed tasks included the list is as long as tasks_total. Before
 * this the only way to a project's scheduled tasks was one day read per date.
 *
 * Each item is in the shape the tool that already lists it uses, and says
 * where it sits in `placement`: 'scheduled' (a day block, with its date),
 * 'inbox' (an inbox item) or 'bucket_list' (a Bucket List item, with
 * bucket_id). Scheduled tasks come first, by date, all-day before timed, then
 * by start. The inbox group follows in the order the project's Planner lists
 * it (agenda-core's sortProjectInbox under the project's task_order: the
 * order the user dragged the tasks into, or deadlines first), completed ones
 * last. The Bucket List comes last, in its stored order, which is the order
 * dayglance_list_bucket_list returns. A recurring series is not listed, as it
 * is not counted: it has no end to enumerate, and its occurrences are in the
 * day reads.
 *
 * Unpaginated: the tool layer owns paging, as for the inbox (§5.1).
 */
export function buildProjectTasks(state, params) {
  const { project_id: projectId, include_completed: includeCompleted = true } = params ?? {};
  const { projects = [], tasks = [], unscheduledTasks = [], isVisibleForUser = () => true } = state;
  const project = projects.find((p) => p && p.id === projectId && isVisibleForUser(p));
  if (!project) return { notFound: true };

  const mine = (t) => t && isVisibleForUser(t) && !t._native && inProject(project.id)(t) && (includeCompleted || !t.completed);
  const stamp = { timeZone: state.timeZone };
  const minutes = (t) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.startTime ?? '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : Number.MAX_SAFE_INTEGER;
  };
  const scheduled = tasks.filter(mine)
    .map((t, i) => ({ t, i }))
    .sort((a, b) => String(a.t.date ?? '').localeCompare(String(b.t.date ?? ''))
      || (a.t.isAllDay ? 0 : 1) - (b.t.isAllDay ? 0 : 1)
      || (a.t.isAllDay ? 0 : minutes(a.t) - minutes(b.t))
      || a.i - b.i)
    .map(({ t }) => ({ ...toBlock(t, stamp), placement: 'scheduled' }));
  const unscheduled = unscheduledTasks.filter(mine);
  // The Planner's own two stable sorts: the project's order, then completed last.
  const inbox = sortProjectInbox(unscheduled.filter(notBucketed), project.taskSort)
    .sort((a, b) => (a.completed ? 1 : 0) - (b.completed ? 1 : 0))
    .map((t) => ({ ...inboxItem(t, stamp), placement: 'inbox' }));
  const bucket = unscheduled.filter((t) => !notBucketed(t)).map((t) => {
    // Bucket List items carry no priority or deadline (buildBucketList).
    const { priority: _p, deadline: _d, ...item } = inboxItem(t, stamp);
    return { ...item, bucket_id: t.bucketId, placement: 'bucket_list' };
  });

  return {
    notFound: false,
    project: { id: project.id, title: project.title, status: project.status, task_order: projectTaskOrder(project), color: projectColorName(project, state.goals) },
    items: [...scheduled, ...inbox, ...bucket],
  };
}

/**
 * The renderer-side dispatcher for main-process MCP requests. Every method
 * returns { ok: true, data } or { ok: false, error: { code, message } } —
 * the main process maps these onto §5.2 typed tool errors verbatim.
 *
 * 'ping' is the §3.3 health check: a crashed renderer cannot run this
 * function, so answering at all IS the health signal.
 */
/**
 * The multi-user roster for assignment (spec §5.1 list_users): ACTIVE members
 * only (soft-deleted rows keep their names for history but are not valid
 * assignees), each as { id, name } where id is the user's syncId — the value
 * assignedUserSyncIds actually matches on (with the same legacy id fallback
 * the UI's assignment badge uses). The roster stays renderer-side: the main
 * process gates the tool's existence on the multi-user flag but never holds
 * a copy of the user list.
 */
export function buildUsers(state) {
  return {
    users: (state.users ?? [])
      .filter((u) => !u.deleted)
      .map((u) => ({ id: u.syncId ?? u.id, name: u.name ?? '' })),
  };
}

export function handleMcpRequest(state, request) {
  const method = request?.method;
  const params = request?.params ?? {};
  switch (method) {
    case 'ping':
      return { ok: true, data: { pong: true } };
    case 'get_day':
      return { ok: true, data: buildDayBlocks(state, params) };
    case 'get_week':
      return { ok: true, data: buildWeek(state, params) };
    case 'list_unscheduled':
      return { ok: true, data: buildUnscheduledItems(state, params?.filter) };
    case 'list_users':
      return { ok: true, data: buildUsers(state) };
    case 'list_areas':
      return { ok: true, data: buildAreas(state) };
    case 'list_bucket_list':
      return { ok: true, data: buildBucketList(state) };
    case 'list_habits':
      return { ok: true, data: buildHabits(state, params) };
    case 'list_wishes':
      return { ok: true, data: buildWishes(state) };
    case 'jobo_day':
      return { ok: true, data: buildJoboDay(state, params) };
    case 'jobo_time_summary':
      return { ok: true, data: buildJoboTimeSummary(state, params) };
    case 'list_project_tasks': {
      const r = buildProjectTasks(state, params);
      if (r.notFound) return { ok: false, error: { code: 'not_found', message: `No project with id ${JSON.stringify(params.project_id)}` } };
      return { ok: true, data: { project: r.project, items: r.items } };
    }
    case 'goal_progress': {
      const r = buildGoalProgress(state, params);
      if (r.invalid) return { ok: false, error: { code: 'validation', message: r.invalid } };
      if (r.notFound) return { ok: false, error: { code: 'not_found', message: `No goal with id ${JSON.stringify(params.goal_id)}` } };
      return { ok: true, data: { goals: r.goals, standalone_projects: r.standalone_projects } };
    }
    default:
      return { ok: false, error: { code: 'validation', message: `Unknown method ${JSON.stringify(method)}` } };
  }
}
