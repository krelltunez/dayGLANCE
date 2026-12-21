import { describe, it, expect, vi } from 'vitest';
import { applyCreateHabit, habitNameKey } from './habitMutations.js';
import { handleMcpWrite, isWriteMethod } from './mcpWriteModel.js';

// dayglance_create_habit in the renderer (#2609): the rules that need the
// user's habits, and the round trip through the write dispatcher and undo.
const NOW = '2026-10-04T12:00:00.000Z';
const PLAN = { name: 'Read', type: 'doMore', target: 20, unit: 'pages', scheduledDays: [1, 5], icon: 'BookOpen', color: 'green' };
const H = (id, name, over = {}) => ({ id, name, type: 'doMore', target: 1, unit: '', icon: 'Target', color: 'blue', archived: false, createdAt: NOW, ...over });

describe('applyCreateHabit', () => {
  it('stores the habit as the editor does, stamped, unowned in single-user mode', () => {
    const r = applyCreateHabit({ habits: [] }, { habitId: 'h-new', ...PLAN, nowIso: NOW });
    expect(r).toEqual({
      ok: true,
      replayed: false,
      habit: { id: 'h-new', ...PLAN, createdAt: NOW, lastModified: NOW, archived: false },
    });
  });

  it('belongs to the connected user in multi-user mode', () => {
    const r = applyCreateHabit({ habits: [], multiUserEnabled: true, userSyncId: 'me' }, { habitId: 'h', ...PLAN, nowIso: NOW });
    expect(r.habit.ownerSyncId).toBe('me');
    expect(applyCreateHabit({ habits: [], multiUserEnabled: false, userSyncId: 'me' }, { habitId: 'h', ...PLAN, nowIso: NOW }).habit)
      .not.toHaveProperty('ownerSyncId');
  });

  it('refuses a name an active habit already has, naming it; an archived one\'s name is free', () => {
    const r = applyCreateHabit({ habits: [H('h1', '  read ')] }, { habitId: 'h2', ...PLAN, nowIso: NOW });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('validation');
    expect(r.error.message).toMatch(/already a habit named "  read " \(id h1\)/);
    expect(applyCreateHabit({ habits: [H('h1', 'Read', { archived: true })] }, { habitId: 'h2', ...PLAN, nowIso: NOW }).ok).toBe(true);
    expect(habitNameKey('  Drink   WATER ')).toBe('drink water');
  });

  it('refuses a ninth active habit by design; archived ones do not count', () => {
    const eight = Array.from({ length: 8 }, (_, i) => H(`h${i}`, `Habit ${i}`));
    const r = applyCreateHabit({ habits: eight }, { habitId: 'h9', ...PLAN, nowIso: NOW });
    expect(r.ok).toBe(false);
    expect(r.error.message).toMatch(/holds 8 active habits by design, and this user has 8\. Archive one/);
    const sevenAndArchived = [...eight.slice(0, 7), H('old', 'Old', { archived: true })];
    expect(applyCreateHabit({ habits: sevenAndArchived }, { habitId: 'h9', ...PLAN, nowIso: NOW }).ok).toBe(true);
  });

  it('a replay answers with the habit it made, even when the list is full now', () => {
    const made = H('h-new', 'Read');
    const full = [made, ...Array.from({ length: 7 }, (_, i) => H(`h${i}`, `Habit ${i}`))];
    expect(applyCreateHabit({ habits: full }, { habitId: 'h-new', ...PLAN, nowIso: NOW })).toEqual({ ok: true, replayed: true, habit: made });
  });
});

describe('create_habit through the write dispatcher', () => {
  const setters = () => ({ setHabits: vi.fn(), deleteHabit: vi.fn(), setTasks: vi.fn(), setUnscheduledTasks: vi.fn(), setRecurringTasks: vi.fn(), setRecycleBin: vi.fn() });
  const state = (over = {}) => ({ tasks: [], unscheduledTasks: [], habits: [], habitLogs: {}, habitsEnabled: true, todayDate: '2026-10-04', timeZone: 'UTC', ...over });

  it('is a write method', () => {
    expect(isWriteMethod('create_habit')).toBe(true);
  });

  it('appends through setHabits, answers in the read shape, and reverses as remove_created_habit', () => {
    const s = setters();
    const r = handleMcpWrite(state(), s, { method: 'create_habit', params: { habitId: 'h-new', ...PLAN } });
    expect(r.ok).toBe(true);
    expect(s.setHabits).toHaveBeenCalledTimes(1);
    const next = s.setHabits.mock.calls[0][0]([H('h0', 'Water')]);
    expect(next.map((h) => h.id)).toEqual(['h0', 'h-new']);
    expect(r.data).toEqual({
      habit: expect.objectContaining({ id: 'h-new', name: 'Read', type: 'do_more', days_of_week: ['mon', 'fri'], count: 0, met: false, scheduled: false }),
      habits_enabled: true,
      replayed: false,
    });
    expect(r.undo).toEqual({ summary: 'Created habit “Read”', op: { kind: 'remove_created_habit', habitId: 'h-new' } });
  });

  it('a refusal changes nothing and journals nothing', () => {
    const s = setters();
    const r = handleMcpWrite(state({ habits: [H('h1', 'Read')] }), s, { method: 'create_habit', params: { habitId: 'h2', ...PLAN } });
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty('undo');
    expect(s.setHabits).not.toHaveBeenCalled();
  });

  it('a replay writes nothing and carries no undo', () => {
    const s = setters();
    const r = handleMcpWrite(state({ habits: [H('h-new', 'Read')] }), s, { method: 'create_habit', params: { habitId: 'h-new', ...PLAN } });
    expect(r.data.replayed).toBe(true);
    expect(r).not.toHaveProperty('undo');
    expect(s.setHabits).not.toHaveBeenCalled();
  });

  it('with Habits turned off it is saved all the same, with a note to tell the user', () => {
    const s = setters();
    const r = handleMcpWrite(state({ habitsEnabled: false }), s, { method: 'create_habit', params: { habitId: 'h-new', ...PLAN } });
    expect(r.ok).toBe(true);
    expect(s.setHabits).toHaveBeenCalledTimes(1);
    expect(r.data.habits_enabled).toBe(false);
    expect(r.data.note).toMatch(/turned off in dayGLANCE Settings/);
  });

  it('undo deletes the habit through the app\'s delete (its tombstone); one already gone is skipped', () => {
    const s = setters();
    const r = handleMcpWrite(state({ habits: [H('h-new', 'Read')] }), s, {
      method: 'undo_mcp_writes',
      params: { ops: [{ kind: 'remove_created_habit', habitId: 'h-new' }, { kind: 'remove_created_habit', habitId: 'gone' }] },
    });
    expect(r).toEqual({ ok: true, data: { undone: 1, skipped: 1 } });
    expect(s.deleteHabit).toHaveBeenCalledTimes(1);
    expect(s.deleteHabit).toHaveBeenCalledWith('h-new');
  });
});
