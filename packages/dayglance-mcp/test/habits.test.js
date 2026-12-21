import { describe, it, expect } from 'vitest';
import { habitItem, buildHabits, activeHabitsOf, HABIT_WEEKDAYS, MAX_ACTIVE_HABITS } from '../src/habits.js';

// #2609: the Habits tracker on the read surface. 2026-10-04 is a Sunday.
const SUNDAY = '2026-10-04';
const MONDAY = '2026-10-05';

const H = (over = {}) => ({
  id: 'h1', name: 'Water', type: 'doMore', target: 8, unit: 'glasses', icon: 'Droplets', color: 'blue',
  archived: false, createdAt: '2026-09-01T08:00:00Z', ...over,
});

describe('habitItem', () => {
  it('reports the stored habit under wire names, with no count fields without a date', () => {
    expect(habitItem(H(), { timeZone: 'UTC' })).toEqual({
      id: 'h1', name: 'Water', type: 'do_more', target: 8, unit: 'glasses',
      days_of_week: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      icon: 'Droplets', color: 'blue', source: 'manual',
      created_at: { date: '2026-09-01', time: '08:00' },
    });
  });

  it('a do-more habit is met when the count reaches the target, a limit while it stays at or under it', () => {
    const logs = { [SUNDAY]: { h1: 7, h2: 2 } };
    expect(habitItem(H(), { date: SUNDAY, habitLogs: logs })).toMatchObject({ count: 7, met: false });
    expect(habitItem(H(), { date: SUNDAY, habitLogs: { [SUNDAY]: { h1: 8 } } })).toMatchObject({ count: 8, met: true });
    const limit = H({ id: 'h2', type: 'limit', target: 2 });
    expect(habitItem(limit, { date: SUNDAY, habitLogs: logs })).toMatchObject({ type: 'limit', count: 2, met: true });
    expect(habitItem(limit, { date: SUNDAY, habitLogs: { [SUNDAY]: { h2: 3 } } })).toMatchObject({ count: 3, met: false });
    // Nothing logged is a zero: a limit habit is met, a do-more one is not.
    expect(habitItem(limit, { date: MONDAY, habitLogs: logs })).toMatchObject({ count: 0, met: true });
    expect(habitItem(H(), { date: MONDAY, habitLogs: {} })).toMatchObject({ count: 0, met: false });
  });

  it('a habit stored without a type is judged a limit, as the app\'s streaks judge it', () => {
    expect(habitItem(H({ type: undefined, target: 1 }), { date: SUNDAY, habitLogs: {} })).toMatchObject({ type: 'limit', met: true });
  });

  it('scheduled follows the habit\'s days; missing days mean every day', () => {
    const weekdays = H({ scheduledDays: [5, 1, 1, 3] });
    expect(habitItem(weekdays).days_of_week).toEqual(['mon', 'wed', 'fri']);
    expect(habitItem(weekdays, { date: SUNDAY }).scheduled).toBe(false);
    expect(habitItem(weekdays, { date: MONDAY }).scheduled).toBe(true);
    expect(habitItem(H({ scheduledDays: undefined }), { date: SUNDAY }).scheduled).toBe(true);
  });

  it('names the phone source, nulls an empty unit, and marks an archived habit', () => {
    expect(habitItem(H({ source: 'healthKit' })).source).toBe('health_kit');
    expect(habitItem(H({ source: 'healthConnect' })).source).toBe('health_connect');
    expect(habitItem(H({ unit: '' })).unit).toBeNull();
    expect(habitItem(H({ archived: true })).archived).toBe(true);
    expect(habitItem(H())).not.toHaveProperty('archived');
  });
});

describe('buildHabits', () => {
  const state = {
    todayDate: SUNDAY,
    timeZone: 'UTC',
    habitsEnabled: true,
    habits: [H({ id: 'a' }), H({ id: 'old', archived: true }), H({ id: 'b', name: 'Read' })],
    habitLogs: { [SUNDAY]: { a: 3 } },
  };

  it('lists the active habits in stored order, for today by default', () => {
    const r = buildHabits(state);
    expect(r.habits_enabled).toBe(true);
    expect(r.date).toBe(SUNDAY);
    expect(r.habits.map((h) => h.id)).toEqual(['a', 'b']);
    expect(r.habits[0].count).toBe(3);
  });

  it('puts archived habits after the active ones only when asked, and reads another date', () => {
    const r = buildHabits(state, { include_archived: true, date: MONDAY });
    expect(r.habits.map((h) => h.id)).toEqual(['a', 'b', 'old']);
    expect(r.date).toBe(MONDAY);
    expect(r.habits[0].count).toBe(0);
  });

  it('says when Habits is turned off, and still lists them', () => {
    const r = buildHabits({ ...state, habitsEnabled: false });
    expect(r.habits_enabled).toBe(false);
    expect(r.habits).toHaveLength(2);
    expect(buildHabits({ todayDate: SUNDAY })).toEqual({ habits_enabled: false, date: SUNDAY, habits: [] });
  });
});

describe('the vocabulary', () => {
  it('weekdays are Sunday first, and the active cap is the dashboard\'s 8', () => {
    expect(HABIT_WEEKDAYS).toEqual(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
    expect(MAX_ACTIVE_HABITS).toBe(8);
    expect(activeHabitsOf({ habits: [H(), H({ id: 'x', archived: true }), null] })).toHaveLength(1);
  });
});
