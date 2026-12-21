// The Habits tracker on the MCP read surface (#2609): the user's habits as
// the dashboard shows them, with one date's count. The write that creates one
// (dayglance_create_habit) is the desktop app's, and answers in this shape.
//
// Stored (src/hooks/useHabits.js, the habit editor in HabitModal.jsx):
//   { id, name, type: 'doMore' | 'limit', target, unit, icon, color,
//     scheduledDays: [0-6] (absent: every day), source?: 'healthKit' |
//     'healthConnect', ownerSyncId?, archived, createdAt, lastModified? }
// and habitLogs[YYYY-MM-DD][habitId] = that day's count.
//
// A habit is "met" as the app's streaks judge it (useHabits habitStreaks):
// a do-more habit when the count reaches the target, a limit habit while the
// count stays at or under it. A habit without a type is judged as a limit
// there, so it is reported as one here.

import { wireStamp } from './wireStamp.js';

/** Weekday names on the wire, Sunday first, as `repeat` spells them. */
export const HABIT_WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * The icons and colours the habit editor offers (src/constants/habits.js),
 * by their stored names. Held equal to the app's lists by
 * src/constants/habitOptions.test.js.
 */
export const HABIT_ICON_NAMES = [
  'Droplets', 'Footprints', 'Dumbbell', 'Apple', 'Cigarette', 'Coffee', 'Flame', 'Heart',
  'Target', 'TrendingUp', 'Zap', 'Wine', 'Candy', 'Pill', 'Activity', 'BookOpen', 'Trophy',
  'CupSoda', 'Moon', 'Smartphone',
];
export const HABIT_COLOR_NAMES = ['blue', 'green', 'red', 'amber', 'purple', 'pink', 'cyan', 'orange'];

/** How many active habits one person can have: the dashboard's room (HabitModal hides Add past it). */
export const MAX_ACTIVE_HABITS = 8;

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const SOURCES = { healthKit: 'health_kit', healthConnect: 'health_connect' };

/** The habit's days as the app reads them: its own, else every day. */
const scheduledDaysOf = (habit) => (Array.isArray(habit?.scheduledDays) ? habit.scheduledDays : EVERY_DAY);
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

/**
 * One habit on the wire, with its count on `date`.
 *
 * @param {object} habit  as stored
 * @param {object} [opts]
 * @param {string} [opts.date]  YYYY-MM-DD the count is for; omitted, no count fields
 * @param {object} [opts.habitLogs]  { [date]: { [habitId]: count } }
 * @param {string} [opts.timeZone]  the zone created_at is reported in
 */
export function habitItem(habit, { date, habitLogs, timeZone } = {}) {
  const type = habit.type === 'doMore' ? 'do_more' : 'limit';
  const days = [...new Set(scheduledDaysOf(habit))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
  const target = typeof habit.target === 'number' ? habit.target : 0;
  const item = {
    id: String(habit.id),
    name: habit.name ?? '',
    type,
    target,
    unit: habit.unit ? String(habit.unit) : null,
    days_of_week: days.map((d) => HABIT_WEEKDAYS[d]),
    icon: habit.icon ?? null,
    color: habit.color ?? null,
    source: SOURCES[habit.source] ?? 'manual',
    created_at: wireStamp(habit.createdAt, timeZone),
  };
  if (habit.archived) item.archived = true;
  if (date) {
    const raw = habitLogs?.[date]?.[habit.id];
    const count = typeof raw === 'number' && raw > 0 ? raw : 0;
    item.count = count;
    item.scheduled = days.includes(weekdayOf(date));
    item.met = type === 'do_more' ? count >= target : count <= target;
  }
  return item;
}

/** The user's active habits, the ones the dashboard's cap counts. */
export const activeHabitsOf = (state) => (state.habits ?? []).filter((h) => h && !h.archived);

/**
 * dayglance_list_habits: the user's habits (already owner-scoped by
 * buildMcpReadState) in the dashboard's order, archived ones after when asked
 * for, each with its count on `date` (default today on the user's clock).
 */
export function buildHabits(state, params = {}) {
  const date = params.date ?? state.todayDate;
  const includeArchived = params.include_archived === true;
  const all = (state.habits ?? []).filter(Boolean);
  const ordered = [...all.filter((h) => !h.archived), ...(includeArchived ? all.filter((h) => h.archived) : [])];
  return {
    habits_enabled: !!state.habitsEnabled,
    date,
    habits: ordered.map((h) => habitItem(h, { date, habitLogs: state.habitLogs, timeZone: state.timeZone })),
  };
}
