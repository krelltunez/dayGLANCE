// Hand-maintained declarations for @glance-apps/dayglance-mcp/model, the read
// model and the state it answers over. The package is plain ESM JavaScript;
// a TypeScript host compiles against these, so keep them exact. Wire shapes
// are snake_case, as docs/mcp-tools-reference.md documents them.

// ── readState.js ─────────────────────────────────────────────────────────────

/** The synced slices, under their sync-payload names. */
export interface McpReadData {
  tasks?: unknown[];
  recurringTasks?: unknown[];
  unscheduledTasks?: unknown[];
  recycleBin?: unknown[];
  /** Every member's placed routines: buildMcpReadState scopes them by owner. */
  todayRoutines?: unknown[];
  routinesDate?: string | null;
  routineCompletions?: Record<string, unknown>;
  routinesEnabled?: boolean;
  /** Every member's frames: buildMcpReadState scopes them by owner. */
  gtdFrames?: unknown[];
  /** Frame sets (#2305): which dates each set's frames apply on. Not scoped. */
  frameSets?: unknown[];
  goals?: unknown[];
  projects?: unknown[];
  areas?: unknown[];
  dailyNotes?: Record<string, unknown>;
  bucketConfig?: unknown;
  users?: unknown[];
  multiUserEnabled?: boolean;
  /** Every member's habits: buildMcpReadState scopes them by owner. */
  habits?: unknown[];
  /** { [YYYY-MM-DD]: { [habitId]: count } } */
  habitLogs?: Record<string, Record<string, number>>;
  habitsEnabled?: boolean;
  /** Skipped calendar events (#2554): the whole map, every member's marks. */
  skippedEvents?: Record<string, unknown>;
  /** One-off tasks logged as missed (#2261): the whole map, every member's rows. */
  missedTasks?: Record<string, unknown>;
  /** Aspire's notebook: the whole map, every member's rows. wishes.js lists it for the user. */
  wishes?: Record<string, unknown>;
  /** The daily Energy score's rows, every member's; energyScoreOn reads this user's. */
  energyScores?: unknown[];
  /** JOBO's ledger rows, tombstones included; omit (never []) while the ledger has not loaded. */
  joboRecords?: unknown[];
  /** The device's JOBO switch, or a host's own setting. Only `true` turns the read on. */
  joboEnabled?: boolean;
  /** The device's Aspire switch, or a host's own setting. Not a synced slice; absent reads as off. */
  aspireEnabled?: boolean;
}

/** What the device, or a host's configuration, supplies. */
export interface McpReadStateOptions {
  /** The current instant. */
  now: Date | number;
  /**
   * The user's IANA time zone. Omit only where this machine's clock is the
   * user's (the app); a host on a server must pass it.
   */
  timeZone?: string;
  /** The user this read surface answers as, in a multi-user account. */
  userSyncId?: string | null;
  /** 0=Sunday..6, a per-device setting. */
  weekStartDay?: number;
}

/** The state the read model answers from. */
export interface McpReadState {
  tasks?: unknown[];
  recurringTasks?: unknown[];
  unscheduledTasks?: unknown[];
  /** The user's routines only. */
  routines: unknown[];
  routinesDate?: string | null;
  routineCompletions?: Record<string, unknown>;
  routinesEnabled?: boolean;
  /** Today on the user's clock, YYYY-MM-DD. */
  todayDate: string;
  /** The user's frames only. */
  frames: unknown[];
  /** Every frame set; absent reads every frame as having no set. */
  frameSets?: unknown[];
  /** Minutes since the user's local midnight. */
  nowMinutes: number;
  recycleBin?: unknown[];
  goals?: unknown[];
  projects?: unknown[];
  areas?: unknown[];
  dailyNotes?: Record<string, unknown>;
  bucketConfig?: unknown;
  isVisibleForUser: (item: { assignedUserSyncIds?: string[] | null }) => boolean;
  weekStartDay?: number;
  users?: unknown[];
  multiUserEnabled?: boolean;
  /** The user this surface answers as; null when none was given. */
  userSyncId?: string | null;
  /** This user's habits (and unowned ones), owner-scoped. */
  habits?: unknown[];
  habitLogs?: Record<string, Record<string, number>>;
  habitsEnabled?: boolean;
  /** Skipped calendar events' map, unscoped; a day's blocks and frames read this user's marks. */
  skippedEvents?: Record<string, unknown>;
  /** One-off tasks logged as missed, unscoped; read through missedReader. */
  missedTasks?: Record<string, unknown>;
  /** Aspire's notebook map, unscoped; read through wishesOf / buildWishes. */
  wishes?: Record<string, unknown>;
  /** The daily Energy score's rows, every member's; energyScoreOn reads this user's. */
  energyScores?: unknown[];
  /** JOBO's ledger rows, or undefined while not loaded; read through jobo.js. */
  joboRecords?: unknown[];
  joboEnabled: boolean;
  /** True only when the data said so. */
  aspireEnabled?: boolean;
  /** Present only when one was given: the zone stamps are reported in. */
  timeZone?: string;
}

