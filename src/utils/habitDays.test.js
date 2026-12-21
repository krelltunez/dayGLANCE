import { describe, expect, it } from 'vitest';
import { habitsForDay, isHabitHandEditable, showsPastHabitRings, yesterdayStr } from './habitDays.js';

// 2026-12-21 is a Monday.
const NOW = new Date(2026, 11, 21, 9, 30);

describe('habitsForDay', () => {
  const daily = { id: 'read', scheduledDays: [0, 1, 2, 3, 4, 5, 6], createdAt: '2026-12-01T08:00:00.000Z' };
  const weekdays = { id: 'gym', scheduledDays: [1, 2, 3, 4, 5], createdAt: '2026-12-01T08:00:00.000Z' };
  const legacy = { id: 'water' };
  const newer = { id: 'walk', scheduledDays: [0, 1, 2, 3, 4, 5, 6], createdAt: '2026-12-21T07:00:00.000Z' };

  it("keeps the habits scheduled on the day's weekday", () => {
    expect(habitsForDay([daily, weekdays], '2026-12-20').map((h) => h.id)).toEqual(['read']); // Sunday
    expect(habitsForDay([daily, weekdays], '2026-12-19').map((h) => h.id)).toEqual(['read']); // Saturday
    expect(habitsForDay([daily, weekdays], '2026-12-18').map((h) => h.id)).toEqual(['read', 'gym']); // Friday
  });

  it('leaves out a habit created after the day, and keeps one with no createdAt', () => {
    expect(habitsForDay([daily, legacy, newer], '2026-12-20').map((h) => h.id)).toEqual(['read', 'water']);
    expect(habitsForDay([daily, legacy, newer], '2026-12-21').map((h) => h.id)).toEqual(['read', 'water', 'walk']);
    expect(habitsForDay([daily], '2026-11-30')).toEqual([]);
  });

  it('is empty without habits or a date', () => {
    expect(habitsForDay(undefined, '2026-12-20')).toEqual([]);
    expect(habitsForDay([daily], '')).toEqual([]);
  });
});

describe('showsPastHabitRings', () => {
  it('shows a past day that has a log', () => {
    expect(showsPastHabitRings('2026-12-10', { '2026-12-10': { read: 1 } }, NOW)).toBe(true);
  });

  it('shows yesterday without a log, so a habit missed at midnight can be filled in', () => {
    expect(yesterdayStr(NOW)).toBe('2026-12-20');
    expect(showsPastHabitRings('2026-12-20', {}, NOW)).toBe(true);
    expect(showsPastHabitRings('2026-12-20', undefined, NOW)).toBe(true);
  });

  it('leaves an older day without a log bare', () => {
    expect(showsPastHabitRings('2026-12-19', {}, NOW)).toBe(false);
  });

  it('never shows today or a future day', () => {
    expect(showsPastHabitRings('2026-12-21', { '2026-12-21': { read: 1 } }, NOW)).toBe(false);
    expect(showsPastHabitRings('2026-12-22', { '2026-12-22': { read: 1 } }, NOW)).toBe(false);
  });

  it('finds yesterday across a month and a year boundary', () => {
    expect(yesterdayStr(new Date(2027, 0, 1, 0, 5))).toBe('2026-12-31');
    expect(showsPastHabitRings('2026-12-31', {}, new Date(2027, 0, 1, 0, 5))).toBe(true);
  });
});

describe('isHabitHandEditable', () => {
  it('lets a hand-logged habit change and keeps a health-synced one read-only', () => {
    expect(isHabitHandEditable({ id: 'read' })).toBe(true);
    expect(isHabitHandEditable({ id: 'steps', source: 'healthConnect' })).toBe(false);
    expect(isHabitHandEditable({ id: 'sleep', source: 'healthKit' })).toBe(false);
    expect(isHabitHandEditable(undefined)).toBe(false);
  });
});
