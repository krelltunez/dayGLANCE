import { describe, it, expect, vi } from 'vitest';
import { applyCreateHabit, applyLogHabit, habitCountOn, habitNameKey, MAX_HABIT_COUNT } from './habitMutations.js';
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

// dayglance_log_habit in the renderer: the rules that need the habit, the
// count through the setter the past-day popup uses, and the guarded undo.
describe('applyLogHabit', () => {
  const st = (habits, habitLogs = {}) => ({ habits, habitLogs });
  // 2026-10-04 is a Sunday.
  const DAY = '2026-10-04';

  it('adds a delta to the day\'s count, or sets the count, clamped to 0..MAX', () => {
    const s = st([H('h1', 'Water', { createdAt: '2026-09-01T08:00:00.000Z' })], { [DAY]: { h1: 2 } });
    expect(applyLogHabit(s, { habitId: 'h1', date: DAY, delta: 1 })).toMatchObject({ ok: true, before: 2, after: 3 });
    expect(applyLogHabit(s, { habitId: 'h1', date: DAY, delta: -5 })).toMatchObject({ ok: true, before: 2, after: 0 });
    expect(applyLogHabit(s, { habitId: 'h1', date: DAY, count: 7 })).toMatchObject({ ok: true, before: 2, after: 7 });
    expect(applyLogHabit(s, { habitId: 'h1', date: DAY, delta: MAX_HABIT_COUNT })).toMatchObject({ after: MAX_HABIT_COUNT });
    // Nothing logged that day counts as 0.
    expect(applyLogHabit(s, { habitId: 'h1', date: '2026-10-03', delta: 1 })).toMatchObject({ before: 0, after: 1 });
  });

  it('an unknown id is not_found', () => {
    expect(applyLogHabit(st([]), { habitId: 'nope', date: DAY, delta: 1 })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('refuses a habit the phone counts, an archived one, a day it is not set for, and a day before it was created', () => {
    const msg = (habit, date = DAY) => {
      const r = applyLogHabit(st([habit]), { habitId: habit.id, date, delta: 1 });
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe('validation');
      return r.error.message;
    };
    expect(msg(H('h1', 'Steps', { source: 'healthConnect' }))).toMatch(/counted by the phone \(Health Connect\).*next health sync rewrites/);
    expect(msg(H('h1', 'Steps', { source: 'healthKit' }))).toMatch(/Apple Health/);
    expect(msg(H('h1', 'Water', { archived: true }))).toMatch(/archived/);
    expect(msg(H('h1', 'Gym', { scheduledDays: [1, 3, 5] }))).toMatch(/not scheduled on sun \(2026-10-04\): its days are mon, wed, fri/);
    expect(msg(H('h1', 'Water'), '2026-10-01')).toMatch(/created on 2026-10-04; 2026-10-01 is before it/);
  });

  it('habitCountOn reads a missing or bad entry as 0', () => {
    expect(habitCountOn({ [DAY]: { h1: 4 } }, DAY, 'h1')).toBe(4);
    expect(habitCountOn({ [DAY]: { h1: -2 } }, DAY, 'h1')).toBe(0);
    expect(habitCountOn({}, DAY, 'h1')).toBe(0);
    expect(habitCountOn(undefined, DAY, 'h1')).toBe(0);
  });
});

describe('log_habit through the write dispatcher', () => {
  const setters = () => ({ setHabits: vi.fn(), deleteHabit: vi.fn(), setHabitCountOn: vi.fn(), setTasks: vi.fn(), setUnscheduledTasks: vi.fn(), setRecurringTasks: vi.fn(), setRecycleBin: vi.fn() });
  const water = H('h1', 'Water', { target: 8 });
  const state = (over = {}) => ({ tasks: [], unscheduledTasks: [], habits: [water], habitLogs: { '2026-10-04': { h1: 7 } }, habitsEnabled: true, todayDate: '2026-10-04', timeZone: 'UTC', ...over });

  it('is a write method', () => {
    expect(isWriteMethod('log_habit')).toBe(true);
  });

  it('writes through setHabitCountOn and answers with the habit as the list reports it for that date', () => {
    const s = setters();
    const r = handleMcpWrite(state(), s, { method: 'log_habit', params: { habitId: 'h1', date: '2026-10-04', delta: 1 } });
    expect(r.ok).toBe(true);
    expect(s.setHabitCountOn).toHaveBeenCalledWith('2026-10-04', 'h1', 8);
    expect(s.setHabits).not.toHaveBeenCalled();
    expect(r.data).toEqual({
      habit: expect.objectContaining({ id: 'h1', name: 'Water', target: 8, count: 8, scheduled: true, met: true }),
      previous_count: 7,
      changed: true,
      habits_enabled: true,
    });
    expect(r.undo).toEqual({
      summary: 'Logged habit “Water” for 2026-10-04: 7 → 8',
      op: { kind: 'restore_habit_count', habitId: 'h1', date: '2026-10-04', before: 7, after: 8 },
    });
  });

  it('a count that is already that writes nothing and journals nothing', () => {
    const s = setters();
    const r = handleMcpWrite(state(), s, { method: 'log_habit', params: { habitId: 'h1', date: '2026-10-04', count: 7 } });
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ changed: false, previous_count: 7, habit: { count: 7 } });
    expect(r).not.toHaveProperty('undo');
    expect(s.setHabitCountOn).not.toHaveBeenCalled();
  });

  it('a refusal writes nothing and journals nothing', () => {
    const s = setters();
    const r = handleMcpWrite(state({ habits: [{ ...water, source: 'healthKit' }] }), s, { method: 'log_habit', params: { habitId: 'h1', date: '2026-10-04', delta: 1 } });
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty('undo');
    expect(s.setHabitCountOn).not.toHaveBeenCalled();
  });

  it('with Habits turned off it is saved all the same, with a note to tell the user', () => {
    const s = setters();
    const r = handleMcpWrite(state({ habitsEnabled: false }), s, { method: 'log_habit', params: { habitId: 'h1', date: '2026-10-04', delta: 1 } });
    expect(s.setHabitCountOn).toHaveBeenCalledTimes(1);
    expect(r.data.habits_enabled).toBe(false);
    expect(r.data.note).toMatch(/turned off in dayGLANCE Settings/);
  });

  it('undo puts the count back while it is still what the write left, and skips it once it changed', () => {
    const op = { kind: 'restore_habit_count', habitId: 'h1', date: '2026-10-04', before: 7, after: 8 };
    const s = setters();
    const r = handleMcpWrite(state({ habitLogs: { '2026-10-04': { h1: 8 } } }), s, { method: 'undo_mcp_writes', params: { ops: [op] } });
    expect(r).toEqual({ ok: true, data: { undone: 1, skipped: 0 } });
    expect(s.setHabitCountOn).toHaveBeenCalledWith('2026-10-04', 'h1', 7);

    // A tap since (8 → 9): the user's count stands.
    const s2 = setters();
    const r2 = handleMcpWrite(state({ habitLogs: { '2026-10-04': { h1: 9 } } }), s2, { method: 'undo_mcp_writes', params: { ops: [op] } });
    expect(r2).toEqual({ ok: true, data: { undone: 0, skipped: 1 } });
    expect(s2.setHabitCountOn).not.toHaveBeenCalled();

    // A habit deleted since is skipped too.
    const s3 = setters();
    const r3 = handleMcpWrite(state({ habits: [], habitLogs: { '2026-10-04': { h1: 8 } } }), s3, { method: 'undo_mcp_writes', params: { ops: [op] } });
    expect(r3).toEqual({ ok: true, data: { undone: 0, skipped: 1 } });
  });

  it('two logged counts unwind newest first, each finding the count the later reversal put back', () => {
    const s = setters();
    const ops = [
      { kind: 'restore_habit_count', habitId: 'h1', date: '2026-10-04', before: 8, after: 9 },
      { kind: 'restore_habit_count', habitId: 'h1', date: '2026-10-04', before: 7, after: 8 },
    ];
    const r = handleMcpWrite(state({ habitLogs: { '2026-10-04': { h1: 9 } } }), s, { method: 'undo_mcp_writes', params: { ops } });
    expect(r).toEqual({ ok: true, data: { undone: 2, skipped: 0 } });
    expect(s.setHabitCountOn.mock.calls).toEqual([['2026-10-04', 'h1', 8], ['2026-10-04', 'h1', 7]]);
  });
});
