import { describe, expect, it } from 'vitest';
import {
  VOICE_SERIES_LIMIT, defaultOccurrence, describeRepeatForAI, editNamesSeries, matchSeries,
  nextVoiceSeriesScope, planVoiceSeriesEdit, runVoiceSeriesEdit, voiceEditApplies, voiceSeriesContextLines,
} from './voiceSeriesEdits.js';
import { deleteRecurring } from './recurringDelete.js';

// Saturday 2026-12-19. The plants are watered on Mondays and Thursdays:
// the 17th (Thu) was the last time, the 21st (Mon) is the next.
const TODAY = '2026-12-19';
const NOW = '2026-12-19T10:00:00.000Z';
const plants = (over = {}) => ({
  id: 'tpl-plants',
  title: 'Water plants',
  startTime: '08:00', duration: 15, isAllDay: false,
  recurrence: { type: 'weekly', daysOfWeek: [1, 4], startDate: '2026-12-01' },
  completedDates: [], exceptions: {},
  ...over,
});
const standup = (over = {}) => ({
  id: 'tpl-standup', title: 'Standup', startTime: '09:30', duration: 15, isAllDay: false,
  recurrence: { type: 'daily', startDate: '2026-11-01' }, completedDates: [], exceptions: {},
  ...over,
});
const ctx = (recurringTasks) => ({ recurringTasks, projects: [], todayStr: TODAY, nowIso: NOW });
const plan = (edit, list = [plants()]) => planVoiceSeriesEdit(edit, list[0], ctx(list));
const run = (edit, list = [plants()]) => runVoiceSeriesEdit(list, plan(edit, list), { nowIso: NOW });
const after = (result) => result.recurringTasks.find((t) => t.id === 'tpl-plants');

describe('the series the model is shown', () => {
  it('lists each series once, with its pattern and next date, soonest first', () => {
    const lines = voiceSeriesContextLines([plants(), standup()], { todayStr: TODAY });
    expect(lines).toEqual([
      '"Standup" — REPEATING daily; next 2026-12-19 at 09:30, 15min',
      '"Water plants" — REPEATING weekly on Mon, Thu; next 2026-12-21 at 08:00, 15min',
    ]);
  });

  it('leaves out an ended, archived, example or hidden series, and caps the list', () => {
    const ended = plants({ id: 'a', recurrence: { ...plants().recurrence, endDate: '2026-12-10' } });
    const archived = plants({ id: 'b', archived: true });
    const example = plants({ id: 'c', isExample: true });
    const hidden = plants({ id: 'd', title: 'Hidden' });
    expect(voiceSeriesContextLines([ended, archived, example, hidden], {
      todayStr: TODAY, isVisible: (t) => t.title !== 'Hidden',
    })).toEqual([]);
    const many = Array.from({ length: VOICE_SERIES_LIMIT + 5 }, (_, i) => standup({ id: `s${i}`, title: `S${i}` }));
    expect(voiceSeriesContextLines(many, { todayStr: TODAY })).toHaveLength(VOICE_SERIES_LIMIT);
  });

  it('says all day for an all-day series', () => {
    expect(voiceSeriesContextLines([plants({ isAllDay: true })], { todayStr: TODAY })[0]).toMatch(/next 2026-12-21, all day$/);
  });

  it.each([
    [{ type: 'monthly', monthWeekday: { week: 2, day: 2 }, startDate: '2026-01-01' }, 'monthly on the 2nd Tue'],
    [{ type: 'monthly', monthDay: 15, startDate: '2026-01-01' }, 'monthly on day 15'],
    [{ type: 'biweekly', daysOfWeek: [5], startDate: '2026-01-02' }, 'every 2 weeks on Fri'],
    [{ type: 'yearly', startDate: '2026-03-03' }, 'yearly on Mar 3'],
    [{ type: 'daily', startDate: '2026-01-01', endDate: '2027-01-01' }, 'daily, until 2027-01-01'],
    [{ type: 'monthly', interval: 3, monthDay: 15, startDate: '2026-01-15' }, 'every 3 months (monthly on day 15)'],
    [{ type: 'daily', interval: 10, startDate: '2026-01-01' }, 'every 10 days (daily)'],
  ])('describes %j as "%s"', (rec, words) => {
    expect(describeRepeatForAI(rec)).toBe(words);
  });
});

