// Argument-shape rules for dayglance_create_habit (#2609) and dayglance_log_habit, pure in the
// mcpCreateArgs.ts style: every decision that needs no app state lives here,
// unit-tested, so the tool handler in mcpWriteTools.ts is wiring only. The
// state-dependent ones (a name already in use, the dashboard's room for 8)
// live in src/utils/habitMutations.js, where the user's habits are visible.
//
// The plan is the habit as the habit editor (HabitModal.jsx) saves it:
// name, type 'doMore' or 'limit', target, unit ('' for none), scheduledDays
// (0 = Sunday), icon and color by their stored names. A habit is a daily
// count, so nothing here makes a task or a calendar block.
//
// The enumerations (type, days, icon, color) are plain strings in the tool
// schema and checked here (CLAUDE.md, MCP transport suite), so a wrong value
// gets a message that lists what is accepted, not the SDK's generic one.

import { HABIT_WEEKDAYS, HABIT_ICON_NAMES, HABIT_COLOR_NAMES } from '@glance-apps/dayglance-mcp';
import { isValidLocalDate } from '@glance-apps/mcp-host';

export interface CreateHabitArgs {
  name?: unknown;
  target?: unknown;
  type?: unknown;
  unit?: unknown;
  days_of_week?: unknown;
  icon?: unknown;
  color?: unknown;
}

/** What the renderer mutation needs, in the stored shape. */
export interface CreateHabitPlan {
  name: string;
  type: 'doMore' | 'limit';
  target: number;
  unit: string;
  scheduledDays: number[];
  icon: string;
  color: string;
}

export type CreateHabitPlanResult =
  | { ok: true; plan: CreateHabitPlan }
  | { ok: false; code: 'validation'; message: string };

const reject = (message: string): CreateHabitPlanResult => ({ ok: false, code: 'validation', message });

/** The largest target: room for a step count (the app's own steps habit asks 10000). */
export const MAX_HABIT_TARGET = 100000;
/** A unit is a word or two ("glasses", "pages"), as the editor's field holds it. */
export const MAX_HABIT_UNIT = 40;
export const MAX_HABIT_NAME = 200;

/** Defaults for what the call leaves out: a neutral icon, the editor's colour. */
export const DEFAULT_HABIT_ICON = 'Target';
export const DEFAULT_HABIT_COLOR = 'blue';

const TYPES: Record<string, 'doMore' | 'limit'> = { do_more: 'doMore', limit: 'limit' };

export function planCreateHabit(args: CreateHabitArgs): CreateHabitPlanResult {
  const { name, target, type, unit, days_of_week, icon, color } = args;

  if (typeof name !== 'string' || !name.trim()) return reject('name must be a non-empty string');
  const trimmed = name.trim();
  if (trimmed.length > MAX_HABIT_NAME) return reject(`name must be at most ${MAX_HABIT_NAME} characters`);

  if (typeof target !== 'number' || !Number.isInteger(target) || target < 1 || target > MAX_HABIT_TARGET) {
    return reject(
      `target must be a whole number from 1 to ${MAX_HABIT_TARGET}: the daily count to reach (do_more) or not ` +
      `to exceed (limit), got ${JSON.stringify(target)}`,
    );
  }

  let storedType: 'doMore' | 'limit' = 'doMore';
  if (type !== undefined) {
    if (typeof type !== 'string' || !TYPES[type]) {
      return reject(`type must be "do_more" (reach the target each day) or "limit" (stay at or under it), got ${JSON.stringify(type)}`);
    }
    storedType = TYPES[type]!;
  }

  let storedUnit = '';
  if (unit !== undefined) {
    if (typeof unit !== 'string') return reject(`unit must be a string such as "glasses" or "pages", got ${JSON.stringify(unit)}`);
    storedUnit = unit.trim();
    if (storedUnit.length > MAX_HABIT_UNIT) return reject(`unit must be at most ${MAX_HABIT_UNIT} characters`);
  }

  let scheduledDays = [0, 1, 2, 3, 4, 5, 6];
  if (days_of_week !== undefined) {
    const names = HABIT_WEEKDAYS as readonly string[];
    if (!Array.isArray(days_of_week) || days_of_week.length === 0
      || days_of_week.some((d) => typeof d !== 'string' || !names.includes(d))) {
      return reject(
        `days_of_week must be a non-empty array of ${names.map((d) => JSON.stringify(d)).join(', ')}, ` +
        `got ${JSON.stringify(days_of_week)}. Leave it out for every day.`,
      );
    }
    scheduledDays = [...new Set((days_of_week as string[]).map((d) => names.indexOf(d)))].sort((a, b) => a - b);
  }

  let storedIcon = DEFAULT_HABIT_ICON;
  if (icon !== undefined) {
    if (typeof icon !== 'string' || !HABIT_ICON_NAMES.includes(icon)) {
      return reject(`icon must be one of ${HABIT_ICON_NAMES.join(', ')}, got ${JSON.stringify(icon)}`);
    }
    storedIcon = icon;
  }

  let storedColor = DEFAULT_HABIT_COLOR;
  if (color !== undefined) {
    if (typeof color !== 'string' || !HABIT_COLOR_NAMES.includes(color)) {
      return reject(`color must be one of ${HABIT_COLOR_NAMES.join(', ')}, got ${JSON.stringify(color)}`);
    }
    storedColor = color;
  }

  return {
    ok: true,
    plan: { name: trimmed, type: storedType, target, unit: storedUnit, scheduledDays, icon: storedIcon, color: storedColor },
  };
}

