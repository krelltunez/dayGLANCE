// The Phase 2 read tools (spec §5.1), registered onto a per-request McpServer
// instance by the server's factory: the desktop app's (electron/mcpServer.ts)
// and a GLANCEvault-client host's. Formerly electron/mcpReadTools.ts.
//
// §3.7 DISCIPLINE: this module holds no state. Everything the tools need
// arrives as `deps` — the bridge to the data, the clock, the timezone, and the
// device-calendar consent tier — owned at module scope by the host (the
// desktop app's main.ts) and closed over by the factory. Phase 5 swaps the
// tier's SOURCE (env var → settings) without touching anything in this file:
// `includeNativeEvents` is already a function, not a value.
//
// §5.2 ERRORS: every failure is a tool error (isError: true) with a JSON body
// carrying { error: { code, message } } the model can branch on. Codes used
// here: renderer_unavailable, not_found, validation, internal. An unavailable
// renderer is NEVER an empty result — an empty result set is indistinguishable
// from an empty day, and the model would confidently report a clear schedule.

import { z } from 'zod';
import {
  isValidLocalDate,
  localDateOf,
  dateEnvelope,
  paginate,
  DEFAULT_LIST_LIMIT,
  MAX_LIST_LIMIT,
} from '@glance-apps/mcp-host';
import { resolveInboxFilter } from './inboxFilter.js';
import { joboRange, JOBO_MAX_RANGE_DAYS } from './jobo.js';

/**
 * dayGLANCE's pagination cursor prefix ("dayGLANCE cursor, version 1"). Part
 * of the wire format: changing it invalidates every cursor a client holds.
 */
export const CURSOR_PREFIX = 'dgc1.';

// ReadToolDeps (types/index.d.ts):
//   bridge               the HostBridge the tools read through
//   now()                injectable clock, same idiom as electron/calendarCache.ts
//   timeZone()           the IANA timezone the server resolves, never
//                        inferred from the client (§5.3)
//   includeNativeEvents() device-calendar consent tier (§6.3)
//   multiUserEnabled()   multi-user mode, pushed from the app (per-device
//                        toggle). Gates the EXISTENCE of dayglance_list_users,
//                        evaluated at registration time, which is per request
//                        (§3.7 factory), so a toggle mid-session changes the
//                        schema on the client's next request.

const ok = (data) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
});

const toolError = (code, message) => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ error: { code, message } }) }],
});

/** Map a renderer bridge failure onto the §5.2 typed error, verbatim codes. */
const bridgeError = (r) => toolError(r.error.code, r.error.message);

// A task another GLANCE app created reports back to it (readModel.js,
// wireLink): said in every description that lists tasks, so a reader knows
// before it completes one in both apps.
const LINK_NOTE =
  'A task with link came from another GLANCE app (link.app, e.g. "lastglance"; link.id is the item there): ' +
  'completing, reopening or rescheduling it here is reported back to that app, so do not also do it there. ' +
  'For lastGLANCE, lastglance_resolve_link with link.id says whether it is a chore, a person or a date and returns ' +
  'it (then lastglance_get_chore or lastglance_get_person for the rest); link.kind (chore, person or date) is there when dayGLANCE knows it, and lastglance_resolve_link answers when it is absent.';

const NATIVE_NOTE =
  ' Items with type "device_calendar_event" are read-only device calendar events: ' +
  'dayGLANCE cannot modify, move, resize, or complete them. Items with type "calendar_event" ' +
  'are events imported from a calendar feed (ICS or CalDAV), read-only the same way; a task with ' +
  'source "caldav_tasks" comes from a CalDAV task calendar and cannot be edited or completed here. ' +
  'An event with skipped: true is one the user marked as skipped (they will not attend, or did not): ' +
  'it stays on the day, but treat its time as free, as each frame\'s available_slots already does. ' +
  'Blocks carry assignee_id when assigned (multi-user). ' + LINK_NOTE + ' The response also carries daily_note, the ' +
  "user's note for that day as dayGLANCE shows it (text and last_modified), or null; it is read-only over MCP. " +
  'It also carries energy_score: the user\'s capacity for effortful work that day, { value, source, set_at } with ' +
  'value from 0 (none) to 100 (most), or null, which is the usual case and means not set, never low. It is about ' +
  'the day and unrelated to a block\'s energy field; dayGLANCE itself does not schedule by it.';