describe('finding the series an edit means', () => {
  it('matches the shortest title holding the words, among visible live series', () => {
    const long = plants({ id: 'long', title: 'Water plants on the balcony' });
    expect(matchSeries([long, plants()], 'water plants').id).toBe('tpl-plants');
    expect(matchSeries([plants({ archived: true })], 'water')).toBeNull();
    expect(matchSeries([plants()], 'water', () => false)).toBeNull();
  });

  it('reads a scope, a day or a repeat change as an edit about a series', () => {
    expect(editNamesSeries({ action: 'rename', scope: 'series' })).toBe(true);
    expect(editNamesSeries({ action: 'move', occurrenceDate: '2026-12-21' })).toBe(true);
    expect(editNamesSeries({ action: 'changeRepeat' })).toBe(true);
    expect(editNamesSeries({ action: 'rename', newTitle: 'x' })).toBe(false);
  });
});

describe('which day, when the words name none', () => {
  it('is today when the series falls on it, also to mark it done', () => {
    expect(defaultOccurrence(standup(), 'rename', TODAY)).toBe(TODAY);
    expect(defaultOccurrence(standup(), 'complete', TODAY)).toBe(TODAY);
  });
  it('is the last one before today to mark it done, the next one otherwise', () => {
    expect(defaultOccurrence(plants(), 'complete', TODAY)).toBe('2026-12-17');
    expect(defaultOccurrence(plants(), 'uncomplete', TODAY)).toBe('2026-12-17');
    expect(defaultOccurrence(plants(), 'move', TODAY)).toBe('2026-12-21');
  });
});

describe('planning an edit for the review card', () => {
  it('defaults to one occurrence, and keeps a scope the action takes', () => {
    expect(plan({ action: 'rename', newTitle: 'Water herbs' })).toMatchObject({
      source: 'series', scope: 'occurrence', scopes: ['occurrence', 'series'], occurrenceDate: '2026-12-21', unsupported: null,
    });
    expect(plan({ action: 'rename', newTitle: 'Water herbs', scope: 'series' }).scope).toBe('series');
    expect(plan({ action: 'delete', scope: 'following' }).scope).toBe('following');
  });

  it('reads "from now on" as the whole series for anything but a delete, and completing as one day', () => {
    expect(plan({ action: 'move', time: '07:00', scope: 'following' }).scope).toBe('series');
    expect(plan({ action: 'complete', scope: 'series' }).scope).toBe('occurrence');
  });

  it('flags what a series cannot take, and never applies it', () => {
    const priority = plan({ action: 'changePriority', priority: 3 });
    expect(priority.unsupported).toBe('priority');
    expect(voiceEditApplies(priority)).toBe(false);
    expect(plan({ action: 'move', date: '2026-12-22', time: '08:00' }).unsupported).toBe('moveDate');
    expect(plan({ action: 'move', time: null }).unsupported).toBe('nothing');
    expect(plan({ action: 'changeRepeat', recurrence: { type: 'weekly', interval: 3 } }).unsupported).toBe('repeat');
    expect(plan({ action: 'rename', newTitle: 'x', occurrenceDate: '2026-12-22' }).unsupported).toBe('notOccurrence');
    // Apply refuses a flagged edit even where the planner could write it:
    // this one carries a time and a day.
    const moved = plan({ action: 'move', date: '2026-12-22', time: '07:00', occurrenceDate: '2026-12-21' });
    expect(moved.unsupported).toBe('moveDate');
    expect(runVoiceSeriesEdit([plants()], moved, { nowIso: NOW }).ok).toBe(false);
  });

  it('takes a move whose date is the occurrence itself', () => {
    expect(plan({ action: 'move', date: '2026-12-21', time: '07:00', occurrenceDate: '2026-12-21' }).unsupported).toBeNull();
  });

  it('shows the repeat Apply would write', () => {
    const planned = plan({ action: 'changeRepeat', recurrence: { type: 'weekly', daysOfWeek: [2] } });
    expect(planned).toMatchObject({ scope: 'series', scopes: ['series'], unsupported: null });
    expect(planned.preview).toMatchObject({ type: 'weekly', daysOfWeek: [2] });
  });

  it('switches only between the scopes the action takes', () => {
    const del = plan({ action: 'delete' });
    expect(nextVoiceSeriesScope(del)).toBe('following');
    expect(nextVoiceSeriesScope({ ...del, scope: 'following' })).toBe('series');
    expect(nextVoiceSeriesScope({ ...del, scope: 'series' })).toBe('occurrence');
    expect(nextVoiceSeriesScope(plan({ action: 'complete' }))).toBe('occurrence');
  });
});

