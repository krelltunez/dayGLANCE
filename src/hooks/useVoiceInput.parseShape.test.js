import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Same hook capture harness as useVoiceInput.speech.test.js. This walks the
// AI-parse leg end to end — a configured provider, a transcript, and a model
// answering in a shape the prompt did not ask for. The report was "no error,
// it just says it failed to parse a task", so what is asserted is what the
// user would SEE: a notice, and tasks from the deterministic parser.

let states = [];
let stateCursor = 0;
let refs = [];
let refCursor = 0;
vi.mock('react', () => ({
  useCallback: fn => fn,
  useEffect: () => {},
  useRef: value => {
    const index = refCursor++;
    if (!refs[index]) refs[index] = { current: value };
    return refs[index];
  },
  useState: initial => {
    const index = stateCursor++;
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
    return [states[index], next => {
      states[index] = typeof next === 'function' ? next(states[index]) : next;
    }];
  },
}));
vi.mock('i18next', () => ({ default: { t: (key, opts) => opts?.defaultValue ?? key } }));
vi.mock('../native.js', () => ({
  nativeStartRecording: () => null,
  nativeStopRecording: () => null,
  triggerHaptic: () => {},
  nativeSupportsSpeech: () => false,
  nativeStartSpeech: () => null,
  nativeStopSpeech: () => {},
  nativeCancelSpeech: () => {},
}));

const aiJSON = vi.fn();
vi.mock('../ai.js', async (importOriginal) => ({
  ...(await importOriginal()),
  aiJSON: (...args) => aiJSON(...args),
}));

const { default: useVoiceInput } = await import('./useVoiceInput.js');

const SETTERS = [
  'setTasks', 'setUnscheduledTasks', 'setRecurringTasks', 'setShowVoiceInput',
  'setVoiceTranscript', 'setVoiceIsRecording', 'setVoiceIsTranscribing',
  'setVoiceParsedTasks', 'setVoiceParsedEdits', 'setVoiceIsParsing',
  'setVoiceParseError', 'setVoiceEditingParsed', 'setVoiceManualMode',
  'setVoiceMicError',
];

let seen;
/** One render of the hook with a given transcript, AI parse configured. */
const useTestVoice = (voiceTranscript, extraDeps = {}) => {
  stateCursor = 0;
  refCursor = 0;
  seen = {};
  const deps = {
    // A keyed, non-transcribing provider: parsing goes to the AI, speech does not.
    aiConfig: { enabled: true, provider: 'anthropic', apiKey: 'k', model: 'm' },
    allTags: [], colors: [{ class: 'bg-blue-500' }],
    tasks: [], unscheduledTasks: [],
    isVisibleForUser: () => true,
    pushUndo: () => {}, moveToRecycleBin: () => {},
    showVoiceInput: true,
    voiceCanRecord: false,
    voiceTranscript, voiceIsRecording: false, voiceIsTranscribing: false,
    voiceParsedTasks: null, voiceParsedEdits: null,
    voiceEditingParsed: null, voiceManualMode: false,
    voiceRecorderRef: refs[0] || (refs[0] = { current: null }),
    voiceAudioChunksRef: refs[1] || (refs[1] = { current: [] }),
    voiceAutoStartRef: refs[2] || (refs[2] = { current: false }),
    voiceAllTagsRef: refs[3] || (refs[3] = { current: [] }),
    voiceBuildTaskContextRef: refs[4] || (refs[4] = { current: () => 'No tasks currently.' }),
    voiceResolveTaskMatchRef: refs[5] || (refs[5] = { current: () => null }),
    ...extraDeps,
  };
  for (const name of SETTERS) deps[name] = v => { seen[name] = v; };
  refCursor = 6;
  return useVoiceInput(deps);
};

// The modal's Parse button and the post-transcription parse share one path
// (parseTranscriptNow); voiceParseWithAI is its public entry. Named use* to
// satisfy rules-of-hooks, as the harness helpers in the sibling tests are.
// Synchronous on purpose — rules-of-hooks forbids a hook call inside an
// async function; the returned promise is what the tests await.
const useParse = (text, extraDeps) => useTestVoice(text, extraDeps).voiceParseWithAI();

beforeEach(() => {
  states = [];
  refs = [];
  aiJSON.mockReset();
  globalThis.window = { navigator: { language: 'en-US' } };
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
});

afterEach(() => {
  delete globalThis.window;
  delete globalThis.localStorage;
});

