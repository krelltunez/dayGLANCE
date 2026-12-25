import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// No renderer: the hook is called once and its callbacks are driven directly,
// so a plain ref object persists across clicks just as React's would.
vi.mock('react', () => ({
  useCallback: (fn) => fn,
  useEffect: () => {},
  useRef: (init) => ({ current: init }),
}));

const aiComplete = vi.fn();
vi.mock('../ai.js', async (importOriginal) => ({ ...(await importOriginal()), aiComplete: (...args) => aiComplete(...args) }));
vi.mock('../utils/aiLanguage.js', () => ({ currentAiLanguage: () => 'en' }));

const { default: useDailyBriefings } = await import('./useDailyBriefings.js');

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup(extra = {}) {
  const setters = {
    setMorningGlanceText: vi.fn(), setMorningGlanceLoading: vi.fn(),
    setMorningGlanceError: vi.fn(), setMorningGlanceDismissed: vi.fn(),
    setEveningGlanceText: vi.fn(), setEveningGlanceLoading: vi.fn(),
    setEveningGlanceError: vi.fn(), setEveningGlanceDismissed: vi.fn(),
  };
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const hook = useDailyBriefings({
    aiConfig: {
      enabled: true, provider: 'ollama',
      features: { morningSummary: true, eveningReflection: true },
    },
    tasks: [], recurringTasks: [], unscheduledTasks: [],
    goalsProjectsEnabled: false,
    isVisibleForUser: () => true,
    getOverdueTasks: () => [],
    ...setters,
    ...extra,
  });
  return { hook, setters };
}

describe('useDailyBriefings refresh guard', () => {
  beforeEach(() => {
    aiComplete.mockReset();
    globalThis.localStorage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() };
  });

  afterEach(() => {
    delete globalThis.localStorage;
  });

  it.each([
    ['generateMorningSummary', 'setMorningGlanceText'],
    ['generateEveningReflection', 'setEveningGlanceText'],
  ])('%s sends one request while one is in flight', async (fn, setText) => {
    const { hook, setters } = setup();
    const first = deferred();
    aiComplete.mockReturnValueOnce(first.promise);

    const a = hook[fn](true);
    const b = hook[fn](true);
    const c = hook[fn](true);
    expect(aiComplete).toHaveBeenCalledTimes(1);

    first.resolve(' briefing ');
    await Promise.all([a, b, c]);
    expect(setters[setText]).toHaveBeenCalledWith('briefing');

    // Once it settles, a refresh goes out again.
    aiComplete.mockResolvedValueOnce('again');
    await hook[fn](true);
    expect(aiComplete).toHaveBeenCalledTimes(2);
  });

  it('releases the guard after a failed request', async () => {
    const { hook, setters } = setup();
    aiComplete.mockRejectedValueOnce(new Error('boom'));
    await hook.generateMorningSummary(true);
    expect(setters.setMorningGlanceError).toHaveBeenCalledWith('boom');

    aiComplete.mockResolvedValueOnce('ok');
    await hook.generateMorningSummary(true);
    expect(aiComplete).toHaveBeenCalledTimes(2);
    expect(setters.setMorningGlanceLoading).toHaveBeenLastCalledWith(false);
  });

  it('the morning and evening guards are independent', async () => {
    const { hook } = setup();
    const morning = deferred();
    aiComplete.mockReturnValueOnce(morning.promise).mockResolvedValueOnce('evening');

    const m = hook.generateMorningSummary(true);
    await hook.generateEveningReflection(true);
    expect(aiComplete).toHaveBeenCalledTimes(2);

    morning.resolve('morning');
    await m;
  });
});

describe('what was missed (docs/missed-tasks-log.md)', () => {
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const missedRowsOf = (date) => (date === todayStr ? [
    { title: 'Call the bank', date, startTime: '14:00', missedKind: 'task', missedReason: 'no time' },
    { title: 'Run', date, startTime: '07:00', missedKind: 'occurrence', missedReason: '' },
    { title: 'File the form', date, isAllDay: true, fromInbox: true, missedKind: 'task', missedReason: '' },
  ] : []);
  beforeEach(() => {
    aiComplete.mockReset().mockResolvedValue('text');
    globalThis.localStorage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() };
  });
  afterEach(() => { delete globalThis.localStorage; });
  const ask = async (fn) => {
    const { hook } = setup({ tasks: [{ id: 'd', title: 'Done', date: todayStr, completed: true }], missedRowsOf });
    await hook[fn](true);
    return aiComplete.mock.calls[0][1];
  };

  it('the evening reflection is told each with its reason, and rates the scheduled one-off task as not done', async () => {
    const prompt = await ask('generateEveningReflection');
    expect(prompt).toContain('Logged as missed today (3): Call the bank, planned at 14:00, reason given: "no time"; Run (recurring), planned at 07:00; File the form.');
    expect(prompt).toContain('Completion rate: 50%.');
    expect(prompt).not.toMatch(/To consider for tomorrow[^\n]*Call the bank/);
  });

  it('the morning summary is not: its reasons go nowhere else', async () => {
    expect(await ask('generateMorningSummary')).not.toMatch(/Call the bank|no time/);
  });
});
