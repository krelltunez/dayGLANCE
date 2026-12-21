// Habit writes over MCP (#2609), pure in the taskMutations.js style: the
// state-dependent rules for dayglance_create_habit, over the state the MCP
// bridge hands the write model (buildMcpReadState: this user's habits only,
// owner-scoped). The argument rules are electron/mcpHabitArgs.ts.
//
// The habit is stored as the habit editor saves it (useHabits addHabit): its
// own id, createdAt, archived false, and in multi-user mode the owner. Unlike
// addHabit it is stamped lastModified too, as every MCP write is, so sync
// orders it by the write rather than by its creation alone.

import { WRITE_ERROR_CODES } from './taskMutations.js';
import { activeHabitsOf, MAX_ACTIVE_HABITS } from '@glance-apps/dayglance-mcp/model';

const err = (code, message) => ({ ok: false, error: { code, message } });

/** Names compared as a person reads them: case, and runs of spaces, ignored. */
export const habitNameKey = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/**
 * @param state  { habits (this user's), multiUserEnabled, userSyncId }
 * @param p      the plan (name, type, target, unit, scheduledDays, icon,
 *               color), habitId (from the idempotency key, or random) and nowIso
 * @returns { ok, replayed, habit } | { ok: false, error }
 */
export function applyCreateHabit(state, { habitId, name, type, target, unit, scheduledDays, icon, color, nowIso }) {
  const habits = state.habits ?? [];
  // A replayed create (same idempotency key, so the same id) answers with the
  // habit it made, whatever has happened to the list since.
  const existing = habits.find((h) => h && String(h.id) === String(habitId));
  if (existing) return { ok: true, replayed: true, habit: existing };

  const active = activeHabitsOf(state);
  const key = habitNameKey(name);
  const same = active.find((h) => habitNameKey(h.name) === key);
  if (same) {
    return err(WRITE_ERROR_CODES.VALIDATION,
      `There is already a habit named ${JSON.stringify(same.name)} (id ${same.id}). dayGLANCE keeps one habit per ` +
      'name: use that one, or give the new habit a different name.');
  }
  if (active.length >= MAX_ACTIVE_HABITS) {
    return err(WRITE_ERROR_CODES.VALIDATION,
      `The Habits dashboard holds ${MAX_ACTIVE_HABITS} active habits by design, and this user has ${active.length}. ` +
      'Archive one in dayGLANCE (Habits, Manage) to make room.');
  }

  const owner = state.multiUserEnabled && state.userSyncId ? state.userSyncId : null;
  const habit = {
    id: habitId,
    name,
    icon,
    color,
    type,
    target,
    unit: unit ?? '',
    scheduledDays: scheduledDays ?? [0, 1, 2, 3, 4, 5, 6],
    ...(owner ? { ownerSyncId: owner } : {}),
    createdAt: nowIso,
    lastModified: nowIso,
    archived: false,
  };
  return { ok: true, replayed: false, habit };
}

// ── log_habit ────────────────────────────────────────────────────────────────

/** The highest count a day holds (electron/mcpHabitArgs.ts MAX_HABIT_COUNT). */
export const MAX_HABIT_COUNT = 100000;

const WEEKDAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** A habit's count on a day, as the app reads it. */
export const habitCountOn = (habitLogs, date, habitId) => {
  const raw = habitLogs?.[date]?.[habitId];
  return typeof raw === 'number' && raw > 0 ? raw : 0;
};

/**
 * One day's count for a habit, changed as the app's own rings change it: the
 * day's rings (today's dashboard and a past day's popup, src/utils/habitDays.js
 * habitsForDay) hold only the habits scheduled that weekday and already
 * created by then, and a habit the phone counts (HealthKit, Health Connect)
 * takes no hand count, because the next health sync rewrites it. An archived
 * habit is on no day's rings.
 *
 * @param state  { habits (this user's), habitLogs }
 * @param p      { habitId, date, delta } or { habitId, date, count }, from planLogHabit
 * @returns { ok, habit, before, after } | { ok: false, error }
 */
export function applyLogHabit(state, { habitId, date, delta, count }) {
  const habit = (state.habits ?? []).find((h) => h && String(h.id) === String(habitId));
  if (!habit) {
    return err(WRITE_ERROR_CODES.NOT_FOUND, `No habit with id ${JSON.stringify(habitId)}. Ids come from dayglance_list_habits.`);
  }
  const named = JSON.stringify(habit.name);
  if (habit.archived) {
    return err(WRITE_ERROR_CODES.VALIDATION,
      `The habit ${named} is archived, so it is on no day's rings. Restore it in dayGLANCE (Habits, Manage) to log it.`);
  }
  if (habit.source) {
    const phone = habit.source === 'healthKit' ? 'Apple Health' : 'Health Connect';
    return err(WRITE_ERROR_CODES.VALIDATION,
      `The habit ${named} is counted by the phone (${phone}): the next health sync rewrites its count, so dayGLANCE ` +
      'takes no hand count for it, in the app or here.');
  }
  const created = String(habit.createdAt ?? '').slice(0, 10);
  if (created && date < created) {
    return err(WRITE_ERROR_CODES.VALIDATION, `The habit ${named} was created on ${created}; ${date} is before it.`);
  }
  const days = Array.isArray(habit.scheduledDays) ? habit.scheduledDays : EVERY_DAY;
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (!days.includes(weekday)) {
    return err(WRITE_ERROR_CODES.VALIDATION,
      `The habit ${named} is not scheduled on ${WEEKDAY_NAMES[weekday]} (${date}): its days are ` +
      `${days.map((d) => WEEKDAY_NAMES[d]).join(', ')}. The app offers it only on those days.`);
  }
  const before = habitCountOn(state.habitLogs, date, habit.id);
  const wanted = delta !== undefined ? before + delta : count;
  const after = Math.min(MAX_HABIT_COUNT, Math.max(0, wanted));
  return { ok: true, habit, before, after };
}