// Same reasoning as NATIVE_NOTE: state the limit in the description so the
// model knows it before it spends a call finding out. A routine is occupied
// time, which is the part that matters when looking for a free slot.
// Frames are the answer to "where could this go", so the description has to
// say that available_slots is already net of everything: a caller that
// re-subtracts the blocks it can see would double-count, and one that ignores
// the buffer would propose times the app itself would not.
const FRAME_NOTE =
  ' The response also carries "frames": the time windows the user set aside for a kind of work ' +
  '(GTD frames), each with available_slots and available_minutes ALREADY NET of tasks, routines, ' +
  'and, for today, time that has already passed, with the frame\'s buffer applied. Do not subtract ' +
  'the blocks again. Each frame carries tag_affinity, the #tags that window is meant for: match your ' +
  'own candidate tasks against it, dayGLANCE does not filter anything for you. A frame with busy: true ' +
  'is time the user has given to something else, such as a job: it has no free slots, so do not propose ' +
  'work inside it, and schedule there only at a time the user asked for. Frames are read-only ' +
  'and are windows rather than work, so they are NOT in "blocks".';

const ROUTINE_NOTE =
  ' Items with type "routine" are dayGLANCE routine blocks. They OCCUPY the time they cover, ' +
  'exactly like a task, so treat them as busy when looking for a free slot. They are read-only ' +
  '(read_only: true): they cannot be moved, resized, completed, or edited over MCP, because ' +
  'routines are managed in the dayGLANCE routines dashboard. Routines exist only for the current ' +
  'day, so past and future dates never carry them.';

// A task that runs past midnight is the previous date's task (#2278); the
// next date reports the part after midnight so a caller does not take that
// time as free, and has to be told it is the same task, not a second one.
const CONTINUATION_NOTE =
  ' A block carrying continues_from (a YYYY-MM-DD) is the part of a task from that earlier date that ' +
  'runs past midnight: the SAME task, same id, shown from 00:00 for the minutes it still runs. It ' +
  'occupies that time, so treat it as busy, but it is not another task on this date: its own block, ' +
  'with its full duration, is on the date it started, and a write targets it by its id there.';

// What was missed (missed.js): beside the blocks, so a caller must be told both
// that the list is there and that it holds no time.
const MISSED_NOTE =
  ' missed lists the tasks planned for this day that were not done and that the user logged as missed or ' +
  'skipped, each with the plan it had, recurring, missed_at, and reason (the user\'s own words, or null). ' +
  'They are NOT in blocks and hold no time. A one-off task there is in the Recycle Bin, so no task tool ' +
  'finds it; for a recurring one task_id is the series. Read-only: a miss is logged and taken back in the app.';

// A task's plan history (planHistory.js): the fields answer "what keeps
// slipping?", and a model that does not know they exist, or reads deferrals
// as every move, answers it wrong. Omitted when empty, so their absence is
// stated too.
const PLAN_HISTORY_NOTE =
  ' Tasks that were rescheduled carry their plan history, each field omitted when there is nothing ' +
  'to tell: original_plan (date, start_time, duration_minutes as first planned, only when the plan ' +
  'has changed since; a task first planned all-day is { date, all_day: true, start_time: null } and ' +
  'counts as changed only once its day moves), deferrals (how many times the task slipped, meaning it ' +
  'was moved later after it had come due; moves made while planning ahead are not counted, nor are ' +
  'moves that make it earlier, nor is ' +
  'giving an all-day task a time on its own day), and plan_trail (the most recent slips, ' +
  'oldest first, at most 6, each with moved_at and where it moved the task to), with ' +
  'plan_trail_omitted counting the earlier slips the trail no longer lists.';

// A block's energy (#2613, wireEnergy): what the app's effort/restore balance
// counts it as, and whether that was set or only derived, so a caller can
// tell which blocks it would have to set to change the balance.
const ENERGY_NOTE =
  ' Blocks (not routines) and inbox items carry energy, "effort" or "restore", as the app counts them ' +
  'in the day\'s effort/restore balance (timed blocks only), and energy_source: "set" (stored on the ' +
  'task or its series), "title" (a restore word in the title, such as lunch, walk, nap or #health) or ' +
  '"default" (effort). Set it with energy on dayglance_update_task or, for a series, ' +
  'dayglance_update_recurring_task; "energy" in clear_fields removes it.';

