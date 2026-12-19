// The voice review card shows a parsed task's repeat, and lets it be removed
// before Apply. An AI parse sends a rule with no label, so the card draws it
// in the user's language (utils/taskUtils.js getRecurrenceLabel); the English
// parser's own label is kept.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';

const fixture = vi.hoisted(() => ({ planner: {}, features: {}, tasks: null }));
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => fixture.planner }));
vi.mock('../context/FeaturesContext.jsx', () => ({ useFeaturesCtx: () => fixture.features }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, opts = {}) => (key === 'recurrence.weeklyOnDays' ? `Semanal: ${opts.days}` : (opts.defaultValue ?? key)),
    i18n: { language: 'es' },
  }),
}));
vi.mock('./ClockTimePicker.jsx', () => ({ default: () => null }));

import VoiceInputModal from './VoiceInputModal.jsx';

globalThis.window ??= globalThis;

const render = (tasks, edits = []) => {
  fixture.tasks = tasks;
  fixture.edits = edits;
  fixture.features = {
    showVoiceInput: true, setShowVoiceInput: () => {},
    voiceIsRecording: false, voiceIsTranscribing: false, voiceIsParsing: false,
    voiceTranscript: 'x', setVoiceTranscript: () => {},
    voiceParsedTasks: tasks,
    setVoiceParsedTasks: (next) => { fixture.tasks = typeof next === 'function' ? next(fixture.tasks) : next; },
    voiceTaskTimePickerIdx: null, setVoiceTaskTimePickerIdx: () => {},
    voiceParsedEdits: edits,
    setVoiceParsedEdits: (next) => { fixture.edits = typeof next === 'function' ? next(fixture.edits) : next; },
    voiceParseError: '', setVoiceParseError: () => {},
    voiceEditingParsed: null, setVoiceEditingParsed: () => {},
    voiceManualMode: false, setVoiceManualMode: () => {},
    voiceMicError: null, voiceCanRecord: false, voiceHasTranscription: false,
    voiceStartRecording: () => {}, voiceStopRecording: () => {},
    voiceParseWithAI: () => {}, voiceApplyAllChanges: () => {},
    aiConfig: { enabled: true, provider: 'anthropic', apiKey: 'k', model: 'm' },
  };
  let root;
  act(() => { root = create(<VoiceInputModal />); });
  return root;
};
const text = (root) => root.root.findAll(n => typeof n.type === 'string').flatMap(n => n.children.filter(c => typeof c === 'string')).join(' | ');
const removeButton = (root) => root.root.find(n => n.type === 'button' && n.props['aria-label'] === 'Remove the repeat');

beforeEach(() => {
  fixture.planner = { darkMode: true, cardBg: '', borderClass: '', textPrimary: '', textSecondary: '', hoverBg: '', isTablet: false, use24HourClock: true };
});

describe('VoiceInputModal: a parsed task that repeats', () => {
  const water = { title: 'Regar las plantas', tags: [], date: '2026-12-21', time: null, duration: 15, priority: 0, recurrence: { type: 'weekly', daysOfWeek: [1, 4] } };

  it("draws an AI rule in the user's language, and removing it leaves the task", () => {
    const root = render([water]);
    expect(text(root)).toMatch(/Semanal: /);
    act(() => removeButton(root).props.onClick());
    expect(fixture.tasks).toEqual([{ title: 'Regar las plantas', tags: [], date: '2026-12-21', time: null, duration: 15, priority: 0 }]);
  });

  it('removing a rule that set the date to today takes the date too', () => {
    const root = render([{ ...water, date: '2026-12-19', repeatSetDate: true }]);
    act(() => removeButton(root).props.onClick());
    expect(fixture.tasks[0]).toMatchObject({ date: null });
    expect(fixture.tasks[0]).not.toHaveProperty('recurrence');
  });

  it("keeps the English parser's own label", () => {
    const root = render([{ ...water, title: 'Water plants', recurrence: { type: 'weekly', daysOfWeek: [1] }, recurrenceDisplay: 'Every week on Monday' }]);
    expect(text(root)).toContain('Every week on Monday');
  });

  it('a repeat the check did not keep is named on the card', () => {
    const { recurrence: _r, ...oneOff } = water;
    const root = render([{ ...oneOff, repeatDropped: true }]);
    expect(root.root.findByProps({ 'data-testid': 'voice-repeat-dropped' })).toBeTruthy();
    expect(render([oneOff]).root.findAllByProps({ 'data-testid': 'voice-repeat-dropped' })).toHaveLength(0);
  });

  it('a task with no repeat has no repeat chip', () => {
    const { recurrence: _r, ...oneOff } = water;
    const root = render([oneOff]);
    expect(root.root.findAll(n => n.type === 'button' && n.props['aria-label'] === 'Remove the repeat')).toHaveLength(0);
  });
});

// An edit to a repeating series (utils/voiceSeriesEdits.js) says how far it
// reaches and on which day, can be switched between the scopes its action
// takes, and says why when it cannot be applied.
describe('VoiceInputModal: an edit to a repeating task', () => {
  const plants = { id: 'tpl', title: 'Water plants', recurrence: { type: 'weekly', daysOfWeek: [1, 4], startDate: '2026-12-01' } };
  const edit = {
    action: 'delete', taskMatch: 'plants', resolvedTask: plants, source: 'series',
    scope: 'occurrence', scopes: ['occurrence', 'following', 'series'], occurrenceDate: '2026-12-21', unsupported: null,
  };
  const scopeButton = (root) => root.root.find(n => n.type === 'button' && n.props.title === 'Change what this applies to');
  const applyButton = (root) => root.root.findAll(n => n.type === 'button').at(-1);

  it('shows the scope and the day, and the switch steps through what the action takes', () => {
    const root = render([], [edit]);
    expect(text(root)).toContain('This occurrence');
    expect(root.root.findByProps({ 'data-testid': 'voice-series-scope' })).toBeTruthy();
    act(() => scopeButton(root).props.onClick());
    expect(fixture.edits[0].scope).toBe('following');
  });

  it('the whole series names no day', () => {
    const root = render([], [{ ...edit, scope: 'series' }]);
    expect(text(root)).toContain('All occurrences');
    expect(text(root)).not.toMatch(/·/);
  });

  it('an action with one scope has no switch', () => {
    const root = render([], [{ ...edit, action: 'complete', scopes: ['occurrence'] }]);
    expect(root.root.findAll(n => n.type === 'button' && n.props.title === 'Change what this applies to')).toHaveLength(0);
  });

  it('a flagged edit says why, and is not counted for Apply', () => {
    const root = render([], [{ ...edit, action: 'changePriority', scopes: [], scope: null, unsupported: 'priority' }]);
    expect(root.root.findByProps({ 'data-testid': 'voice-series-unsupported' }).children.join('')).toMatch(/no priority/);
    expect(applyButton(root).props.disabled).toBe(true);
  });

  it('a new repeat is drawn from the pattern Apply would write', () => {
    const root = render([], [{
      ...edit, action: 'changeRepeat', scope: 'series', scopes: ['series'],
      recurrence: { type: 'weekly', daysOfWeek: [2] }, preview: { type: 'weekly', daysOfWeek: [2], startDate: '2026-12-01' },
    }]);
    expect(text(root)).toMatch(/Semanal: /);
  });
});
