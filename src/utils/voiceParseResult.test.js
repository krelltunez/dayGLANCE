import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { normalizeVoiceParseResult, VoiceParseShapeError, describeShape, voiceRecurrenceOf, withVoiceRecurrence, withoutVoiceRecurrence, withRepeatFromWords } from './voiceParseResult.js';
import { parseTranscriptTasks } from './voiceQuickAdd.js';

const task = (title) => ({ title, tags: [], date: null, time: null, duration: 30, priority: 0 });
const edit = (taskMatch) => ({ action: 'complete', taskMatch });

describe('normalizeVoiceParseResult', () => {
  it('passes the documented shape through', () => {
    const r = normalizeVoiceParseResult({ newTasks: [task('a')], edits: [edit('b')] });
    expect(r.newTasks).toEqual([task('a')]);
    expect(r.edits).toEqual([edit('b')]);
  });

  it('fills a missing half of the documented shape with []', () => {
    expect(normalizeVoiceParseResult({ newTasks: [task('a')] })).toEqual({ newTasks: [task('a')], edits: [] });
    expect(normalizeVoiceParseResult({ edits: [edit('b')] })).toEqual({ newTasks: [], edits: [edit('b')] });
  });

  // The distinction the bug erased: a correct answer that is empty is a fact
  // about the transcript, not a failure. It must NOT throw.
  it('accepts a genuinely empty answer of the right shape as "nothing to do"', () => {
    expect(normalizeVoiceParseResult({ newTasks: [], edits: [] })).toEqual({ newTasks: [], edits: [] });
  });

  it('honours the legacy bare-array shape', () => {
    expect(normalizeVoiceParseResult([task('a'), task('b')])).toEqual({ newTasks: [task('a'), task('b')], edits: [] });
  });

  it('accepts the common "tasks" drift', () => {
    expect(normalizeVoiceParseResult({ tasks: [task('a')] })).toEqual({ newTasks: [task('a')], edits: [] });
  });

  it('wraps a single bare task or edit', () => {
    expect(normalizeVoiceParseResult(task('solo'))).toEqual({ newTasks: [task('solo')], edits: [] });
    expect(normalizeVoiceParseResult(edit('solo'))).toEqual({ newTasks: [], edits: [edit('solo')] });
  });

  it('drops entries that are not tasks or edits rather than applying them blind', () => {
    const r = normalizeVoiceParseResult({ newTasks: [task('a'), 'junk', null, { notes: 'no title' }], edits: [edit('b'), { action: 'complete' }] });
    expect(r.newTasks).toEqual([task('a')]);
    expect(r.edits).toEqual([edit('b')]);
  });

  // The report, exactly: these used to become {newTasks: [], edits: []} with no
  // error, indistinguishable from "you said nothing task-like".
  it.each([
    ['an empty object', {}],
    ['null', null],
    ['a string', 'call mom tomorrow'],
    ['a number', 42],
    ['an unrelated object', { ok: true, result: 'done' }],
    ['a prose answer wrapped in an object', { answer: 'Sure! I created the task.' }],
  ])('throws VOICE_PARSE_SHAPE for %s, so the pipeline falls back visibly', (_label, value) => {
    expect(() => normalizeVoiceParseResult(value)).toThrow(VoiceParseShapeError);
    try { normalizeVoiceParseResult(value); } catch (e) {
      expect(e.code).toBe('VOICE_PARSE_SHAPE');
      expect(e.received).toBe(describeShape(value));
    }
  });
});

describe('describeShape', () => {
  it('names the shape compactly and never leaks values', () => {
    expect(describeShape(null)).toBe('null');
    expect(describeShape([1, 2])).toBe('array of 2');
    expect(describeShape('secret text')).toBe('string');
    expect(describeShape({})).toBe('empty object');
    expect(describeShape({ apiKey: 'sk-…', b: 1 })).toBe('object with keys apiKey, b');
  });
});