describe('AI voice parse — response shape', () => {
  // The report, exactly. Before: {} → newTasks [] → "No tasks or edits were
  // parsed from your input", and no error anywhere.
  it('an empty-object answer falls back to the deterministic parser WITH a visible notice', async () => {
    aiJSON.mockResolvedValue({});
    await useParse('call mom tomorrow at 3pm');

    expect(aiJSON).toHaveBeenCalledTimes(1);
    expect(seen.setVoiceParseError).toMatch(/format the app couldn't read/i);
    expect(seen.setVoiceParsedTasks.length).toBeGreaterThan(0);
    expect(seen.setVoiceParsedTasks[0].title).toMatch(/call mom/i);
    expect(seen.setVoiceParsedEdits).toEqual([]);
    expect(seen.setVoiceIsParsing).toBe(false);
  });

  it.each([
    ['a prose answer in an object', { answer: 'Sure, I added it.' }],
    ['null', null],
    ['a bare string', 'call mom'],
  ])('%s is treated the same way', async (_label, value) => {
    aiJSON.mockResolvedValue(value);
    await useParse('buy milk');
    expect(seen.setVoiceParseError).toMatch(/format the app couldn't read/i);
    expect(seen.setVoiceParsedTasks.length).toBeGreaterThan(0);
  });

  // The distinction the bug erased. A right-shaped answer that is empty is a
  // fact about the transcript — no notice, and the deterministic parser must
  // NOT be substituted, or "hello there" would become a task called "Hello there".
  it('a right-shaped empty answer is accepted as "nothing to do", with no notice', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [] });
    await useParse('hello there');

    expect(seen.setVoiceParseError).toBe(''); // cleared by voiceParseWithAI, never set after
    expect(seen.setVoiceParsedTasks).toEqual([]);
    expect(seen.setVoiceParsedEdits).toEqual([]);
  });

  it('accepts the common "tasks" drift silently and capitalises titles', async () => {
    aiJSON.mockResolvedValue({ tasks: [{ title: 'buy milk', tags: [], date: null, time: null, duration: 15, priority: 0 }] });
    await useParse('buy milk');

    expect(seen.setVoiceParseError).toBe('');
    expect(seen.setVoiceParsedTasks).toEqual([expect.objectContaining({ title: 'Buy milk', duration: 15 })]);
  });

  it('resolves edit commands against the live task list, as before', async () => {
    // The hook installs its OWN resolver into voiceResolveTaskMatchRef on every
    // render, so the only honest way to test resolution is through real tasks.
    const report = { id: 't1', title: 'Write report', completed: false, duration: 30 };
    aiJSON.mockResolvedValue({ newTasks: [], edits: [{ action: 'complete', taskMatch: 'report' }] });
    await useParse('mark the report as done', { unscheduledTasks: [report] });

    expect(seen.setVoiceParsedEdits).toEqual([
      expect.objectContaining({ action: 'complete', resolvedTask: report, source: 'inbox' }),
    ]);
  });

  // The Settings › AI "Voice task input" toggle: off means the model is not
  // consulted at all — deterministic parse, no notice — even with a keyed,
  // enabled provider. It used to have no effect on the pipeline whatsoever.
  it('with AI on but the voice toggle off, parses deterministically and never calls the model', async () => {
    aiJSON.mockResolvedValue({ newTasks: [{ title: 'from the model' }], edits: [] });
    await useParse('call mom tomorrow at 3pm', {
      aiConfig: { enabled: true, provider: 'anthropic', apiKey: 'k', model: 'm', features: { voiceTaskInput: false } },
    });

    expect(aiJSON).not.toHaveBeenCalled();
    expect(seen.setVoiceParseError).toBe('');
    expect(seen.setVoiceParsedTasks[0].title).toMatch(/call mom/i);
    expect(seen.setVoiceParsedEdits).toEqual([]);
  });

  // Regression guard for the path that already worked: a thrown AI error keeps
  // its own message and still falls back.
  it('a failed AI call keeps its message and falls back, unchanged', async () => {
    aiJSON.mockRejectedValue(new Error('AI response did not contain valid JSON'));
    await useParse('call mom tomorrow');

    expect(seen.setVoiceParseError).toBe('AI response did not contain valid JSON');
    expect(seen.setVoiceParsedTasks[0].title).toMatch(/call mom/i);
  });
});

