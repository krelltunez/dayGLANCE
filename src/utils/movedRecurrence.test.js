import { describe, expect, it } from 'vitest';
import { getOccurrencesInRange, movedRecurrence } from './recurrenceEngine.js';

// A series moved so that the occurrence on one date falls on another: the
// editor's "All occurrences" for a changed date (packages/agenda-core).
const occ = (recurrence, from, to) => getOccurrencesInRange({ recurrence }, from, to);

describe('movedRecurrence', () => {
  // The owner's case: a yearly task on 1 January, moved to 1 February.
  // MUTATION: drop editedSeriesStart from the result (keep the old start)
  // and this fails: the series stays on 1 January.
  it('moves a yearly series to the new day', () => {
    const rec = movedRecurrence({ type: 'yearly', startDate: '2026-01-01' }, '2027-01-01', '2027-02-01');
    expect(occ(rec, '2027-01-01', '2028-12-31')).toEqual(['2027-02-01', '2028-02-01']);
  });

  it('starts at the new date when it is before the series began', () => {
    const rec = movedRecurrence({ type: 'yearly', startDate: '2027-01-01' }, '2027-01-01', '2026-12-20');
    expect(rec.startDate).toBe('2026-12-20');
    expect(occ(rec, '2026-01-01', '2027-12-31')).toEqual(['2026-12-20', '2027-12-20']);
  });

  // MUTATION: leave daysOfWeek as it was and these fail.
  it('swaps the weekday of a weekly series', () => {
    const rec = movedRecurrence({ type: 'weekly', daysOfWeek: [1], startDate: '2026-12-07' }, '2026-12-21', '2026-12-23');
    expect(rec.daysOfWeek).toEqual([3]);
    expect(occ(rec, '2026-12-28', '2027-01-03')).toEqual(['2026-12-30']);
  });

  it('swaps only that weekday, and never doubles a day the series has', () => {
    const monFri = { type: 'weekly', daysOfWeek: [1, 5], startDate: '2026-12-07' };
    expect(movedRecurrence(monFri, '2026-12-21', '2026-12-23').daysOfWeek).toEqual([3, 5]);
    expect(movedRecurrence(monFri, '2026-12-21', '2026-12-25').daysOfWeek).toEqual([5]);
  });

  it('reads a weekly series without days from its start, as the engine does', () => {
    expect(movedRecurrence({ type: 'weekly', startDate: '2026-12-07' }, '2026-12-21', '2026-12-23').daysOfWeek).toEqual([3]);
  });

  it('keeps an every-2-weeks series in step with the new date', () => {
    const base = { type: 'biweekly', daysOfWeek: [2], startDate: '2026-12-01' };
    expect(occ(base, '2026-12-14', '2026-12-31')).toEqual(['2026-12-15', '2026-12-29']);
    // Moved a week later: every other Tuesday from the 22nd.
    const rec = movedRecurrence(base, '2026-12-15', '2026-12-22');
    expect(occ(rec, '2026-12-14', '2027-01-31')).toEqual(['2026-12-22', '2027-01-05', '2027-01-19']);
  });

  // MUTATION: leave monthDay / monthWeekday as they were and these fail.
  it('moves a monthly series to the new day of the month', () => {
    const rec = movedRecurrence({ type: 'monthly', monthDay: 1, monthWeekday: null, startDate: '2026-01-01' }, '2027-01-01', '2027-01-15');
    expect(rec).toMatchObject({ monthDay: 15, monthWeekday: null });
    expect(occ(rec, '2027-01-01', '2027-03-31')).toEqual(['2027-01-15', '2027-02-15', '2027-03-15']);
  });

  it('moves a monthly-on-a-weekday series to the new date\'s week and weekday', () => {
    // The 2nd Tuesday of January 2027 is the 12th; the 21st is the 3rd Thursday.
    const rec = movedRecurrence({ type: 'monthly', monthDay: null, monthWeekday: { week: 2, day: 2 }, startDate: '2026-01-13' }, '2027-01-12', '2027-01-21');
    expect(rec).toMatchObject({ monthDay: null, monthWeekday: { week: 3, day: 4 } });
    expect(occ(rec, '2027-01-01', '2027-02-28')).toEqual(['2027-01-21', '2027-02-18']);
  });

  it('keeps the end conditions', () => {
    const rec = movedRecurrence({ type: 'weekly', daysOfWeek: [1], startDate: '2026-12-07', endDate: '2027-06-30' }, '2026-12-21', '2026-12-23');
    expect(rec.endDate).toBe('2027-06-30');
  });

  it('leaves a daily series as it is', () => {
    const daily = { type: 'daily', startDate: '2026-12-01' };
    expect(movedRecurrence(daily, '2026-12-21', '2026-12-23')).toBe(daily);
  });
});
