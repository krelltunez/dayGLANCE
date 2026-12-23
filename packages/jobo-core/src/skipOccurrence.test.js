import { describe, it, expect } from 'vitest';
import { skipOccurrence, restoreOccurrence, skippedOccurrences, skipState, isSkipException, skipTotals } from './skipOccurrence.js';
import { summarizeJoboDayModel } from './dayStats.js';
import { buildJoboDayModel } from './viewModel.js';

// The rules as a host reads them: a skip from the Check stays planned and
// not done. The app's own suite (src/jobo/skipOccurrence.test.jsx) holds the
// writes through the UI.
const DAY = '2026-12-16';
const AT = '2026-12-16T08:00:00.000Z';
const series = (extra = {}) => ({
  id: 's1', title: 'Stretch', startTime: '06:00', duration: 15,
  recurrence: { type: 'daily', startDate: '2026-12-01' }, ...extra,
});

describe('a skip from the Check', () => {
  const skipped = skipOccurrence(series(), DAY, { at: AT });

  it('is an exception with its plan frozen, and a second press changes nothing', () => {
    expect(skipped.exceptions[DAY]).toEqual({ skipped: true, skip: { at: AT, plan: { startTime: '06:00', duration: 15, isAllDay: false } } });
    expect(isSkipException(skipped.exceptions[DAY])).toBe(true);
    expect(skipOccurrence(skipped, DAY, { at: AT })).toBeNull();
  });

  it('is not a move: a skipped exception with no evidence is not listed', () => {
    const moved = series({ exceptions: { [DAY]: { skipped: true } } });
    expect(skippedOccurrences([moved], DAY)).toEqual([]);
  });

  it('is listed with the frozen plan, even after the series is edited', () => {
    const edited = { ...skipped, startTime: '09:00', duration: 60 };
    const [row] = skippedOccurrences([edited], DAY);
    expect(row).toMatchObject({ recurringTemplateId: 's1', title: 'Stretch', startTime: '06:00', duration: 15, skippedAt: AT, skipState: 'skipped' });
  });

  it('says completed when it was completed after, and worked when a Do names it', () => {
    expect(skipState({ ...skipped, completedDates: [DAY] }, DAY)).toBe('completed');
    const work = { id: 'd', taskId: 's1', source: 'manual', planSnapshot: { date: DAY, startTime: '06:00', duration: 15 } };
    expect(skipState(skipped, DAY, [work])).toBe('worked');
    expect(skipState(skipped, DAY, [{ ...work, deleted: true }])).toBe('skipped');
  });

  it("leaves another member's occurrence out", () => {
    expect(skippedOccurrences([skipped], DAY, { isVisibleForUser: () => false })).toEqual([]);
  });

  it('stays in the day\'s denominator as planned and not done', () => {
    const model = buildJoboDayModel({ date: DAY, tasks: [], recurringTasks: [skipped], records: [] });
    const without = summarizeJoboDayModel(model);
    const withSkips = summarizeJoboDayModel(model, { skips: skippedOccurrences([skipped], DAY) });
    expect(without.native).toMatchObject({ total: 0, plannedMinutes: 0, skipped: 0 });
    expect(withSkips.native).toMatchObject({ total: 1, completed: 0, plannedMinutes: 15, skipped: 1 });
  });

  it('is counted over a range, and taken back only by its own stamp', () => {
    expect(skipTotals(skipped, '2026-12-01', '2026-12-31')).toEqual({ count: 1, completed: 0, minutes: 15, completedMinutes: 0 });
    expect(restoreOccurrence(skipped, DAY, 'another stamp')).toBeNull();
    expect(restoreOccurrence(skipped, DAY, AT, { lastModified: AT }).exceptions[DAY]).toEqual({});
  });
});
