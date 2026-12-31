// Hand-maintained declarations for @glance-apps/agenda-core (the plugin's
// tsc consumes these; the app uses the JS directly).
export function getOccurrencesInRange(template: unknown, rangeStartStr: string, rangeEndStr: string, maxResults?: number): string[];
export function getNextOccurrence(template: unknown): string | null;
export function getRecurrencePresets(dateStr: string, t?: (key: string, options: Record<string, unknown> & { defaultValue: string }) => string, language?: string): unknown[];
export function getSelectedWeekdays(recurrence: unknown, dateStr: string): number[];
export function toggleRecurrenceDay(recurrence: unknown, dow: number, dateStr: string): unknown;
export function setRecurrenceFrequency(recurrence: unknown, type: string, dateStr: string): unknown;
export function weekdayOrder(weekStartDay?: number): number[];
export function editedSeriesStart(recurrence: unknown, origStart: string | undefined, dateStr: string): string;
export function movedRecurrence(recurrence: unknown, fromDate: string, toDate: string): unknown;
export const MAX_RECURRENCE_INTERVAL: number;
export const RECURRENCE_UNITS: readonly ['day', 'week', 'month', 'year'];
/** How many periods apart the occurrences are; 1 with no interval, 2 for biweekly. */
export function recurrenceInterval(recurrence: unknown): number;
export function recurrenceUnit(recurrence: unknown): 'day' | 'week' | 'month' | 'year' | null;
export function setRecurrenceEvery(recurrence: unknown, unit: string, count: number, dateStr: string): unknown;
export function seriesTakesDate(recurrence: unknown): boolean;
export function occurrenceRecurrenceType(recurrence: unknown): string | undefined;

export interface AgendaItem {
  id: string;
  title: string;
  startTime: string | null;
  duration: number | null;
  color: string | null;
  isAllDay: boolean;
  completed: boolean;
  recurring: boolean;
  imported?: boolean;
  /** An imported task-calendar to-do: imported, yet completable like a task. */
  isTaskCalendar?: boolean;
  /** True for an event that came from a device's calendar projection (read-only). */
  projected?: boolean;
  calendarName?: string;
  /** A calendar event marked as skipped; set by the caller, kept by buildAgenda. */
  skipped?: boolean;
  date: string;
  projectId?: string | null;
  templateId?: string;
  instanceDate?: string;
}
export function recurringInstanceId(templateId: string, dateStr: string): string;
export function expandRecurringTemplate(template: unknown, fromStr: string, toStr: string): AgendaItem[];
export function buildAgenda(
  data: { tasks?: unknown[]; recurringTasks?: unknown[]; calendarEvents?: unknown[] },
  opts: { from: string; to: string; includeImported?: boolean },
): Record<string, AgendaItem[]>;
export function datesWithItems(agenda: Record<string, AgendaItem[]>): Set<string>;
export function localDateStr(date: Date): string;
export function shiftDateStr(dateStr: string, days: number): string;

export interface RoutineItem {
  id: string;
  name: string;
  startTime: string | null;
  duration: number | null;
  isAllDay: boolean;
  completed: boolean;
}
export function routinesForDate(
  data: { todayRoutines?: unknown[]; routinesDate?: string | null; routineCompletions?: Record<string, string> },
  dateStr: string,
): RoutineItem[];

export type TitleSegment =
  | { type: 'text'; text: string }
  | { type: 'tag'; text: string; tag: string }
  | { type: 'link'; text: string; target: string };
export function splitTitle(title: string): TitleSegment[];

export interface CalendarProjection {
  v: number;
  kind: 'projection';
  type: 'calendar';
  deviceId: string;
  from: string;
  to: string;
  publishedAt: string;
  events: unknown[];
  /** Per-day fetch stamps (date → ISO) from the publisher's projection cache; absent on older payloads. */
  days?: Record<string, string>;
  /** The publishing device's multi-user identity; absent when single-user. */
  userSyncId?: string | null;
}
export function mergeCalendarProjections(
  projections: unknown[],
  opts: { from: string; to: string; nowMs?: number; maxAgeMs?: number },
): { events: unknown[]; freshestAt: number | null; dayAsOf: Record<string, number> };

export interface AgendaClock { today: string; nowMinutes: number }
export function isCalendarEvent(item: AgendaItem | null | undefined): boolean;
export function eventHasEnded(item: { date: string; startTime?: string | null; duration?: number | null; isAllDay?: boolean }, clock: AgendaClock): boolean;
export function agendaClock(now?: Date): AgendaClock;

