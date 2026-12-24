import { describe, it, expect } from 'vitest';
import i18next from 'i18next';
import de from '../../public/locales/de/translation.json';
import en from '../../public/locales/en/translation.json';
import pl from '../../public/locales/pl/translation.json';
import zhCN from '../../public/locales/zh-CN/translation.json';
import {
  computeTaskCalendarTombstones,
  computeRecurringSeriesTombstones,
  formatDateRange,
  getRecurrenceLabel,
} from './taskUtils.js';

const translator = (language, translation) => {
  const instance = i18next.createInstance();
  instance.init({
    lng: language,
    fallbackLng: false,
    resources: { [language]: { translation } },
    initImmediate: false,
    interpolation: { escapeValue: false },
  });
  return instance.t.bind(instance);
};

const enT = translator('en', en);
const deT = translator('de', de);
const zhT = translator('zh-CN', zhCN);

describe('getRecurrenceLabel', () => {
  // A spacing (recurrence.interval) is said in the label, with the day.
  // MUTATION: drop the `every > 1` branches and each reads as every 1.
  it('says a spacing of more than one period', () => {
    const L = (rec) => getRecurrenceLabel(rec, enT, 'en');
    expect(L({ type: 'monthly', interval: 3, monthDay: 24, startDate: '2026-12-24' })).toBe('Every 3 months on the 24th');
    expect(L({ type: 'monthly', interval: 2, monthWeekday: { week: 4, day: 4 }, startDate: '2026-12-24' })).toBe('Every 2 months on the 4th Thursday');
    expect(L({ type: 'daily', interval: 10, startDate: '2026-12-24' })).toBe('Every 10 days');
    expect(L({ type: 'weekly', interval: 3, daysOfWeek: [4], startDate: '2026-12-24' })).toBe('Every 3 weeks on Thu');
    expect(L({ type: 'yearly', interval: 2, startDate: '2026-12-24' })).toBe('Every 2 years on December 24');
    expect(L({ type: 'daily', interval: 3, startDate: '2026-12-24', maxOccurrences: 4 })).toBe('Every 3 days (4 times)');
    // Every 1, and a value the engine does not take, read as before.
    expect(L({ type: 'daily', interval: 1, startDate: '2026-12-24' })).toBe(L({ type: 'daily', startDate: '2026-12-24' }));
    expect(L({ type: 'daily', interval: 0, startDate: '2026-12-24' })).toBe(L({ type: 'daily', startDate: '2026-12-24' }));
  });

  it('says a spacing in a language with more plural forms', () => {
    const plT = translator('pl', pl);
    const L = (n) => getRecurrenceLabel({ type: 'monthly', interval: n, monthDay: 24, startDate: '2026-12-24' }, plT, 'pl');
    expect(new Set([L(2), L(5), L(22)].map((x) => x.replace(/\d+/, 'N'))).size).toBeGreaterThan(1);
    expect(L(5)).toContain('5');
  });

  it('keeps the established English labels', () => {
    expect(getRecurrenceLabel({
      type: 'weekly',
      daysOfWeek: [1, 3],
      startDate: '2026-08-31',
      maxOccurrences: 6,
    }, enT, 'en')).toBe('Weekly on Mon & Wed (6 times)');
  });

  it('formats weekly rules in Chinese Monday-first order', () => {
    expect(getRecurrenceLabel({
      type: 'weekly',
      daysOfWeek: [0, 3, 1],
      startDate: '2026-08-31',
    }, zhT, 'zh-CN')).toBe('每周：周一、周三和周日');
  });

  it('formats Chinese monthly and yearly rules with their end conditions', () => {
    expect(getRecurrenceLabel({
      type: 'monthly',
      monthWeekday: { week: 2, day: 1 },
      startDate: '2026-08-31',
      endDate: '2027-01-15',
    }, zhT, 'zh-CN')).toBe('每月第2个星期一，直到1月15日');

    expect(getRecurrenceLabel({
      type: 'yearly',
      startDate: '2026-08-31',
      maxOccurrences: 3,
    }, zhT, 'zh-CN')).toBe('每年8月31日（共3次）');
  });

  it('uses generic labels before a new rule has a saved start date', () => {
    expect(getRecurrenceLabel({ type: 'weekly' }, zhT, 'zh-CN')).toBe('每周');
    expect(getRecurrenceLabel({ type: 'monthly' }, zhT, 'zh-CN')).toBe('每月');
    expect(getRecurrenceLabel({ type: 'yearly' }, zhT, 'zh-CN')).toBe('每年');
    expect(getRecurrenceLabel({ type: 'yearly' }, enT, 'en')).toBe('Every year');
  });

  it('uses locale resources for languages other than English and Chinese', () => {
    expect(getRecurrenceLabel({
      type: 'weekly',
      daysOfWeek: [1, 3],
      startDate: '2026-08-31',
    }, deT, 'de')).toBe('Jede Woche am Mo und Mi');
  });
});