export function readClock(now: Date | number, timeZone?: string): { todayDate: string; nowMinutes: number };
export function buildMcpReadState(data: McpReadData | null | undefined, opts: McpReadStateOptions): McpReadState;

// ── readModel.js ─────────────────────────────────────────────────────────────

export type McpReadResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string } };

/** The read methods the bridge answers (the tool layer's requests). */
export type McpReadMethod =
  | 'ping'
  | 'get_day'
  | 'get_week'
  | 'list_unscheduled'
  | 'list_users'
  | 'list_areas'
  | 'list_bucket_list'
  | 'list_habits'
  | 'list_wishes'
  | 'jobo_day'
  | 'jobo_time_summary'
  | 'list_project_tasks'
  | 'goal_progress';

export interface WireStamp { date: string; time: string | null }
export interface WireSubtask { id: string; title: string; completed: boolean }
export interface StampOptions {
  /** The IANA zone stamps are reported in; omitted, this machine's clock. */
  timeZone?: string;
}

export function wireSubtasks(task: unknown): WireSubtask[] | undefined;
/** Another GLANCE app that created a task, and the item's id there (`{ app: 'lastglance', id }`); kind where the create carried it or the id shows it. */
export interface WireLink { app: string; id: string; kind?: 'chore' | 'person' | 'date' }
/** The link for a task carrying source_app and source_entity_id, else undefined. */
export function wireLink(task: unknown): WireLink | undefined;
/** A recorded plan in the block's field names. */
export interface WirePlan { date: string; start_time: string; duration_minutes?: number }
/** One recorded slip: when it was made, and where it moved the task to. */
export interface WirePlanStop extends WirePlan { moved_at: WireStamp | null }
/** A task's plan history on the wire; every field omitted when it has nothing to tell. */
export interface WirePlanHistory {
  original_plan?: WirePlan;
  deferrals?: number;
  /** Oldest first. */
  plan_trail?: WirePlanStop[];
  plan_trail_omitted?: number;
}
export function wirePlanHistory(task: unknown, timeZone?: string): WirePlanHistory;
/** A block's or inbox item's energy on the wire (#2613): its value and where it came from. */
export function wireEnergy(task: unknown): { energy: 'effort' | 'restore'; energy_source: 'set' | 'title' | 'default' };
export function inboxItem(task: unknown, opts?: StampOptions): Record<string, unknown>;
export function dailyNoteFor(state: Partial<McpReadState>, date: string): { text: string; last_modified?: string } | null;
export function buildBucketList(state: Partial<McpReadState>): { lists: Array<{ id: string; heading: string; items: Record<string, unknown>[] }> };
export function blockType(task: unknown): 'device_calendar_event' | 'calendar_event' | 'recurring_task' | 'task';
export function isImportedEvent(task: unknown): boolean;
export function toBlock(task: unknown, opts?: StampOptions): Record<string, unknown>;
export function expandRecurringForDate(recurringTasks: unknown[] | null | undefined, date: string): Record<string, unknown>[];
/** A previous-date task's after-midnight piece as a block on `date` (#2278). */
export function continuationBlock(
  continuation: { task: unknown; fromDate: string | null; minutes: number },
  date: string,
  opts?: StampOptions,
): Record<string, unknown>;
export function buildDayBlocks(
  state: Partial<McpReadState>,
  params: { date: string; include_native?: boolean },
  missedOn?: (date: string) => MissedItem[],
): { blocks: Record<string, unknown>[]; frames: FrameObject[]; missed: MissedItem[]; daily_note: { text: string; last_modified?: string } | null; energy_score: EnergyScoreWire | null };
export function weekDatesFor(dateStr: string, weekStartDay?: number): string[];
export function buildWeek(
  state: Partial<McpReadState>,
  params: { date: string; include_native?: boolean },
): { week_start_day: number; days: Array<{ date: string } & ReturnType<typeof buildDayBlocks>> };
export function buildUnscheduledItems(
  state: Partial<McpReadState>,
  filter?: { scope?: 'all' | 'standalone' | 'project'; includeCompleted?: boolean },
): { items: Record<string, unknown>[] };
/** How a project orders its unscheduled tasks, on the wire: deadlines first, or the dragged order alone. */
export function projectTaskOrder(project: unknown): 'manual' | 'deadline';
export function projectItem(project: unknown, progressTasks?: unknown[], goals?: unknown[]): Record<string, unknown>;
export function goalItem(goal: unknown, state: Partial<McpReadState>, progressTasks?: unknown[], wishes?: WishRowLike[]): Record<string, unknown>;
export function buildAreas(state: Partial<McpReadState>): { areas: Array<{ id: unknown; name: string }> };
export function buildGoalProgress(
  state: Partial<McpReadState>,
  params?: { goal_id?: string; window?: unknown },
):
  | { notFound: false; invalid: string }
  | { notFound: true; invalid: null }
  | { notFound: false; invalid: null; goals: Record<string, unknown>[]; standalone_projects: Record<string, unknown>[] };