// ── progress math and the maintained note block (companion §4.3) ────────────
export function calculateProjectProgress(projectId: string, allTasks: unknown[]): number | null;
export function projectProgressPercent(projectId: string, allTasks: unknown[]): number | null;
export function getProjectTotalDuration(projectId: string, allTasks: unknown[]): number;
export function isProjectStalled(projectId: string, allTasks: unknown[], project: unknown, recurringTasks?: unknown[]): boolean;
export function calculateGoalProgress(goalId: string, projects: unknown[], allTasks: unknown[]): number;
export interface ProjectDayProgress { done: number; total: number; doneMinutes: number; totalMinutes: number; progress: number }
export function projectDayProgress(
  projectId: string, recurringTasks: unknown[], dateStr: string, isVisible?: (item: unknown) => boolean,
  options?: { tasks?: unknown[] },
): ProjectDayProgress | null;
export const NOTE_BLOCK_KEY: string;
export interface ProjectNoteBlock { kind: 'project'; status: string; goal?: string }
export interface GoalNoteBlock { kind: 'goal'; status: string }
export function noteWikilink(path: string, title: string): string;
export function projectNoteBlock(project: { id: string; status?: string }, ctx?: { goal?: { title?: string } | null; goalNotePath?: string | null }): ProjectNoteBlock;
export function goalNoteBlock(goal: { id: string; status?: string }): GoalNoteBlock;
export function noteBlockChanged(prev: unknown, next: unknown): boolean;

// ── the domain rules the app and the MCP read surface share ─────────────────

// bucketList.js: the Bucket List (someday/maybe), kept out of every inbox list.
export interface BucketConfig {
  headings: { b1: string; b2: string };
  secondListHidden: boolean;
  notes: string;
  updatedAt?: string;
}
export const BUCKET_LIST_IDS: string[];
export const DEFAULT_BUCKET_CONFIG: BucketConfig;
export function isBucketTask(task: { bucketId?: string | null } | null | undefined): boolean;
export function notBucketed(task: { bucketId?: string | null } | null | undefined): boolean;
export function demoteToBucket<T extends object>(task: T, listId?: string): Omit<T, 'deadline' | 'priority'> & { bucketId: string; lastModified: string };
export function promoteToInbox<T extends object>(task: T): Omit<T, 'bucketId' | 'deadline'> & { priority: 0; lastModified: string };
export function stripBucketId<T extends object>(task: T): Omit<T, 'bucketId'>;
export function normalizeBucketConfig(raw: unknown): BucketConfig;

// frameInstances.js: which GTD frames apply to a date (and whose set is
// active then: pass `{ frameSets }`). Callers pass frames
// already scoped to the user (frames have one owner; see userScope.js).
export interface FrameInstance {
  frameId: string;
  templateId: string;
  date: string;
  start: string;
  end: string;
  label?: string;
  color?: string;
  tagAffinity: string[];
  energyLevel: string;
  bufferMinutes: number;
  /** Time spoken for elsewhere: no free slots. Absent on any other frame. */
  busy?: true;
}
/** Every set, or frameSetsById's Map of them. Omitted: frames read as if they had no set. */
export interface FrameSetOptions {
  frameSets?: ReadonlyArray<FrameSet> | Map<string, FrameSet> | null;
}
export function dayOfWeekFor(dateStr: string | null | undefined): number | null;
export function frameAppliesTo(frame: unknown, dateStr: string, dayOfWeek: number | null, options?: FrameSetOptions): boolean;
export function frameInstancesForDate(frames: unknown[] | null | undefined, dateStr: string, options?: FrameSetOptions): FrameInstance[];

// frameSets.js: named groups of frames, active for date ranges (#2305).
/** Inclusive 'YYYY-MM-DD' bounds; null is an open end. */
export interface FrameSetPeriod {
  from: string | null;
  until: string | null;
}
export interface FrameSet {
  id: string;
  name?: string;
  periods?: FrameSetPeriod[];
  lastModified?: string;
  ownerSyncId?: string;
}
export function readFrameSetPeriod(period: unknown): FrameSetPeriod | null;
export function frameSetActiveOn(set: FrameSet | null | undefined, dateStr: string): boolean;
export function frameSetsById(frameSets: ReadonlyArray<FrameSet> | Map<string, FrameSet> | null | undefined): Map<string, FrameSet>;
export function frameSetAllows(frame: { setId?: string | null } | null | undefined, dateStr: string, frameSets: ReadonlyArray<FrameSet> | Map<string, FrameSet> | null | undefined): boolean;
export function normalizeFrameSetPeriods(periods: unknown): FrameSetPeriod[];
export function switchFrameSetOn<T extends FrameSet>(set: T, today: string): T;
export function switchFrameSetOff<T extends FrameSet>(set: T, today: string): T;
export function withFrameSetPeriods<T extends FrameSet>(set: T, periods: unknown): T;