// ── dayglance_log_habit ──────────────────────────────────────────────────────

export interface LogHabitArgs {
  habit_id?: unknown;
  date?: unknown;
  delta?: unknown;
  count?: unknown;
}

/** One day's change: an increment or an absolute count, never both. */
export interface LogHabitPlan {
  habitId: string;
  date: string;
  delta?: number;
  count?: number;
}

export type LogHabitPlanResult =
  | { ok: true; plan: LogHabitPlan }
  | { ok: false; code: 'validation'; message: string };

/** The highest count a day can hold, the target's own bound. */
export const MAX_HABIT_COUNT = MAX_HABIT_TARGET;

const rejectLog = (message: string): LogHabitPlanResult => ({ ok: false, code: 'validation', message });

/**
 * The rules that need no app state: which habit, which day (not after today,
 * as the app never offers one), and the change. `todayStr` is today in the
 * user's zone. Whether the habit takes a count that day (scheduled, created,
 * not archived, not counted by the phone) is src/utils/habitMutations.js's.
 */
export function planLogHabit(args: LogHabitArgs, todayStr: string): LogHabitPlanResult {
  const { habit_id, date, delta, count } = args;
  if (typeof habit_id !== 'string' || !habit_id.trim()) {
    return rejectLog('habit_id must be a non-empty string: an id from dayglance_list_habits');
  }

  let day = todayStr;
  if (date !== undefined) {
    if (typeof date !== 'string' || !isValidLocalDate(date)) {
      return rejectLog(`date must be a real local calendar date in strict YYYY-MM-DD form, got ${JSON.stringify(date)}`);
    }
    if (date > todayStr) {
      return rejectLog(`date ${date} is after today (${todayStr}). A habit is logged for today or a past day, as in the app.`);
    }
    day = date;
  }

  if ((delta === undefined) === (count === undefined)) {
    return rejectLog(
      'Pass exactly one of delta (a change, e.g. 1 for one more glass, -1 to take one back) or count (the day\'s total).',
    );
  }
  if (delta !== undefined) {
    if (typeof delta !== 'number' || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > MAX_HABIT_COUNT) {
      return rejectLog(`delta must be a whole number other than 0, from -${MAX_HABIT_COUNT} to ${MAX_HABIT_COUNT}, got ${JSON.stringify(delta)}`);
    }
    return { ok: true, plan: { habitId: habit_id, date: day, delta } };
  }
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > MAX_HABIT_COUNT) {
    return rejectLog(`count must be a whole number from 0 to ${MAX_HABIT_COUNT}, got ${JSON.stringify(count)}`);
  }
  return { ok: true, plan: { habitId: habit_id, date: day, count } };
}