/**
 * @param {import('@modelcontextprotocol/server').McpServer} server
 * @param {import('../types/index.js').ReadToolDeps} deps
 */
export function registerReadTools(server, deps) {
  const getDay = async (date) => {
    const r = await deps.bridge.request('get_day', {
      date,
      include_native: deps.includeNativeEvents(),
    });
    if (!r.ok) return bridgeError(r);
    return ok({ ...dateEnvelope(date, deps.timeZone()), ...r.data });
  };

  server.registerTool(
    'dayglance_get_today',
    {
      description:
        "Today's schedule from dayGLANCE. Resolves the current LOCAL calendar date on the " +
        'user\'s machine. Use this instead of guessing the date. Response echoes the resolved ' +
        'date and IANA timezone; times are local wall-clock HH:MM.' + NATIVE_NOTE + ROUTINE_NOTE + FRAME_NOTE + CONTINUATION_NOTE + MISSED_NOTE + PLAN_HISTORY_NOTE + ENERGY_NOTE,
    },
    async () => getDay(localDateOf(deps.now(), deps.timeZone())),
  );

  server.registerTool(
    'dayglance_get_day',
    {
      description:
        'The dayGLANCE schedule for one LOCAL calendar date (YYYY-MM-DD, no time component, ' +
        'no UTC, no offsets). Response echoes the resolved date and IANA timezone; times are ' +
        'local wall-clock HH:MM. For the current date, prefer dayglance_get_today.' + NATIVE_NOTE + ROUTINE_NOTE + FRAME_NOTE + CONTINUATION_NOTE + MISSED_NOTE + PLAN_HISTORY_NOTE + ENERGY_NOTE,
      inputSchema: z.object({
        date: z.string().describe('Local calendar date, strict YYYY-MM-DD. Not a timestamp.'),
      }),
    },
    async ({ date }) => {
      if (!isValidLocalDate(date)) {
        return toolError(
          'validation',
          `date must be a real local calendar date in strict YYYY-MM-DD form (no time, no timezone), got ${JSON.stringify(date)}`,
        );
      }
      return getDay(date);
    },
  );

  server.registerTool(
    'dayglance_list_unscheduled_tasks',
    {
      description:
        "The dayGLANCE inbox: tasks not yet scheduled onto a day. Paginated, default page " +
        `${DEFAULT_LIST_LIMIT}, max ${MAX_LIST_LIMIT}; when truncated is true, pass next_cursor ` +
        'back as cursor for the next page. Filters: scope "all" returns every unscheduled task ' +
        '(the default), "standalone" only tasks not attached to a project (what the app itself ' +
        'counts as the inbox), "project" only project-attached tasks; include_completed defaults ' +
        'to true, pass false for open tasks only. Archived tasks and tasks in an archived project ' +
        'are left out, as the app\'s inbox leaves them out; pass include_archived true to list ' +
        'them too, each marked archived or project_archived. A task whose project no longer ' +
        'exists counts as standalone and carries project_missing: true. total, truncated, and ' +
        'next_cursor always describe the FILTERED set. Bucket List (someday/maybe) items and ' +
        'tasks in the recycle bin are never returned by this tool; see dayglance_list_bucket_list. Items carry duration_minutes and, when assigned, ' +
        'assignee_id. A cursor is bound to the filters it was issued under: changing scope or ' +
        'include_completed mid-pagination is a validation error, so to change filters, restart ' +
        'with a fresh call and no cursor.' + PLAN_HISTORY_NOTE + ' An inbox task keeps the history ' +
        'it gathered while it was scheduled.' + ENERGY_NOTE + ' ' + LINK_NOTE,
      inputSchema: z.object({
        limit: z.number().int().optional().describe(`Page size, 1-${MAX_LIST_LIMIT}. Default ${DEFAULT_LIST_LIMIT}.`),
        cursor: z.string().optional().describe('Opaque cursor from a previous response\'s next_cursor.'),
        scope: z.enum(['all', 'standalone', 'project']).optional().describe(
          'Which inbox tasks to return. "all" (default): every unscheduled task. "standalone": tasks not ' +
          'attached to any project (what the app counts as the inbox). "project": only tasks attached to a project.'),
        include_completed: z.boolean().optional().describe(
          'Default true. Pass false to return only open tasks.'),
        include_archived: z.boolean().optional().describe(
          'Default false. Pass true to also return archived tasks and tasks in archived projects.'),
      }),
    },
    async ({ limit, cursor, scope, include_completed, include_archived }) => {
      // Resolve defaults BEFORE anything compares or encodes: the canonical
      // tuple is what the renderer applies and what the cursor carries, so
      // omitted-vs-explicit defaults can never mismatch across pages.
      const resolved = resolveInboxFilter({ scope, include_completed, include_archived });
      if (!resolved.ok) return toolError('validation', resolved.message);
      const { filter } = resolved;
      const r = await deps.bridge.request('list_unscheduled', {
        filter: { scope: filter.scope, includeCompleted: filter.includeCompleted, includeArchived: filter.includeArchived },
      });
      if (!r.ok) return bridgeError(r);
      const items = r.data.items ?? [];
      const page = paginate(items, { limit, cursor, filterKey: filter.key, cursorPrefix: CURSOR_PREFIX });
      if (!page.ok) return toolError('validation', page.reason);
      return ok({
        items: page.items,
        truncated: page.truncated,
        next_cursor: page.nextCursor,
        total: page.total,
        timezone: deps.timeZone(),
      });
    },
  );

  server.registerTool(
    'dayglance_list_project_tasks',
    {
      description:
        "One dayGLANCE project's tasks, wherever they sit: scheduled on any date (past or future), in the " +
        'inbox, or on the Bucket List. Use this instead of reading day after day to find a project\'s ' +
        'scheduled tasks. It lists exactly the tasks the project\'s tasks_done and tasks_total count in ' +
        'dayglance_get_goal_progress, so with completed tasks included, total equals tasks_total. Each item ' +
        'says where it is in placement: "scheduled" items are day blocks as dayglance_get_day returns them ' +
        '(date, start_time, duration_minutes, all_day), "inbox" items are as dayglance_list_unscheduled_tasks ' +
        'returns them, and "bucket_list" items are as dayglance_list_bucket_list returns them, with bucket_id. ' +
        'Order: scheduled first, by date then start time; then the inbox group in the order the project shows it ' +
        '(project.task_order: "manual" is the order the user dragged the tasks into, "deadline" is tasks with a ' +
        'deadline first, soonest first, then the rest in the manual order), completed ones last; then the Bucket ' +
        'List. task_order is set with dayglance_update_project. Not listed: ' +
        'subtasks as items (they ride their task), recurring series (their occurrences are in the day reads, ' +
        'and the counters do not count them), and tasks in the recycle bin. project_id comes from ' +
        `dayglance_get_goal_progress; an unknown id is not_found. Paginated, default page ${DEFAULT_LIST_LIMIT}, ` +
        `max ${MAX_LIST_LIMIT}; when truncated is true, pass next_cursor back as cursor for the next page. ` +
        'include_completed defaults to true, pass false for open tasks only. total, truncated and next_cursor ' +
        'describe the FILTERED set. A cursor is bound to the project and filter it was issued under: to change ' +
        'either, restart with a fresh call and no cursor.' + PLAN_HISTORY_NOTE + ENERGY_NOTE + ' ' + LINK_NOTE,
      inputSchema: z.object({
        project_id: z.string().describe('The project, by id from dayglance_get_goal_progress.'),
        include_completed: z.boolean().optional().describe('Default true. Pass false to return only open tasks.'),
        limit: z.number().int().optional().describe(`Page size, 1-${MAX_LIST_LIMIT}. Default ${DEFAULT_LIST_LIMIT}.`),
        cursor: z.string().optional().describe('Opaque cursor from a previous response\'s next_cursor.'),
      }),
    },
    async ({ project_id, include_completed, limit, cursor }) => {
      if (typeof project_id !== 'string' || !project_id.trim()) {
        return toolError('validation', `project_id must be a project id from dayglance_get_goal_progress, got ${JSON.stringify(project_id)}`);
      }
      // Resolved before it is compared or encoded, as for the inbox: an
      // omitted include_completed and an explicit true are the same filter.
      const includeCompleted = include_completed !== false;
      const r = await deps.bridge.request('list_project_tasks', { project_id, include_completed: includeCompleted });
      if (!r.ok) return bridgeError(r);
      const filterKey = `project=${encodeURIComponent(project_id)};completed=${includeCompleted ? '1' : '0'}`;
      const page = paginate(r.data.items ?? [], { limit, cursor, filterKey, cursorPrefix: CURSOR_PREFIX });
      if (!page.ok) return toolError('validation', page.reason);
      return ok({
        project: r.data.project,
        items: page.items,
        truncated: page.truncated,
        next_cursor: page.nextCursor,
        total: page.total,
        timezone: deps.timeZone(),
      });
    },
  );

  // Registered ONLY while multi-user mode is on: with it off there are no
  // assignees to enumerate and create_task has no assignee_id argument, so
  // the tool would only invite confusion. The roster itself stays in the
  // renderer (read over the bridge like every other read) — the main process
  // gates existence but never holds a copy of the user list.
  if (deps.multiUserEnabled()) {
    server.registerTool(
      'dayglance_list_users',
      {
        description:
          'The household members tasks can be assigned to (multi-user mode). Returns active users as ' +
          '{ id, name }. Use the id as create_task\'s assignee_id. Resolve names through this list, ' +
          'never guess an id.',
      },
      async () => {
        const r = await deps.bridge.request('list_users', {});
        if (!r.ok) return bridgeError(r);
        return ok({ ...r.data });
      },
    );
  }

  server.registerTool(
    'dayglance_list_bucket_list',
    {
      description:
        'The dayGLANCE Bucket List: someday/maybe items kept out of the inbox on purpose, in two lists with ' +
        "the user's own headings (by default Anytime and Someday). Items are inbox-shaped (id, title, completed, " +
        'and notes, project_id, duration_minutes, assignee_id, subtasks, and the plan history fields original_plan, ' +
        'deferrals, plan_trail and plan_trail_omitted when present) plus bucket_id; they carry ' +
        'no priority or deadline. These items never appear in dayglance_list_unscheduled_tasks. Read-only over ' +
        'MCP: moving an item between the Bucket List and the inbox is done in dayGLANCE.',
    },
    async () => {
      const r = await deps.bridge.request('list_bucket_list', {});
      if (!r.ok) return bridgeError(r);
      return ok({ ...r.data, timezone: deps.timeZone() });
    },
  );

  server.registerTool(
    'dayglance_list_habits',
    {
      description:
        "The user's habits from dayGLANCE's Habits tracker: daily counts toward a target, kept apart " +
        'from tasks and the calendar. Each habit has id, name, type ("do_more": reach the target; "limit": stay ' +
        'at or under it), target, unit (null when none), days_of_week it applies on, icon, color, source ' +
        '("manual"; "health_kit" or "health_connect" when the phone counts it), created_at, and for the date ' +
        'asked (default today, local): count, scheduled (whether that weekday is one of its days) and met. ' +
        'In the order the dashboard shows them; archived habits only with include_archived, marked archived. ' +
        'habits_enabled is false while Habits is turned off in dayGLANCE Settings, where the tracker is hidden. ' +
        'Check this list before dayglance_create_habit, so a habit is not added twice.',
      inputSchema: z.object({
        date: z.string().optional().describe('Local calendar date, strict YYYY-MM-DD, the counts are for. Default: today.'),
        include_archived: z.boolean().optional().describe('Also list archived habits. Default false.'),
      }),
    },
    async ({ date, include_archived: includeArchived }) => {
      if (date !== undefined && !isValidLocalDate(date)) {
        return toolError(
          'validation',
          `date must be a real local calendar date in strict YYYY-MM-DD form (no time, no timezone), got ${JSON.stringify(date)}`,
        );
      }
      const resolved = date ?? localDateOf(deps.now(), deps.timeZone());
      const r = await deps.bridge.request('list_habits', { date: resolved, include_archived: includeArchived === true });
      if (!r.ok) return bridgeError(r);
      return ok({ ...r.data, timezone: deps.timeZone() });
    },
  );

  server.registerTool(
    'dayglance_list_wishes',
    {
      description:
        "The user's Aspire notebook in dayGLANCE: wishes and mottos, written in their own words. A wish is " +
        'what they want from life and why a goal matters; it is free text with no status, date or progress, and ' +
        'is never a task. Returns wishes as { id, text, goal_ids } in the order the user keeps them (their ' +
        'order is their ranking) and mottos as { id, text }. goal_ids are the goals that answer the wish, ' +
        'archived ones left out: an empty list is a wish nothing is being worked on for yet. Goals from ' +
        'dayglance_get_goal_progress carry the same link as wish_id and wish. Read-only: wishes and mottos are ' +
        'written by the user in the notebook, not over MCP. aspire_enabled is false while Aspire is turned off ' +
        'in dayGLANCE Settings, and then both lists are empty. In multi-user mode they are the connected ' +
        "user's own.",
    },
    async () => {
      const r = await deps.bridge.request('list_wishes', {});
      if (!r.ok) return bridgeError(r);
      return ok({ ...r.data });
    },
  );

  server.registerTool(
    'dayglance_get_jobo_day',
    {
      description:
        "One day of JOBO, dayGLANCE's record of what was done against what was planned. plan is the day's " +
        'timed tasks, each with start_time, end_time, duration_minutes, labels, progress, sessions and ' +
        'recorded_minutes (measured minutes of that task, null when nothing was measured). labels compare the ' +
        'record to the plan: "within_plan", "late", "longer", "split" (done in more than one session), ' +
        '"not_started" (the planned time has passed with no record), "unplanned". done is what was recorded with ' +
        'a start and an end, each with minutes, source ("completion", "manual" or "focus"), progress ("started", ' +
        '"partial", "mostly", "completed") and planned; one marked estimated was given its plan\'s length by the ' +
        'user and is not a measurement. completed_without_time lists completions with no interval: they have no ' +
        'length. skipped lists occurrences of a recurring task skipped for the day and one-off tasks logged as missed, ' +
        'with the plan they had, the user\'s reason if any, and ' +
        'state ("skipped", or "worked" / "completed" if done after all; "missed" for a one-off task); they are not in plan but stay counted ' +
        'as planned. summary counts the day: planned_tasks, planned_completed, planned_minutes, skipped, recorded_minutes ' +
        '(null when nothing was measured, never 0), and how the compared tasks started, finished and ran ' +
        'against plan. Read-only. jobo_enabled is false while JOBO is turned off in dayGLANCE Settings, and ' +
        'loaded is false while the record has not loaded: in both cases there are no figures, which is not the ' +
        'same as nothing recorded.',
      inputSchema: z.object({
        date: z.string().optional().describe('Local calendar date, strict YYYY-MM-DD. Default: today.'),
      }),
    },
    async ({ date }) => {
      if (date !== undefined && !isValidLocalDate(date)) {
        return toolError(
          'validation',
          `date must be a real local calendar date in strict YYYY-MM-DD form (no time, no timezone), got ${JSON.stringify(date)}`,
        );
      }
      const resolved = date ?? localDateOf(deps.now(), deps.timeZone());
      const r = await deps.bridge.request('jobo_day', { date: resolved });
      if (!r.ok) return bridgeError(r);
      return ok({ ...r.data, timezone: deps.timeZone() });
    },
  );

  server.registerTool(
    'dayglance_get_time_summary',
    {
      description:
        'Where the time went over a range of days, from JOBO: the measured minutes on each project, and on the ' +
        'goal each project belongs to. Returns total_minutes, projects as { project_id, title, goal_id, minutes } ' +
        'and goals as { goal_id, title, minutes }, largest first, plus no_project_minutes (tasks in no project) ' +
        'and no_task_minutes (records whose task is gone). With Aspire on it also returns wishes as ' +
        '{ wish_id, text, minutes }: the same minutes summed by the wish each goal answers, every wish listed ' +
        '(one with no time at 0), and no_wish_minutes for goals that answer no wish. Only measured time counts: a completion with no ' +
        'interval and an estimated one add nothing, so these are the hours the user recorded, not the hours ' +
        'they planned or worked. Overlapping records of one task count once. Default range: the last 28 days, ' +
        `today included; at most ${JOBO_MAX_RANGE_DAYS} days. Read-only. jobo_enabled is false while JOBO is ` +
        'turned off in dayGLANCE Settings, and loaded is false while the record has not loaded: in both cases ' +
        'there are no figures, which is not zero.',
      inputSchema: z.object({
        from: z.string().optional().describe('First local date, strict YYYY-MM-DD. Default: 27 days before `to`.'),
        to: z.string().optional().describe('Last local date, strict YYYY-MM-DD, included. Default: today.'),
      }),
    },
    async ({ from, to }) => {
      for (const [name, value] of [['from', from], ['to', to]]) {
        if (value !== undefined && !isValidLocalDate(value)) {
          return toolError(
            'validation',
            `${name} must be a real local calendar date in strict YYYY-MM-DD form (no time, no timezone), got ${JSON.stringify(value)}`,
          );
        }
      }
      const range = joboRange({ from, to }, localDateOf(deps.now(), deps.timeZone()));
      if (range.invalid) return toolError('validation', range.invalid);
      const r = await deps.bridge.request('jobo_time_summary', range);
      if (!r.ok) return bridgeError(r);
      return ok({ ...r.data, timezone: deps.timeZone() });
    },
  );

  server.registerTool(
    'dayglance_list_areas',
    {
      description:
        'The areas of life a dayGLANCE goal can belong to, as { id, name }. Use the id as area_id on ' +
        'dayglance_create_goal and dayglance_update_goal; goals report area_id and area_name. Areas are ' +
        'managed in dayGLANCE and cannot be created over MCP.',
    },
    async () => {
      const r = await deps.bridge.request('list_areas', {});
      if (!r.ok) return bridgeError(r);
      return ok({ ...r.data });
    },
  );

  server.registerTool(
    'dayglance_get_goal_progress',
    {
      description:
        'Goals and projects from dayGLANCE with their fields and progress. Each goal carries title, status, ' +
        'description, start_date, target_date, area_id and area_name, wish_id and wish (the wish from the ' +
        "user's Aspire notebook the goal answers, when it names one: why the goal matters to them), " +
        'assignee_ids (multi-user), the linked ' +
        'Obsidian note when there is one, duration-weighted progress matching what the app shows, and its ' +
        'projects; each project carries title, status, description, goal_id, assignee_ids, obsidian_note, ' +
        'progress and task counts. A goal or project with obsidian_note keeps its description in that ' +
        "note's opening section: it is read from the note here (description_source \"obsidian_note\", with " +
        'description_base for a safe write through dayglance_update_goal or dayglance_update_project). Where the ' +
        "vault folder cannot be read here, it is the bridge plugin's last report of the note instead, with " +
        'description_reported_at saying when; left empty when neither is available. Scope with goal_id ' +
        "for one goal's tree; window is 'active' (default) or 'all' (includes archived/completed goals and " +
        'projects). tasks_done and tasks_total count the non-archived tasks attached to the project, scheduled ' +
        'or not; progress weighs their minutes, so it is not tasks_done / tasks_total. ' +
        'dayglance_list_project_tasks lists those tasks. Each project also carries task_order, how it lists its ' +
        'unscheduled tasks: "manual" or "deadline", and color, the colour it is shown in: its own, else its ' +
        "goal's, else blue (both set with dayglance_update_project).",
      inputSchema: z.object({
        goal_id: z.string().optional().describe('Narrow to one goal by id.'),
        window: z.enum(['active', 'all']).optional().describe("Status scope. Default 'active'."),
      }),
    },
    async ({ goal_id, window }) => {
      const params = {};
      if (goal_id !== undefined) params['goal_id'] = goal_id;
      if (window !== undefined) params['window'] = window;
      // Opens the linked notes for their descriptions, so it gets longer than a state read.
      const r = await deps.bridge.request('goal_progress', params, 8000);
      if (!r.ok) return bridgeError(r);
      return ok({ ...r.data, timezone: deps.timeZone() });
    },
  );
}
