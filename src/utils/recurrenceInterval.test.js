import { describe, expect, it } from 'vitest';
import {
  MAX_RECURRENCE_INTERVAL, editedSeriesStart, getOccurrencesInRange, movedRecurrence, recurrenceInterval,
  recurrenceUnit, seriesTakesDate, setRecurrenceEvery, toggleRecurrenceDay,
} from './recurrenceEngine.js';

// A series every N days, weeks, months or years (`recurrence.interval`,
// packages/agenda-core/src/recurrence.js): quarterly, every two months, every
// ten days. Its phase comes from the start date.
const occ = (recurrence, from, to, extra = {}) => getOccurrencesInRange({ recurrence, ...extra }, from, to);

describe('recurrenceInterval', () => {
  it('is 1 with none, 2 for biweekly, and the stored number otherwise', () => {
    expect(recurrenceInterval({ type: 'monthly' })).toBe(1);
    expect(recurrenceInterval({ type: 'biweekly' })).toBe(2);
    expect(recurrenceInterval({ type: 'monthly', interval: 3 })).toBe(3);
    expect(recurrenceInterval(null)).toBe(1);
  });

  // MUTATION: accept any number and a damaged row expands on a guess.
  it.each([0, -2, 1.5, '3', NaN, MAX_RECURRENCE_INTERVAL + 1])('reads %s as 1, never as a guess', (interval) => {
    expect(recurrenceInterval({ type: 'daily', interval })).toBe(1);
  });
});

describe('occurrences every N periods', () => {
  // The request: quarterly and every two months could not be set.
  it('quarterly: every 3 months on the day', () => {
    expect(occ({ type: 'monthly', interval: 3, monthDay: 15, startDate: '2026-01-15' }, '2026-01-01', '2027-01-31'))
      .toEqual(['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15', '2027-01-15']);
  });

  it('every 2 months, counted from the start\'s own month', () => {
    expect(occ({ type: 'monthly', interval: 2, monthDay: 10, startDate: '2026-02-10' }, '2026-01-01', '2026-12-31'))
      .toEqual(['2026-02-10', '2026-04-10', '2026-06-10', '2026-08-10', '2026-10-10', '2026-12-10']);
  });

  it('holds a day the month lacks to its last day, and does not drift from it', () => {
    expect(occ({ type: 'monthly', interval: 3, monthDay: 31, startDate: '2026-01-31' }, '2026-01-01', '2026-12-31'))
      .toEqual(['2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31']);
  });

  it('skips a month without the fifth weekday and stays on its phase', () => {
    // Fifth Fridays: Jan 30 2026 has one; Mar and May (on phase) follow.
    const dates = occ({ type: 'monthly', interval: 2, monthDay: null, monthWeekday: { week: 5, day: 5 }, startDate: '2026-01-30' },
      '2026-01-01', '2026-12-31');
    expect(dates).toEqual(['2026-01-30', '2026-05-29', '2026-07-31']);
  });

  it('every 10 days', () => {
    expect(occ({ type: 'daily', interval: 10, startDate: '2026-03-01' }, '2026-03-01', '2026-04-05'))
      .toEqual(['2026-03-01', '2026-03-11', '2026-03-21', '2026-03-31']);
  });

  it('every 3 weeks on the chosen days', () => {
    expect(occ({ type: 'weekly', interval: 3, daysOfWeek: [1, 4], startDate: '2026-03-02' }, '2026-03-01', '2026-04-30'))
      .toEqual(['2026-03-02', '2026-03-05', '2026-03-23', '2026-03-26', '2026-04-13', '2026-04-16']);
  });

  it('weekly with interval 2 is biweekly', () => {
    const range = ['2026-03-01', '2026-06-30'];
    expect(occ({ type: 'weekly', interval: 2, daysOfWeek: [2], startDate: '2026-03-03' }, ...range))
      .toEqual(occ({ type: 'biweekly', daysOfWeek: [2], startDate: '2026-03-03' }, ...range));
  });

  it('every 2 years on the start\'s day', () => {
    expect(occ({ type: 'yearly', interval: 2, startDate: '2026-05-04' }, '2026-01-01', '2031-12-31'))
      .toEqual(['2026-05-04', '2028-05-04', '2030-05-04']);
  });

  // The engine jumps to the range instead of walking from the start. A range
  // far ahead has to be the same dates a walk from the start would reach.
  // MUTATION: jump to rangeStart itself (the daily series' old fast-forward)
  // and the every-N-days series lands off its phase.
  it.each([
    { type: 'daily', interval: 7 },
    { type: 'daily', interval: 10 },
    { type: 'weekly', interval: 3, daysOfWeek: [0, 3, 6] },
    { type: 'monthly', interval: 3, monthDay: 31 },
    { type: 'yearly', interval: 2 },
  ])('a far range matches the walk from the start: %o', (pattern) => {
    const recurrence = { ...pattern, startDate: '2024-01-31' };
    const whole = occ(recurrence, '2024-01-31', '2032-12-31');
    for (const [from, to] of [['2027-03-05', '2027-09-17'], ['2030-01-01', '2031-06-30'], ['2026-02-28', '2026-03-01']]) {
      expect(occ(recurrence, from, to)).toEqual(whole.filter((d) => d >= from && d <= to));
    }
  });

  it('counts occurrences from the start, across the jump, for "after N times"', () => {
    const recurrence = { type: 'daily', interval: 10, startDate: '2026-01-01', maxOccurrences: 4 };
    // Jan 1, 11, 21, 31: the fourth is the last.
    expect(occ(recurrence, '2026-01-25', '2026-03-31')).toEqual(['2026-01-31']);
    expect(occ(recurrence, '2026-02-01', '2026-12-31')).toEqual([]);
  });

  it('a skipped occurrence still takes its turn', () => {
    const recurrence = { type: 'monthly', interval: 3, monthDay: 1, startDate: '2026-01-01', maxOccurrences: 3 };
    expect(occ(recurrence, '2026-01-01', '2027-12-31', { exceptions: { '2026-04-01': { skipped: true } } }))
      .toEqual(['2026-01-01', '2026-07-01']);
  });
});