/**
 * One project's tasks, the set its tasks_done and tasks_total count: scheduled
 * ones as day blocks, then inbox items, then Bucket List items, each with
 * `placement`. `notFound` for an id that is not a project the user can see.
 */
export function buildProjectTasks(
  state: Partial<McpReadState>,
  params?: { project_id?: unknown; include_completed?: boolean },
):
  | { notFound: true }
  | { notFound: false; project: { id: unknown; title: unknown; status: unknown; task_order: 'manual' | 'deadline'; color: string }; items: Record<string, unknown>[] };
export function buildUsers(state: Partial<McpReadState>): { users: Array<{ id: unknown; name: string }> };
export function handleMcpRequest(
  state: Partial<McpReadState>,
  request: { method?: McpReadMethod | string; params?: Record<string, unknown> } | null | undefined,
): McpReadResult;

// ── frames.js ────────────────────────────────────────────────────────────────

export interface FrameSlot { start: string; end: string; minutes: number }
export interface FrameObject {
  id: string;
  type: 'frame';
  label: string;
  date: string;
  start: string;
  end: string;
  energy_level: string;
  buffer_minutes: number;
  busy: boolean;
  tag_affinity: string[];
  available_minutes: number;
  available_slots: FrameSlot[];
  read_only: true;
}
export const FRAME_ID_PREFIX: string;
export function frameWireId(frameId: string, dateStr: string): string;
export function toFrameObject(instance: unknown, availableSlots: FrameSlot[]): FrameObject;
export function buildFrames(state: Partial<McpReadState>, date: string, opts?: { includeNative?: boolean }): FrameObject[];

// ── repeat.js, wireStamp.js ──────────────────────────────────────────────────

export interface WireRepeat {
  frequency: string;
  days_of_week?: string[];
  day_of_month?: number;
  nth_weekday?: { week: number; day: string };
  until?: string;
  count?: number;
}
export function recurrenceToWire(recurrence: unknown): WireRepeat | null;
export function wireStamp(value: unknown, timeZone?: string): WireStamp | null;

// ── noteDescriptions.js ──────────────────────────────────────────────────────

/** What a loader answers for a linked note's description section. */
export type NoteDescriptionResult =
  | { text: string; base: string; lastModified?: string | null; observedAt?: string | null }
  | { notFound: true }
  | null
  | undefined;
export type LoadNoteDescription = (path: string) => Promise<NoteDescriptionResult> | NoteDescriptionResult;
/** How many linked entities one goal-tree read opens notes for. */
export const DESCRIPTION_READ_CAP: number;
/** How long the reads may take in all, in milliseconds. */
export const DESCRIPTION_READ_BUDGET_MS: number;
/**
 * A goal_progress result with each linked goal's and project's `description`
 * filled from its note (`description_source: 'obsidian_note'`, and
 * `description_base`, the section's hash; `description_reported_at` when the
 * text is the plugin's report of the note, its `observedAt`). An entity whose
 * note cannot be read keeps what it had. Returns a new object; the input is
 * not mutated.
 */
export function enrichGoalTreeDescriptions<T>(data: T, deps?: { loadNoteDescription?: LoadNoteDescription }): Promise<T>;

// ── habits.js ────────────────────────────────────────────────────────────────