// A repeating task from the AI voice parse. The prompt never asked for one, so
// "water the plants every Monday" became a one-off with AI on, in every
// language. The rule now comes back in the engine's own shape, and is taken
// whole or not at all: a rule the engine cannot represent leaves a one-off,
// never a repaired guess.
describe('voiceRecurrenceOf', () => {
  it.each([
    [{ type: 'daily' }, { type: 'daily' }],
    [{ type: 'weekly', daysOfWeek: [4, 1, 1] }, { type: 'weekly', daysOfWeek: [1, 4] }],
    [{ type: 'weekly' }, { type: 'weekly' }],
    [{ type: 'biweekly', daysOfWeek: [5] }, { type: 'biweekly', daysOfWeek: [5] }],
    [{ type: 'monthly', monthDay: 15 }, { type: 'monthly', monthDay: 15 }],
    [{ type: 'monthly', monthDay: null, monthWeekday: { week: 2, day: 2 } }, { type: 'monthly', monthWeekday: { week: 2, day: 2 } }],
    [{ type: 'yearly', interval: 1 }, { type: 'yearly' }],
    [{ type: 'daily', daysOfWeek: [] }, { type: 'daily' }],
  ])('keeps %j as %j', (raw, rule) => {
    expect(voiceRecurrenceOf(raw)).toEqual(rule);
  });

  it.each([
    ['no rule', null],
    ['a string', 'every monday'],
    ['an unknown type', { type: 'hourly' }],
    ['an interval it cannot represent', { type: 'daily', interval: 3 }],
    ['a key the type does not take', { type: 'daily', daysOfWeek: [1] }],
    ['a key nobody takes', { type: 'monthly', lastWeekday: 5 }],
    ['a day out of range', { type: 'weekly', daysOfWeek: [1, 7] }],
    ['a day by name', { type: 'weekly', daysOfWeek: ['monday'] }],
    ['a month day out of range', { type: 'monthly', monthDay: 32 }],
    ['the last week of the month', { type: 'monthly', monthWeekday: { week: -1, day: 5 } }],
    ['both monthly forms', { type: 'monthly', monthDay: 3, monthWeekday: { week: 1, day: 1 } }],
    ['a yearly month out of range', { type: 'yearly', month: 13, day: 3 }],
    ['a yearly day the month does not have', { type: 'yearly', month: 2, day: 30 }],
    ['a yearly rule naming two days', { type: 'yearly', month: 3, day: 3, monthDay: 4 }],
    ['a yearly key nobody takes', { type: 'yearly', month: 3, day: 3, weekOfYear: 9 }],
  ])('drops %s', (_label, raw) => {
    expect(voiceRecurrenceOf(raw)).toBeNull();
  });
});

describe('withVoiceRecurrence / withoutVoiceRecurrence', () => {
  const todayStr = '2026-12-19';

  it('keeps a checked rule on the task, with its own date', () => {
    const task = withVoiceRecurrence({ title: 'Pay insurance', date: '2027-03-03', recurrence: { type: 'yearly' } }, { todayStr });
    expect(task).toEqual({ title: 'Pay insurance', date: '2027-03-03', recurrence: { type: 'yearly' } });
  });

  it('starts a rule with no date today, and marks that the date came from the rule', () => {
    const task = withVoiceRecurrence({ title: 'Water plants', date: null, recurrence: { type: 'weekly', daysOfWeek: [1] } }, { todayStr });
    expect(task).toMatchObject({ date: todayStr, recurrence: { type: 'weekly', daysOfWeek: [1] }, repeatSetDate: true });
    // Removed on the review card, it is the dateless task the words described.
    expect(withoutVoiceRecurrence(task)).toEqual({ title: 'Water plants', date: null });
  });

  it("takes a start date the model put in the rule as the task's own", () => {
    const task = withVoiceRecurrence({ title: 'Run', date: null, recurrence: { type: 'daily', startDate: '2027-01-04' } }, { todayStr });
    expect(task).toEqual({ title: 'Run', date: '2027-01-04', recurrence: { type: 'daily' } });
    expect(withoutVoiceRecurrence(task)).toEqual({ title: 'Run', date: '2027-01-04' });
  });

  it('drops a rule it cannot read, and never keeps a label the model wrote', () => {
    const task = withVoiceRecurrence(
      { title: 'Stretch every 3 days', date: null, recurrence: { type: 'daily', interval: 3 }, recurrenceDisplay: 'Every 3 days' },
      { todayStr },
    );
    expect(task).toEqual({ title: 'Stretch every 3 days', date: null, repeatDropped: true });
  });

  it('leaves a task with no rule as it was', () => {
    expect(withVoiceRecurrence({ title: 'Buy milk', date: null, recurrence: null }, { todayStr })).toEqual({ title: 'Buy milk', date: null });
  });
});