describe('formatDateRange', () => {
  const date = (value) => new Date(`${value}T12:00:00`);

  it('uses localized templates for Chinese ranges', () => {
    expect(formatDateRange([date('2026-08-01'), date('2026-08-03')], zhT, 'zh-CN'))
      .toBe('2026年8月1日至3日');
    expect(formatDateRange([date('2026-08-31'), date('2026-09-02')], zhT, 'zh-CN'))
      .toBe('2026年8月31日至9月2日');
  });

  it('uses another locale without adding language branches to the utility', () => {
    const month = new Intl.DateTimeFormat('de', { month: 'short' }).format(date('2026-08-01'));
    expect(formatDateRange([date('2026-08-01'), date('2026-08-03')], deT, 'de'))
      .toBe(`1.–3. ${month} 2026`);
  });
});

// A synced (non-file) CalDAV task-calendar item as produced by expandMultiDayEvent.
const tcItem = (id, date, extra = {}) => ({
  id,
  date,
  isTaskCalendar: true,
  imported: true,
  importSource: 'sync',
  ...extra,
});

describe('computeTaskCalendarTombstones', () => {
  it('tombstones a non-recurring item that disappeared from the feed', () => {
    const prior = [tcItem('uid-a-2026-06-10', '2026-06-10'), tcItem('uid-b-2026-06-11', '2026-06-11')];
    const fresh = [tcItem('uid-a-2026-06-10', '2026-06-10')]; // uid-b deleted on server
    expect(computeTaskCalendarTombstones(prior, fresh)).toEqual(['uid-b-2026-06-11']);
  });

  it('returns [] when every prior item is still present', () => {
    const prior = [tcItem('uid-a-2026-06-10', '2026-06-10')];
    const fresh = [tcItem('uid-a-2026-06-10', '2026-06-10')];
    expect(computeTaskCalendarTombstones(prior, fresh)).toEqual([]);
  });

  it('treats a moved item (new date => new id) as a deletion of the old id', () => {
    const prior = [tcItem('uid-a-2026-06-10', '2026-06-10')];
    const fresh = [tcItem('uid-a-2026-06-12', '2026-06-12')]; // same VTODO, moved
    expect(computeTaskCalendarTombstones(prior, fresh)).toEqual(['uid-a-2026-06-10']);
  });

  it('skips tombstoning entirely when the fresh feed is empty (transient-glitch guard)', () => {
    const prior = [tcItem('uid-a-2026-06-10', '2026-06-10'), tcItem('uid-b-2026-06-11', '2026-06-11')];
    expect(computeTaskCalendarTombstones(prior, [])).toEqual([]);
  });

  it('never tombstones recurring-series items (v1 scope)', () => {
    const prior = [tcItem('uid-r-2026-06-10', '2026-06-10', { isRecurringSeries: true })];
    const fresh = [tcItem('uid-other-2026-06-10', '2026-06-10')]; // recurring occurrence not in fresh
    expect(computeTaskCalendarTombstones(prior, fresh)).toEqual([]);
  });

  it('ignores non-task-calendar tasks and file imports', () => {
    const prior = [
      { id: 'regular-1', date: '2026-06-10' }, // user task
      tcItem('file-1', '2026-06-10', { importSource: 'file' }), // ICS file import
      tcItem('read-only-1', '2026-06-10', { isTaskCalendar: false }), // read-only calendar event
    ];
    const fresh = [tcItem('something-else', '2026-06-10')];
    expect(computeTaskCalendarTombstones(prior, fresh)).toEqual([]);
  });

  it('only tombstones items within the retention window', () => {
    const prior = [
      tcItem('uid-old-2026-01-01', '2026-01-01'), // before cutoff
      tcItem('uid-new-2026-06-10', '2026-06-10'), // within window
    ];
    const fresh = [tcItem('uid-keep-2026-06-09', '2026-06-09')]; // both prior items gone
    const result = computeTaskCalendarTombstones(prior, fresh, { cutoffDateStr: '2026-05-13' });
    expect(result).toEqual(['uid-new-2026-06-10']);
  });

  it('considers all items when no cutoff is given', () => {
    const prior = [tcItem('uid-old-2020-01-01', '2020-01-01')];
    const fresh = [tcItem('uid-other', '2026-06-10')];
    expect(computeTaskCalendarTombstones(prior, fresh, { cutoffDateStr: null })).toEqual(['uid-old-2020-01-01']);
  });

  it('handles empty/invalid prior input gracefully', () => {
    expect(computeTaskCalendarTombstones([], [tcItem('a', '2026-06-10')])).toEqual([]);
    expect(computeTaskCalendarTombstones(null, [tcItem('a', '2026-06-10')])).toEqual([]);
  });
});

