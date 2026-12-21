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
