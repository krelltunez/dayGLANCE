import { describe, it, expect } from 'vitest';
import { planCreateHabit, MAX_HABIT_TARGET, MAX_HABIT_NAME, MAX_HABIT_UNIT } from './mcpHabitArgs.js';

// dayglance_create_habit's argument rules (#2609): the habit as the editor
// saves it, and every wrong value answered with what is accepted.
const plan = (args: Record<string, unknown>) => planCreateHabit(args);
const message = (args: Record<string, unknown>) => {
  const r = plan(args);
  if (r.ok) throw new Error('expected a rejection');
  expect(r.code).toBe('validation');
  return r.message;
};

describe('planCreateHabit', () => {
  it('defaults: do-more, no unit, every day, the Target icon in blue', () => {
    expect(plan({ name: 'Read', target: 1 })).toEqual({
      ok: true,
      plan: { name: 'Read', type: 'doMore', target: 1, unit: '', scheduledDays: [0, 1, 2, 3, 4, 5, 6], icon: 'Target', color: 'blue' },
    });
  });

  it('maps the wire names to the stored ones, trims, and sorts the days without repeats', () => {
    expect(plan({
      name: '  No soda ', target: 1, type: 'limit', unit: ' cans ', days_of_week: ['sat', 'mon', 'sat'], icon: 'CupSoda', color: 'red',
    })).toEqual({
      ok: true,
      plan: { name: 'No soda', type: 'limit', target: 1, unit: 'cans', scheduledDays: [1, 6], icon: 'CupSoda', color: 'red' },
    });
  });

  it('name: required, non-empty, bounded', () => {
    expect(message({ target: 1 })).toMatch(/^name must be a non-empty string/);
    expect(message({ name: '   ', target: 1 })).toMatch(/^name must be a non-empty string/);
    expect(message({ name: 'x'.repeat(MAX_HABIT_NAME + 1), target: 1 })).toMatch(/at most 200/);
  });

  it('target: a whole number from 1 to the cap', () => {
    for (const target of [undefined, 0, -1, 1.5, '3', MAX_HABIT_TARGET + 1]) {
      expect(message({ name: 'Read', target })).toMatch(/^target must be a whole number from 1 to 100000/);
    }
    expect(plan({ name: 'Steps', target: MAX_HABIT_TARGET }).ok).toBe(true);
  });

  it('type, days, icon and colour: a wrong value is answered with what is accepted', () => {
    expect(message({ name: 'R', target: 1, type: 'doMore' })).toMatch(/"do_more".*"limit"/);
    expect(message({ name: 'R', target: 1, days_of_week: [] })).toMatch(/non-empty array of "sun", "mon"/);
    expect(message({ name: 'R', target: 1, days_of_week: ['Monday'] })).toMatch(/Leave it out for every day/);
    expect(message({ name: 'R', target: 1, days_of_week: 'mon' })).toMatch(/^days_of_week/);
    expect(message({ name: 'R', target: 1, icon: 'droplets' })).toMatch(/^icon must be one of Droplets, Footprints/);
    expect(message({ name: 'R', target: 1, color: 'teal' })).toMatch(/^color must be one of blue, green/);
  });

  it('unit: a string, bounded', () => {
    expect(message({ name: 'R', target: 1, unit: 3 })).toMatch(/^unit must be a string/);
    expect(message({ name: 'R', target: 1, unit: 'x'.repeat(MAX_HABIT_UNIT + 1) })).toMatch(/at most 40/);
  });
});