// routineBlocks.js: today's placed routines as read-only blocks. Callers pass
// routines already scoped to the user.
export interface RoutineState {
  routines?: unknown[];
  routinesDate?: string | null;
  routineCompletions?: Record<string, unknown>;
  routinesEnabled?: boolean;
  /** Today on the user's clock: routines exist for exactly this date. */
  todayDate?: string;
}
export interface RoutineBlock {
  id: string;
  type: 'routine';
  title: string;
  date: string;
  start_time: string | null;
  duration_minutes: number | null;
  all_day: boolean;
  completed: boolean;
  read_only: true;
}
export const ROUTINE_ID_PREFIX: string;
export function routineBlockId(routineId: string | number): string;
export function parseRoutineBlockId(blockId: unknown): string | null;
export function toRoutineBlock(routine: unknown, date: string, completed: unknown): RoutineBlock;
export function buildRoutineBlocks(state: RoutineState | null | undefined, date: string | null | undefined): RoutineBlock[];

// dayOccupancy.js: what occupies a day, and a frame's free slots.
export interface OccupiedInterval { start: number; end: number; label?: string; id?: string; continuesFrom?: string | null }
export interface AvailableSlot { start: string; end: string; minutes: number }
export interface SlotOptions {
  state?: RoutineState;
  tasks?: unknown[];
  prevDayTasks?: unknown[];
  /** The date's frame instances: a busy one takes its time out of a frame it overlaps. */
  dayFrames?: ReadonlyArray<{ start: string; end: string; busy?: boolean }>;
  dateStr?: string;
  todayStr?: string;
  nowMinutes?: number;
  defaultDuration?: number;
}
export function timeToMinutes(hhmm: string | null | undefined): number | null;
export function minutesToTime(minutes: number): string;
export function routineIntervals(state: RoutineState | null | undefined, date: string): OccupiedInterval[];
export function taskInterval(task: unknown, opts?: { defaultDuration?: number }): OccupiedInterval | null;
export function continuationIntervals(prevDayTasks: unknown[] | null | undefined, opts?: { excludeId?: string | null }): OccupiedInterval[];
export function computeOccupiedIntervals(state: RoutineState | null | undefined, date: string, opts?: { tasks?: unknown[]; prevDayTasks?: unknown[]; excludeId?: string | null; defaultDuration?: number }): OccupiedInterval[];
export function mergeIntervals(intervals: OccupiedInterval[], bufferMinutes?: number): OccupiedInterval[];
export function computeAvailableSlots(frameInstance: unknown, opts?: SlotOptions): AvailableSlot[];
export function availableMinutes(frameInstance: unknown, opts?: SlotOptions): number;
export function adjustPastConflicts(
  state: RoutineState | null | undefined,
  date: string,
  opts: { startTime: string; duration: number; tasks?: unknown[]; prevDayTasks?: unknown[]; excludeId?: string | null; maxIterations?: number },
): { conflicted: boolean; adjustedStartTime: string; conflictingEvent: OccupiedInterval | null };
export function obstacleName(obstacle: unknown): string | null;
export function describeObstacle(obstacle: unknown): string;
export function findRoutineConflict(
  state: RoutineState | null | undefined,
  date: string,
  opts?: { startTime?: string | null; durationMinutes?: number; allDay?: boolean },
): OccupiedInterval | null;

// overnight.js: a timed task's part after its own date's midnight (#2278).
export interface OvernightTaskLike { date?: string | null; startTime?: string | null; duration?: number | null; isAllDay?: boolean; [key: string]: unknown }
export interface Continuation<T = OvernightTaskLike> { task: T; fromDate: string | null; startMinutes: 0; endMinutes: number; minutes: number }
export const DAY_MINUTES: number;
export function isTimedBlock(task: OvernightTaskLike | null | undefined): boolean;
export function overnightSpillMinutes(task: OvernightTaskLike | null | undefined): number;
export function continuationsFromPreviousDay<T extends OvernightTaskLike>(prevDayTasks: T[] | null | undefined): Continuation<T>[];
export function taskEnd(task: OvernightTaskLike | null | undefined, opts?: { defaultDuration?: number }): { date: string; minutes: number } | null;
export function hasTaskEnded(task: OvernightTaskLike | null | undefined, opts: { todayStr: string; nowMinutes: number; defaultDuration?: number }): boolean;
export interface DayTimedBlock<T = OvernightTaskLike> { task: T; startMinutes: number; endMinutes: number; startTime: string; duration: number; continuation: Continuation<T> | null }
export function dayTimedBlocks<T extends OvernightTaskLike>(dayTasks: T[] | null | undefined, prevDayTasks: T[] | null | undefined, opts?: { defaultDuration?: number }): DayTimedBlock<T>[];
export function nowAndNext<T extends OvernightTaskLike>(dayTasks: T[] | null | undefined, prevDayTasks: T[] | null | undefined, nowMinutes: number, opts?: { defaultDuration?: number }): { blocks: DayTimedBlock<T>[]; current: DayTimedBlock<T> | null; next: DayTimedBlock<T> | null; ahead: DayTimedBlock<T>[] };