export const HABIT_WEEKDAYS: readonly ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** The habit editor's icons, by stored name. */
export const HABIT_ICON_NAMES: readonly string[];
/** The habit editor's colours, by stored name. */
export const HABIT_COLOR_NAMES: readonly string[];
/** Active habits one person can have: the dashboard's room. */
export const MAX_ACTIVE_HABITS: 8;
export interface WireHabit {
  id: string;
  name: string;
  type: 'do_more' | 'limit';
  target: number;
  unit: string | null;
  days_of_week: string[];
  icon: string | null;
  color: string | null;
  source: 'manual' | 'health_kit' | 'health_connect';
  created_at: WireStamp | null;
  archived?: true;
  /** On `date`, when one was given. */
  count?: number;
  scheduled?: boolean;
  met?: boolean;
}
export function habitItem(habit: unknown, opts?: { date?: string; habitLogs?: Record<string, Record<string, number>>; timeZone?: string }): WireHabit;
export function activeHabitsOf(state: Partial<McpReadState>): unknown[];
export function buildHabits(state: Partial<McpReadState>, params?: { date?: string; include_archived?: boolean }): { habits_enabled: boolean; date: string; habits: WireHabit[] };

// ── wishes.js ────────────────────────────────────────────────────────────────

/** A notebook row as wishes.js reads it (dayglance-vault's WishRow). */
export interface WishRowLike { id: string; kind: 'wish' | 'motto'; text: string; order: number; owner?: string }
/** The wishes this user holds, in notebook order; none while Aspire is off. */
export function wishesOf(state: Partial<McpReadState> | null | undefined): WishRowLike[];
/** The wish a goal names, or null: Aspire off, none named, or one this user does not hold. */
export function wishOfGoal(
  goal: unknown, state: Partial<McpReadState>, wishes?: WishRowLike[],
): { wish_id: string; wish: string } | null;
export function buildWishes(state: Partial<McpReadState> | null | undefined): {
  aspire_enabled: boolean;
  wishes: Array<{ id: string; text: string; goal_ids: unknown[] }>;
  mottos: Array<{ id: string; text: string }>;
};

// ── missed.js ────────────────────────────────────────────────────────────────

/** A task planned for a day that was missed: a one-off logged so, or a skipped occurrence. */
export interface MissedItem {
  task_id: string | null;
  title: string;
  all_day: boolean;
  start_time: string | null;
  duration_minutes: number | null;
  recurring: boolean;
  reason: string | null;
  missed_at: string;
}
export function missedReader(state: Partial<McpReadState> | null | undefined): (date: string) => MissedItem[];
export function missedOneOffsOf(state: Partial<McpReadState> | null | undefined): Array<Record<string, unknown>>;
export function missedItem(row: Record<string, unknown>): MissedItem;

// ── jobo.js ──────────────────────────────────────────────────────────────────

/** The longest range one time summary covers, in days, both ends inside. */
export const JOBO_MAX_RANGE_DAYS: number;
/** The default range of a time summary, in days, ending today. */
export const JOBO_DEFAULT_RANGE_DAYS: number;
/** The range a summary covers from what the caller gave, or why it is refused. */
export function joboRange(
  range: { from?: string; to?: string } | undefined, today: string,
): { from: string; to: string; invalid?: undefined } | { invalid: string };
/**
 * One day of JOBO: the timed plan, what was recorded, and the day's figures.
 * `{ jobo_enabled: false, loaded: false }` while JOBO is off, and
 * `{ jobo_enabled: true, loaded: false, date }` while the ledger has not loaded.
 */
export function buildJoboDay(state: Partial<McpReadState> | null | undefined, params?: { date?: string }): Record<string, unknown>;
/**
 * Measured minutes by project and by goal over `from`..`to`, and with Aspire on by wish
 * (`wishes`, `no_wish_minutes`); the same two answers when there are no figures.
 */
export function buildJoboTimeSummary(state: Partial<McpReadState> | null | undefined, params?: { from?: string; to?: string }): Record<string, unknown>;

// ── energyScore.js ────────────────────────────────────────────────────────────────

/** A day's Energy score: 0 to 100, higher meaning more capacity for effortful work. */
export interface EnergyScoreWire { value: number; source: 'manual' | 'mcp'; set_at: ReturnType<typeof wireStamp> }
export const ENERGY_MIN: number;
export const ENERGY_MAX: number;
export function isEnergyValue(v: unknown): v is number;
/** This user's score for a date, or null when none is set. */
export function energyScoreOn(state: Partial<McpReadState> | null | undefined, date: string): EnergyScoreWire | null;