// "Renew passport every year on March 3rd" made a one-off: the model wrote the
// day into the rule ({"type": "yearly", "month": 3, "day": 3}), a key the
// check refused, and the card showed the task with no word about the repeat.
describe('a yearly rule that names its day', () => {
  const todayStr = '2026-12-19';
  const passport = (recurrence, date = '2027-03-03') => withVoiceRecurrence({ title: 'Renew passport', date, recurrence }, { todayStr });

  it.each([
    [{ type: 'yearly', month: 3, day: 3 }],
    [{ type: 'yearly', month: 3, monthDay: 3 }],
    [{ type: 'yearly', month: 3, dayOfMonth: 3, interval: 1 }],
    [{ type: 'yearly', monthDay: 3 }],
    [{ type: 'yearly', month: 3 }],
  ])('keeps %j when it is the date\'s own day', (rule) => {
    expect(passport(rule)).toEqual({ title: 'Renew passport', date: '2027-03-03', recurrence: { type: 'yearly' } });
  });

  it('gives a task with no date the next time that day comes', () => {
    expect(passport({ type: 'yearly', month: 3, day: 3 }, null)).toEqual({ title: 'Renew passport', date: '2027-03-03', recurrence: { type: 'yearly' } });
    expect(passport({ type: 'yearly', month: 12, day: 19 }, null).date).toBe('2026-12-19');
    expect(passport({ type: 'yearly', month: 2, day: 29 }, null).date).toBe('2028-02-29');
  });

  it('drops a rule whose day is not the date\'s, and says so', () => {
    expect(passport({ type: 'yearly', month: 4, day: 3 })).toEqual({ title: 'Renew passport', date: '2027-03-03', repeatDropped: true });
    expect(passport({ type: 'yearly', monthDay: 5 })).toMatchObject({ repeatDropped: true });
    // Half a day and no date says nothing about when it starts.
    expect(passport({ type: 'yearly', monthDay: 3 }, null)).toMatchObject({ date: null, repeatDropped: true });
  });

  it('a dropped rule is marked only when the model sent one, and removing it clears the mark', () => {
    expect(withVoiceRecurrence({ title: 'x', date: null, recurrence: null }, { todayStr })).not.toHaveProperty('repeatDropped');
    expect(withoutVoiceRecurrence({ title: 'x', repeatDropped: true })).toEqual({ title: 'x' });
  });
});

describe('a rule sent as a bare word', () => {
  it.each([['yearly', 'yearly'], ['Annually', 'yearly'], ['weekly', 'weekly'], [' daily ', 'daily']])('reads %j as %s', (word, type) => {
    expect(voiceRecurrenceOf(word)).toEqual({ type });
  });
  it('drops any other word, and the card says so', () => {
    expect(voiceRecurrenceOf('every third day')).toBeNull();
    expect(withVoiceRecurrence({ title: 'x', date: null, recurrence: 'every third day' }, { todayStr: '2026-12-19' }))
      .toEqual({ title: 'x', date: null, repeatDropped: true });
    expect(withVoiceRecurrence({ title: 'x', date: null, recurrence: '' }, { todayStr: '2026-12-19' })).toEqual({ title: 'x', date: null });
  });
  it('a yearly word keeps the date the task has', () => {
    expect(withVoiceRecurrence({ title: 'x', date: '2027-03-03', recurrence: 'annually' }, { todayStr: '2026-12-19' }))
      .toEqual({ title: 'x', date: '2027-03-03', recurrence: { type: 'yearly' } });
  });
});