// userScope.js: multi-user scoping. Tasks, goals and projects are broadcast
// unless assigned (isTaskVisibleForUser); routines, habits and frames have one
// owner (isOwnedBy), which isTaskVisibleForUser does not understand.
export function isTaskVisibleForUser(task: { assignedUserSyncIds?: string[] | null }, multiUserEnabled: unknown, meUserSyncId: string | null | undefined): boolean;
export function isOwnedBy(item: { ownerSyncId?: string | null }, multiUserEnabled: unknown, meUserSyncId: string | null | undefined, syncId?: string | null): boolean;

// stamps.js: a stored createdAt / completedAt stamp.
export function parseStamp(value: unknown): { date: Date; hasTime: boolean } | null;

// planHistory.js: reading a task's plan history (originalPlan, deferrals,
// planTrail), as the app's history panel and the MCP read surface tell it.
export interface PlanBaseline { date?: string; startTime?: string; duration?: number; allDay?: boolean }
export interface PlanStop { at: number | string; date: string; startTime: string; duration?: number }
export function planHistory(task: unknown): { plan: PlanBaseline; changed: { date: boolean; startTime: boolean; duration: boolean }; allDay: boolean } | null;
/** Whether a recorded plan was an all-day one: flagged, or (an older baseline) stored at 00:00. */
export function isAllDayPlan(plan: unknown): boolean;
export function planTrailStops(trail: unknown): PlanStop[];
export function hiddenStops(task: unknown): number;

// noteLink.js: a project's or goal's linked Obsidian note, as readers see it.
export interface NoteLink { path: string; name: string; missing: boolean; pending: boolean }
export function noteDisplayName(path: unknown): string;
export function noteLinkOf(entity: unknown): NoteLink | null;

// ── projectTaskOrder.js ──────────────────────────────────────────────────────

/** A project's `taskSort` when it lists its unscheduled tasks deadlines first; absent for the manual order. */
export const TASK_SORT_DEADLINE: 'deadline';
/** Tasks carrying a numeric projectOrder first, ascending; the rest after, in their given order. */
export function sortByProjectOrder<T>(tasks: T[] | null | undefined): T[];
/** One project's unscheduled tasks as its lists show them: manual, or (taskSort 'deadline') dated first, soonest first. */
export function sortProjectInbox<T>(tasks: T[] | null | undefined, taskSort?: string | null): T[];

// ── energy.js ────────────────────────────────────────────────────────────────

/** A timed block's energy (#2331): output, the fallback. */
export const ENERGY_EFFORT: 'effort';
/** A timed block's energy (#2331): input, by override or by the title. */
export const ENERGY_RESTORE: 'restore';
export type BlockEnergy = 'effort' | 'restore';
/** The words that argue a title into restore, every shipped language, lowercase. */
export const RESTORE_KEYWORDS: ReadonlySet<string>;
/** Chinese phrases matched anywhere in a title, which has no spaces to split words on. */
export const RESTORE_PHRASES: readonly string[];
/** The block's energy: its override, else restore on a keyword or phrase in its title, else effort. */
export function deriveBlockEnergy(task: { title?: string | null; energy?: unknown } | null | undefined): BlockEnergy;
/** The block's energy and where it came from: 'set' (the override), 'title' or 'default'. */
export function blockEnergySource(task: { title?: string | null; energy?: unknown } | null | undefined): {
  energy: BlockEnergy;
  setByUser: boolean;
  source: 'set' | 'title' | 'default';
};

// ── projectColor.js ──────────────────────────────────────────────────────────

/** The colours the app offers, each with its stored class. */
export const TASK_COLORS: ReadonlyArray<{ name: string; class: string }>;
export const PROJECT_FALLBACK_COLOR: string;
/** A project's colour class as the app draws it: its own, else its goal's, else the default. */
export function getProjectColor(project?: { color?: string } | null, parentGoal?: { color?: string } | null): string;
/** The palette's names as MCP takes and reports them. */
export const COLOR_NAMES: readonly string[];
/** A palette name → the stored class; undefined for anything else. */
export function colorClassOf(name: unknown): string | undefined;
/** A stored class → its palette name; a colour outside the palette as it is stored. */
export function colorNameOf(cls: string): string;