describe('applying an edit to a series', () => {
  it('renames one occurrence, or every one', () => {
    const one = after(run({ action: 'rename', newTitle: 'Water herbs' }));
    expect(one.title).toBe('Water plants');
    expect(one.exceptions['2026-12-21'].title).toBe('Water herbs');
    const all = after(run({ action: 'rename', newTitle: 'Water herbs', scope: 'series' }));
    expect(all.title).toBe('Water herbs');
  });

  it('moves the time of one occurrence, or of the series', () => {
    const one = after(run({ action: 'move', time: '07:00', occurrenceDate: '2026-12-24' }));
    expect(one.startTime).toBe('08:00');
    expect(one.exceptions['2026-12-24'].startTime).toBe('07:00');
    expect(after(run({ action: 'move', time: '07:00', scope: 'series' })).startTime).toBe('07:00');
  });

  it('changes the duration', () => {
    expect(after(run({ action: 'changeDuration', duration: 30, scope: 'series' })).duration).toBe(30);
  });

  it('tags the occurrence through its own title', () => {
    const list = [plants({ exceptions: { '2026-12-21': { title: 'Water ferns' } } })];
    expect(after(run({ action: 'addTag', tag: 'home', occurrenceDate: '2026-12-21' }, list)).exceptions['2026-12-21'].title)
      .toBe('Water ferns #home');
    const tagged = [plants({ title: 'Water plants #home' })];
    expect(after(run({ action: 'removeTag', tag: 'home', scope: 'series' }, tagged)).title).toBe('Water plants');
  });

  it('marks one day done, with its stamp, and undone again', () => {
    const done = after(run({ action: 'complete' }));
    expect(done.completedDates).toEqual(['2026-12-17']);
    expect(done.completedDatesTimestamps['2026-12-17']).toBeTruthy();
    const undone = after(run({ action: 'uncomplete' }, [done]));
    expect(undone.completedDates).toEqual([]);
  });

  it('deletes one occurrence, the ones from a day on, or the series', () => {
    const one = run({ action: 'delete', occurrenceDate: '2026-12-24' });
    expect(after(one).exceptions['2026-12-24']).toEqual({ deleted: true });
    expect(one.tombstoneId).toBeNull();
    const following = run({ action: 'delete', scope: 'following', occurrenceDate: '2026-12-24' });
    expect(after(following).recurrence.endDate).toBe('2026-12-23');
    const series = run({ action: 'delete', scope: 'series' });
    expect(series.recurringTasks).toEqual([]);
    expect(series.tombstoneId).toBe('tpl-plants');
  });

  it('changes the repeat and keeps the series end', () => {
    const list = [plants({ recurrence: { ...plants().recurrence, endDate: '2027-06-30' } })];
    const next = after(run({ action: 'changeRepeat', recurrence: { type: 'weekly', daysOfWeek: [2] } }, list));
    expect(next.recurrence).toMatchObject({ type: 'weekly', daysOfWeek: [2], endDate: '2027-06-30', startDate: '2026-12-01' });
  });

  it('edits the series as it is at Apply, not as it was at review', () => {
    const planned = plan({ action: 'rename', newTitle: 'Water herbs', scope: 'series' });
    const changed = [plants({ duration: 45 })];
    const next = runVoiceSeriesEdit(changed, planned, { nowIso: NOW }).recurringTasks[0];
    expect(next).toMatchObject({ title: 'Water herbs', duration: 45 });
    expect(runVoiceSeriesEdit([], planned, { nowIso: NOW }).ok).toBe(false);
    // A tag is added to the title the series has at Apply.
    const tag = plan({ action: 'addTag', tag: 'home', scope: 'series' });
    expect(runVoiceSeriesEdit([plants({ title: 'Water ferns' })], tag, { nowIso: NOW }).recurringTasks[0].title).toBe('Water ferns #home');
  });
});

describe('deleteRecurring (the delete dialog\'s three choices)', () => {
  const list = [plants(), standup()];
  it('leaves other series alone and an unknown mode changes nothing', () => {
    const res = deleteRecurring(list, { templateId: 'tpl-plants', dateStr: '2026-12-21', mode: 'this', nowIso: NOW });
    expect(res.recurringTasks[1]).toBe(list[1]);
    expect(res.recurringTasks[0].lastModified).toBe(NOW);
    expect(deleteRecurring(list, { templateId: 'tpl-plants', dateStr: '2026-12-21', mode: 'nope' }).recurringTasks).toBe(list);
  });
});