describe('setRecurrenceEvery', () => {
  it('counts the pattern it has in the same unit, keeping its day', () => {
    const rec = { type: 'monthly', monthDay: 24, monthWeekday: null, startDate: '2026-12-24', endDate: '2028-01-01' };
    expect(setRecurrenceEvery(rec, 'month', 3, '2026-12-24'))
      .toEqual({ type: 'monthly', monthDay: 24, monthWeekday: null, startDate: '2026-12-24', endDate: '2028-01-01', interval: 3 });
  });

  it('takes the pattern from the date on a change of unit, as the presets do', () => {
    // 2026-12-24 is a Thursday.
    expect(setRecurrenceEvery({ type: 'daily', maxOccurrences: 5 }, 'week', 3, '2026-12-24'))
      .toEqual({ type: 'weekly', daysOfWeek: [4], maxOccurrences: 5, interval: 3 });
    expect(setRecurrenceEvery(null, 'month', 2, '2026-12-24'))
      .toEqual({ type: 'monthly', monthDay: 24, monthWeekday: null, interval: 2 });
    expect(setRecurrenceEvery({ type: 'weekly', daysOfWeek: [1, 3] }, 'year', 1, '2026-12-24')).toEqual({ type: 'yearly' });
  });

  // MUTATION: write {type: 'weekly', interval: 2} and a build that knows no
  // interval shows the series every week.
  it('writes every 2 weeks as biweekly, the type earlier builds read', () => {
    expect(setRecurrenceEvery({ type: 'weekly', daysOfWeek: [1, 3] }, 'week', 2, '2026-12-24'))
      .toEqual({ type: 'biweekly', daysOfWeek: [1, 3] });
    expect(setRecurrenceEvery({ type: 'biweekly', daysOfWeek: [1] }, 'week', 4, '2026-12-24'))
      .toEqual({ type: 'weekly', daysOfWeek: [1], interval: 4 });
    expect(setRecurrenceEvery({ type: 'biweekly', daysOfWeek: [1] }, 'week', 1, '2026-12-24'))
      .toEqual({ type: 'weekly', daysOfWeek: [1] });
  });

  it('every 1 carries no interval, and the count is held to its range', () => {
    expect(setRecurrenceEvery({ type: 'monthly', monthDay: 5, interval: 3 }, 'month', 1, '2026-12-05')).toEqual({ type: 'monthly', monthDay: 5 });
    expect(setRecurrenceEvery({ type: 'daily' }, 'day', 500, '2026-12-05').interval).toBe(MAX_RECURRENCE_INTERVAL);
    expect(setRecurrenceEvery({ type: 'daily' }, 'day', 0, '2026-12-05')).toEqual({ type: 'daily' });
    expect(setRecurrenceEvery({ type: 'daily' }, 'day', 'x', '2026-12-05')).toEqual({ type: 'daily' });
  });

  it('names the unit of each type', () => {
    expect(['daily', 'weekly', 'biweekly', 'monthly', 'yearly'].map((type) => recurrenceUnit({ type })))
      .toEqual(['day', 'week', 'week', 'month', 'year']);
    expect(recurrenceUnit(null)).toBeNull();
  });
});

describe('the weekday grid and a spacing', () => {
  it('keeps the spacing of a weekly series when a day is added', () => {
    expect(toggleRecurrenceDay({ type: 'weekly', interval: 3, daysOfWeek: [1] }, 3, '2026-12-21'))
      .toEqual({ type: 'weekly', interval: 3, daysOfWeek: [1, 3] });
  });

  // MUTATION: keep `interval` and every 3 months becomes every 3 weeks.
  it('drops the spacing when a tapped day turns another pattern weekly', () => {
    expect(toggleRecurrenceDay({ type: 'monthly', interval: 3, monthDay: 5 }, 3, '2026-12-21'))
      .toEqual({ type: 'weekly', daysOfWeek: [3] });
  });
});

