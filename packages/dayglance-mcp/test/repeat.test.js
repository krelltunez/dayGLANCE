// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { recurrenceToWire } from '../src/repeat.js';

// The round trip through the write side's parseRepeat is tested with it
// (electron/mcpRepeatArgs.test.ts), where the write tools live for now.

describe('recurrenceToWire', () => {
  it('spells out the engine defaults taken from the start date', () => {
    // 2026-10-12 is a Monday.
    expect(recurrenceToWire({ type: 'weekly', startDate: '2026-10-12' }))
      .toEqual({ frequency: 'weekly', days_of_week: ['mon']});
    expect(recurrenceToWire({ type: 'monthly', monthDay: null, monthWeekday: null, startDate: '2026-10-12' }))
      .toEqual({ frequency: 'monthly', day_of_month: 12});
  });

  it('reports the nth weekday, the end and the count', () => {
    expect(recurrenceToWire({
      type: 'monthly', monthDay: null, monthWeekday: { week: 2, day: 1 },
      endDate: '2027-06-30', maxOccurrences: 8, startDate: '2026-10-12',
    })).toEqual({
      frequency: 'monthly', nth_weekday: { week: 2, day: 'mon' }, until: '2027-06-30', count: 8
    });
  });

  // What a read reports is what a write accepts back (parseRepeat).
  it('reports a spacing of more than one period, and none on biweekly', () => {
    expect(recurrenceToWire({ type: 'monthly', interval: 3, monthDay: 15, monthWeekday: null, startDate: '2026-10-15' }))
      .toEqual({ frequency: 'monthly', day_of_month: 15, interval: 3 });
    expect(recurrenceToWire({ type: 'daily', interval: 10, startDate: '2026-10-15' })).toEqual({ frequency: 'daily', interval: 10 });
    expect(recurrenceToWire({ type: 'daily', interval: 1, startDate: '2026-10-15' })).toEqual({ frequency: 'daily' });
    expect(recurrenceToWire({ type: 'biweekly', daysOfWeek: [2], startDate: '2026-10-13' }))
      .toEqual({ frequency: 'biweekly', days_of_week: ['tue'] });
  });

  it('is null without a pattern', () => {
    expect(recurrenceToWire(undefined)).toBeNull();
    expect(recurrenceToWire({})).toBeNull();
  });
});