// "Water the plants every Monday" with AI on used to make a one-off: the
// prompt asked for no repeat, and only the English-only deterministic parser
// could make a series. Walked from the model's answer through the review list
// to Apply, where the series is written, in the language the user spoke.
describe('AI voice parse — a repeating task', () => {
  const useApply = (voiceParsedTasks) => useTestVoice('', { voiceParsedTasks, voiceParsedEdits: [] }).voiceApplyAllChanges();
  const written = (name) => (typeof seen[name] === 'function' ? seen[name]([]) : seen[name]);

  it('keeps the rule for review, and Apply writes a series that starts on the date', async () => {
    aiJSON.mockResolvedValue({ newTasks: [{
      title: 'regar las plantas', tags: [], date: '2026-12-21', time: null, duration: 15, priority: 0,
      recurrence: { type: 'weekly', daysOfWeek: [4, 1] },
    }], edits: [] });
    await useParse('regar las plantas cada lunes y jueves');

    const [parsed] = seen.setVoiceParsedTasks;
    expect(parsed).toMatchObject({ title: 'Regar las plantas', date: '2026-12-21', recurrence: { type: 'weekly', daysOfWeek: [1, 4] } });

    useApply(seen.setVoiceParsedTasks);
    expect(written('setRecurringTasks')).toEqual([expect.objectContaining({
      title: 'Regar las plantas', isAllDay: true, duration: 15,
      recurrence: { type: 'weekly', daysOfWeek: [1, 4], startDate: '2026-12-21' },
    })]);
    expect(seen.setTasks).toBeUndefined();
    expect(seen.setUnscheduledTasks).toBeUndefined();
  });

  // The report: "renew passport every year on March 3rd" gave a one-off,
  // because the model named the day in the rule as well as the date.
  it('a yearly rule that also names its day makes a series on that day', async () => {
    aiJSON.mockResolvedValue({ newTasks: [{
      title: 'renew passport', tags: ['travel'], date: '2027-03-03', time: null, duration: 30, priority: 2,
      recurrence: { type: 'yearly', month: 3, day: 3 },
    }], edits: [] });
    await useParse('renew passport every year on March 3rd');
    expect(seen.setVoiceParsedTasks[0]).toMatchObject({ date: '2027-03-03', recurrence: { type: 'yearly' } });
    useApply(seen.setVoiceParsedTasks);
    expect(written('setRecurringTasks')).toEqual([expect.objectContaining({
      title: 'Renew passport #travel', recurrence: { type: 'yearly', startDate: '2027-03-03' },
    })]);
    expect(written('setRecurringTasks')[0]).not.toHaveProperty('repeatDropped');
  });

  // The second report: Gemini Nano sent no rule at all for "every year" and
  // "annually". The words are read by the app's own parser as a second opinion.
  it.each([
    ['renew passport every year on March 3rd', '2027-03-03'],
    ['renew passport annually', '2027-03-03'],
  ])('a model that leaves the repeat out of "%s" still makes a series', async (said, date) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00'));
    try {
      aiJSON.mockResolvedValue({ newTasks: [{ title: 'renew passport', tags: ['travel'], date: '2027-03-03', time: null, duration: 30, priority: 2 }], edits: [] });
      await useParse(said);
      expect(seen.setVoiceParsedTasks[0]).toMatchObject({ date, recurrence: { type: 'yearly' } });
      useApply(seen.setVoiceParsedTasks);
      expect(written('setRecurringTasks')).toEqual([expect.objectContaining({ recurrence: { type: 'yearly', startDate: date } })]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a yearly rule with no date starts today', async () => {
    aiJSON.mockResolvedValue({ newTasks: [{ title: 'renew passport', date: null, time: null, duration: 30, recurrence: { type: 'yearly' } }], edits: [] });
    await useParse('renew passport every year');
    expect(seen.setVoiceParsedTasks[0]).toMatchObject({ recurrence: { type: 'yearly' }, repeatSetDate: true });
    expect(seen.setVoiceParsedTasks[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('a rule the engine cannot represent leaves a one-off, made as before', async () => {
    aiJSON.mockResolvedValue({ newTasks: [{
      title: 'stretch every 3 days', date: null, time: null, duration: 10, priority: 0,
      recurrence: { type: 'daily', interval: 3 },
    }], edits: [] });
    await useParse('stretch every 3 days');

    expect(seen.setVoiceParsedTasks[0]).not.toHaveProperty('recurrence');
    useApply(seen.setVoiceParsedTasks);
    expect(seen.setRecurringTasks).toBeUndefined();
    expect(written('setUnscheduledTasks')).toEqual([expect.objectContaining({ title: 'Stretch every 3 days', duration: 10 })]);
  });
});

// Editing a repeating task by voice: the series is in what the model is
// shown, its edit is planned for the review (which day, how far), and Apply
// writes it to the series list through the app's own planners.
describe('AI voice parse — editing a repeating task', () => {
  const plants = {
    id: 'tpl-plants', title: 'Water plants', startTime: '08:00', duration: 15, isAllDay: false,
    recurrence: { type: 'weekly', daysOfWeek: [1, 4], startDate: '2026-12-01' }, completedDates: [], exceptions: {},
  };
  const errand = { id: 'one-off', title: 'Water plants at mum\'s', date: '2026-12-20', startTime: '10:00', duration: 30 };
  const deps = (more = {}) => ({ recurringTasks: [plants], ...more });
  const useApplyEdits = (voiceParsedEdits, more = {}) =>
    useTestVoice('', { ...deps(more), voiceParsedTasks: [], voiceParsedEdits }).voiceApplyAllChanges();
  const series = () => seen.setRecurringTasks([plants]);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00'));
  });
  afterEach(() => vi.useRealTimers());

  it('shows the model the series, with its pattern and next date', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [] });
    await useParse('hello', deps());
    expect(aiJSON.mock.calls[0][0]).toContain('"Water plants" — REPEATING weekly on Mon, Thu; next 2026-12-21 at 08:00, 15min');
  });

  it('plans the edit for review, and Apply writes it to that one day', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [
      { action: 'move', taskMatch: 'water plants', time: '07:00', scope: 'occurrence', occurrenceDate: '2026-12-24' },
    ] });
    await useParse('water the plants at 7 on thursday', deps());
    const [edit] = seen.setVoiceParsedEdits;
    expect(edit).toMatchObject({ source: 'series', scope: 'occurrence', occurrenceDate: '2026-12-24', unsupported: null });
    expect(edit.resolvedTask.id).toBe('tpl-plants');

    useApplyEdits(seen.setVoiceParsedEdits);
    const [next] = series();
    expect(next.startTime).toBe('08:00');
    expect(next.exceptions['2026-12-24'].startTime).toBe('07:00');
    expect(seen.setTasks).toBeUndefined();
  });

  it('a scope switched on the card is the scope Apply writes', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [{ action: 'rename', taskMatch: 'plants', newTitle: 'Water herbs' }] });
    await useParse('call the plants water herbs', deps());
    const [edit] = seen.setVoiceParsedEdits;
    expect(edit.source).toBe('series');
    useApplyEdits([{ ...edit, scope: 'series' }]);
    expect(series()[0].title).toBe('Water herbs');
  });

  it('a one-off whose title matches is still found first when the edit names no series', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [{ action: 'rename', taskMatch: 'water plants', newTitle: 'x' }] });
    await useParse('rename water plants to x', deps({ tasks: [errand] }));
    expect(seen.setVoiceParsedEdits[0]).toMatchObject({ source: 'scheduled', resolvedTask: { id: 'one-off' } });
  });

  it('a scope or a day sends the edit to the series even beside a one-off of that name', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [{ action: 'rename', taskMatch: 'water plants', newTitle: 'x', scope: 'series' }] });
    await useParse('rename water plants to x from now on', deps({ tasks: [errand] }));
    expect(seen.setVoiceParsedEdits[0]).toMatchObject({ source: 'series', resolvedTask: { id: 'tpl-plants' } });
  });

  it('marks the last time done when no day is said', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [{ action: 'complete', taskMatch: 'plants' }] });
    await useParse('I watered the plants', deps());
    useApplyEdits(seen.setVoiceParsedEdits);
    expect(series()[0].completedDates).toEqual(['2026-12-17']);
  });

  it('deleting the series records its tombstone, as the delete dialog does', async () => {
    const setItem = vi.fn();
    globalThis.localStorage = { getItem: () => null, setItem, removeItem() {} };
    aiJSON.mockResolvedValue({ newTasks: [], edits: [{ action: 'delete', taskMatch: 'plants', scope: 'series' }] });
    await useParse('delete watering the plants altogether', deps());
    useApplyEdits(seen.setVoiceParsedEdits);
    expect(series()).toEqual([]);
    expect(setItem).toHaveBeenCalledWith('day-planner-deleted-task-ids', expect.stringContaining('tpl-plants'));
  });

  it('deleting one day records no tombstone', async () => {
    const setItem = vi.fn();
    globalThis.localStorage = { getItem: () => null, setItem, removeItem() {} };
    aiJSON.mockResolvedValue({ newTasks: [], edits: [{ action: 'delete', taskMatch: 'plants' }] });
    await useParse('no plants on monday', deps());
    useApplyEdits(seen.setVoiceParsedEdits);
    expect(series()[0].exceptions['2026-12-21']).toEqual({ deleted: true });
    expect(setItem).not.toHaveBeenCalled();
  });

  it('an edit the card flags is shown and never applied', async () => {
    aiJSON.mockResolvedValue({ newTasks: [], edits: [
      { action: 'move', taskMatch: 'plants', date: '2026-12-22', time: '08:00' },
      { action: 'changePriority', taskMatch: 'plants', priority: 3, scope: 'series' },
    ] });
    await useParse('move the plants to tuesday and make them high priority', deps());
    expect(seen.setVoiceParsedEdits.map(e => e.unsupported)).toEqual(['moveDate', 'priority']);
    useApplyEdits(seen.setVoiceParsedEdits);
    expect(seen.setRecurringTasks).toBeUndefined();
  });
});