// A pattern edited from one occurrence keeps that occurrence: the start moves
// forward onto the new pattern's phase, never earlier than the series began.
describe('editedSeriesStart with a spacing', () => {
  const expandFrom = (pattern, start, from, to) => occ({ ...pattern, startDate: start }, from, to);

  it('every 3 months, edited from an occurrence off the start\'s phase', () => {
    // A monthly series from Jan 10, made quarterly from its May occurrence.
    const rec = { type: 'monthly', interval: 3, monthDay: 10, monthWeekday: null };
    const start = editedSeriesStart(rec, '2026-01-10', '2026-05-10');
    expect(start).toBe('2026-02-10');
    expect(expandFrom(rec, start, '2026-01-01', '2026-12-31')).toEqual(['2026-02-10', '2026-05-10', '2026-08-10', '2026-11-10']);
  });

  it('keeps the start when the pattern already produces the occurrence', () => {
    expect(editedSeriesStart({ type: 'monthly', interval: 3, monthDay: 10 }, '2026-01-10', '2026-07-10')).toBe('2026-01-10');
    expect(editedSeriesStart({ type: 'daily', interval: 5 }, '2026-01-01', '2026-01-16')).toBe('2026-01-01');
  });

  it('every 5 days, from an occurrence off the phase', () => {
    const rec = { type: 'daily', interval: 5 };
    const start = editedSeriesStart(rec, '2026-01-01', '2026-01-13');
    expect(start).toBe('2026-01-03');
    expect(expandFrom(rec, start, '2026-01-01', '2026-01-20')).toEqual(['2026-01-03', '2026-01-08', '2026-01-13', '2026-01-18']);
  });

  it('every 3 weeks, on the first on-phase week\'s first chosen day', () => {
    // Start Thu Oct 15 2026; edited from Tue Oct 27, two weeks later.
    const rec = { type: 'weekly', interval: 3, daysOfWeek: [2, 4] };
    const start = editedSeriesStart(rec, '2026-10-15', '2026-10-27');
    expect(start).toBe('2026-10-27');
    expect(expandFrom(rec, start, '2026-10-01', '2026-11-30')).toEqual(['2026-10-27', '2026-10-29', '2026-11-17', '2026-11-19']);
  });

  it('every 2 years, in the first on-phase year on or after the start', () => {
    const rec = { type: 'yearly', interval: 2 };
    const start = editedSeriesStart(rec, '2024-06-01', '2027-03-09');
    expect(start).toBe('2025-03-09');
    expect(expandFrom(rec, start, '2024-01-01', '2029-12-31')).toEqual(['2025-03-09', '2027-03-09', '2029-03-09']);
  });

  it('never starts earlier than the series did', () => {
    for (const rec of [{ type: 'daily', interval: 4 }, { type: 'weekly', interval: 3, daysOfWeek: [1] },
      { type: 'monthly', interval: 4, monthDay: 2 }, { type: 'yearly', interval: 3 }]) {
      for (const date of ['2026-06-15', '2026-07-01', '2027-02-02', '2029-11-30']) {
        expect(editedSeriesStart(rec, '2026-06-15', date) >= '2026-06-15').toBe(true);
      }
    }
  });
});

describe('moving a series with a spacing', () => {
  it('a series on every day has no date to move; one every N days has', () => {
    expect(seriesTakesDate({ type: 'daily' })).toBe(false);
    expect(seriesTakesDate({ type: 'daily', interval: 3 })).toBe(true);
    expect(seriesTakesDate({ type: 'monthly' })).toBe(true);
    expect(seriesTakesDate(null)).toBe(false);
  });

  // MUTATION: return a daily series unchanged whatever its spacing and the
  // series stays on its old days.
  it('moves the phase of a series every 3 days', () => {
    const rec = movedRecurrence({ type: 'daily', interval: 3, startDate: '2026-12-01' }, '2026-12-07', '2026-12-08');
    expect(occ(rec, '2026-12-01', '2026-12-15')).toEqual(['2026-12-02', '2026-12-05', '2026-12-08', '2026-12-11', '2026-12-14']);
  });

  it('moves a quarterly series to another month and day, keeping its spacing', () => {
    const rec = movedRecurrence({ type: 'monthly', interval: 3, monthDay: 15, monthWeekday: null, startDate: '2026-01-15' }, '2026-04-15', '2026-05-02');
    expect(rec.interval).toBe(3);
    expect(occ(rec, '2026-04-01', '2026-12-31')).toEqual(['2026-05-02', '2026-08-02', '2026-11-02']);
  });
});