// A synced recurring-series occurrence (carries the master uid + isRecurringSeries).
const recItem = (uid, date, extra = {}) => tcItem(`${uid}-${date}`, date, {
  icalUid: uid,
  isRecurringSeries: true,
  ...extra,
});

describe('computeRecurringSeriesTombstones', () => {
  it('tombstones every occurrence of a series whose master UID left the feed', () => {
    const prior = [
      recItem('uid-r', '2026-06-10'),
      recItem('uid-r', '2026-06-17'),
      recItem('uid-r', '2026-06-24'),
    ];
    // The master VTODO uid-r is gone from the raw feed (deleted on the server).
    expect(computeRecurringSeriesTombstones(prior, new Set(['uid-other']))).toEqual([
      'uid-r-2026-06-10', 'uid-r-2026-06-17', 'uid-r-2026-06-24',
    ]);
  });

  it('leaves a series alone while its master UID is still present (normal churn)', () => {
    // Occurrence dates differ from prior (completion advanced the due date), but the
    // master UID is still in the feed — must not be mistaken for a deletion.
    const prior = [recItem('uid-r', '2026-06-10'), recItem('uid-r', '2026-06-17')];
    expect(computeRecurringSeriesTombstones(prior, new Set(['uid-r']))).toEqual([]);
  });

  it('does NOT tombstone a live series that expands to zero in-window occurrences', () => {
    // The key case: the master is still on the server (uid in presentMasterUids,
    // collected pre-expansion) but produced no occurrences this fetch. The stale
    // local occurrences must survive, not be tombstoned.
    const prior = [recItem('uid-far', '2026-06-10')];
    expect(computeRecurringSeriesTombstones(prior, new Set(['uid-far', 'uid-other']))).toEqual([]);
  });

  it('skips tombstoning entirely when the feed has no master UIDs (transient-glitch guard)', () => {
    const prior = [recItem('uid-r', '2026-06-10')];
    expect(computeRecurringSeriesTombstones(prior, new Set())).toEqual([]);
    expect(computeRecurringSeriesTombstones(prior, [])).toEqual([]);
    expect(computeRecurringSeriesTombstones(prior, null)).toEqual([]);
  });

  it('only tombstones the deleted series when several series coexist', () => {
    const prior = [
      recItem('uid-gone', '2026-06-10'),
      recItem('uid-gone', '2026-06-17'),
      recItem('uid-live', '2026-06-11'),
    ];
    expect(computeRecurringSeriesTombstones(prior, new Set(['uid-live']))).toEqual([
      'uid-gone-2026-06-10', 'uid-gone-2026-06-17',
    ]);
  });

  it('ignores non-recurring, non-task-calendar, and file-imported items', () => {
    const prior = [
      tcItem('plain-2026-06-10', '2026-06-10'), // non-recurring task-calendar (handled elsewhere)
      recItem('uid-file', '2026-06-10', { importSource: 'file' }), // ICS file import
      { id: 'regular-1', date: '2026-06-10', isRecurringSeries: true }, // not task-calendar
    ];
    expect(computeRecurringSeriesTombstones(prior, new Set(['uid-present']))).toEqual([]);
  });

  it('only tombstones occurrences within the retention window', () => {
    const prior = [
      recItem('uid-gone', '2026-01-01'), // before cutoff
      recItem('uid-gone', '2026-06-10'), // within window
    ];
    const result = computeRecurringSeriesTombstones(prior, new Set(['uid-other']), { cutoffDateStr: '2026-05-13' });
    expect(result).toEqual(['uid-gone-2026-06-10']);
  });

  it('accepts the present UIDs as a plain array', () => {
    const prior = [recItem('uid-r', '2026-06-10')];
    expect(computeRecurringSeriesTombstones(prior, ['uid-other'])).toEqual(['uid-r-2026-06-10']);
    expect(computeRecurringSeriesTombstones(prior, ['uid-r'])).toEqual([]);
  });

  it('skips recurring items missing an icalUid (defensive)', () => {
    const prior = [tcItem('no-uid-2026-06-10', '2026-06-10', { isRecurringSeries: true })];
    expect(computeRecurringSeriesTombstones(prior, new Set(['uid-other']))).toEqual([]);
  });

  it('handles empty/invalid prior input gracefully', () => {
    expect(computeRecurringSeriesTombstones([], new Set(['a']))).toEqual([]);
    expect(computeRecurringSeriesTombstones(null, new Set(['a']))).toEqual([]);
  });
});