// The second report: with Gemini Nano, "every year" and "annually" still came
// back as one-offs, with no amber line, so the model had sent no rule at all.
// The words are read by the app's own parser as a second opinion.
describe('withRepeatFromWords', () => {
  const todayStr = '2026-12-19';
  const nano = (over = {}) => ({ title: 'Renew passport', tags: ['travel'], date: '2027-03-03', time: null, duration: 30, priority: 2, ...over });
  const fromWords = (text) => parseTranscriptTasks(text);

  beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-19T10:00:00')); });
  afterAll(() => vi.useRealTimers());

  it('gives the one task the yearly rule the words said, on the day they named', () => {
    const [task] = withRepeatFromWords([nano()], fromWords('renew passport every year on March 3rd'), { todayStr });
    expect(task).toEqual({ ...nano(), recurrence: { type: 'yearly' } });
    // A model date that is not the named day gives way to it.
    const [moved] = withRepeatFromWords([nano({ date: todayStr })], fromWords('renew passport every year on March 3rd'), { todayStr });
    expect(moved).toMatchObject({ date: '2027-03-03', recurrence: { type: 'yearly' } });
  });

  it('a repeat with no day named starts on the model\'s date, or today', () => {
    const [dated] = withRepeatFromWords([nano()], fromWords('renew passport annually'), { todayStr });
    expect(dated).toMatchObject({ date: '2027-03-03', recurrence: { type: 'yearly' } });
    const [undated] = withRepeatFromWords([nano({ date: null })], fromWords('renew passport every year'), { todayStr });
    expect(undated).toMatchObject({ date: todayStr, recurrence: { type: 'yearly' }, repeatSetDate: true });
    expect(withoutVoiceRecurrence(undated).date).toBeNull();
  });

  it('replaces a rule the check dropped, and clears the mark', () => {
    const [task] = withRepeatFromWords([nano({ repeatDropped: true })], fromWords('renew passport annually'), { todayStr });
    expect(task).toMatchObject({ recurrence: { type: 'yearly' } });
    expect(task).not.toHaveProperty('repeatDropped');
  });

  it('a weekly repeat starts today and falls on its days', () => {
    const [task] = withRepeatFromWords([nano({ title: 'Water plants', date: null })], fromWords('water the plants every monday'), { todayStr });
    expect(task).toMatchObject({ date: todayStr, recurrence: { type: 'weekly', daysOfWeek: [1] }, repeatSetDate: true });
  });

  it('leaves the model\'s answer alone where the words could belong to another task, or say no repeat', () => {
    const two = [nano({ title: 'Call mom' }), nano({ title: 'Water the plants', date: null })];
    expect(withRepeatFromWords(two, fromWords('call mom tomorrow and water the plants every monday'), { todayStr })).toBe(two);
    const one = [nano()];
    expect(withRepeatFromWords(one, fromWords('renew passport on March 3rd'), { todayStr })).toBe(one);
    const kept = [nano({ recurrence: { type: 'monthly', monthDay: 3 } })];
    expect(withRepeatFromWords(kept, fromWords('renew passport every year'), { todayStr })).toBe(kept);
    expect(withRepeatFromWords([], fromWords('renew passport every year'), { todayStr })).toEqual([]);
    // The parser makes one task an utterance today; two would leave it unclear whose repeat it is.
    const [rule] = fromWords('renew passport every year');
    expect(withRepeatFromWords(one, [rule, rule], { todayStr })).toBe(one);
  });
});
