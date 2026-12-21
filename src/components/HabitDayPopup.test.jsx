import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../context/FeaturesContext.jsx';
import en from '../../public/locales/en/translation.json';
import HabitDayPopup from './HabitDayPopup.jsx';

// The suite runs without a DOM; the popup only listens on document for Escape,
// so an EventTarget stands in for it.
if (typeof globalThis.document === 'undefined') globalThis.document = new EventTarget();

const i18n = i18next.createInstance();
await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } }, interpolation: { escapeValue: false } });

const DAY = '2026-12-20'; // a Sunday
const READ = { id: 'read', name: 'Read', icon: 'BookOpen', color: 'blue', type: 'doMore', target: 1, scheduledDays: [0, 1, 2, 3, 4, 5, 6] };
const GYM = { id: 'gym', name: 'Gym', icon: 'Dumbbell', color: 'red', type: 'doMore', target: 1, scheduledDays: [1, 2, 3, 4, 5] };
const STEPS = { id: 'steps', name: 'Steps', icon: 'Footprints', color: 'green', type: 'doMore', target: 8000, unit: 'steps', source: 'healthConnect', scheduledDays: [0, 1, 2, 3, 4, 5, 6] };

let features;
const planner = { darkMode: false, cardBg: 'bg-white', borderClass: 'border', textPrimary: '', textSecondary: '' };
const mount = () => {
  let root;
  act(() => {
    root = create(
      <I18nextProvider i18n={i18n}>
        <DayPlannerContext.Provider value={planner}>
          <FeaturesContext.Provider value={features}><HabitDayPopup /></FeaturesContext.Provider>
        </DayPlannerContext.Provider>
      </I18nextProvider>,
    );
  });
  return root;
};
const item = (root, id) => root.root.find((n) => n.props['data-habit-day-item'] === id);
const byLabel = (node, label) => node.find((n) => n.type === 'button' && n.props['aria-label'] === label);

beforeEach(() => {
  features = {
    habitDayPopup: DAY,
    setHabitDayPopup: vi.fn(),
    activeHabits: [READ, GYM, STEPS],
    habitLogs: { [DAY]: { read: 0, steps: 4200 } },
    setHabitCountOn: vi.fn(),
  };
});

describe('HabitDayPopup', () => {
  it('renders nothing while no day is open', () => {
    features.habitDayPopup = null;
    expect(mount().toJSON()).toBeNull();
  });

  it("lists the day's scheduled habits, not the ones off that weekday", () => {
    const root = mount();
    const ids = root.root.findAll((n) => typeof n.type === 'string' && n.props['data-habit-day-item']).map((n) => n.props['data-habit-day-item']);
    expect(ids).toEqual(['read', 'steps']);
  });

  it('logs a missed habit on that day, not today (#2608): a tap on the ring or on +', () => {
    const root = mount();
    const [ring, plus] = item(root, 'read').findAll((n) => n.type === 'button' && n.props['aria-label'] === 'One more: Read');
    act(() => ring.props.onClick());
    expect(features.setHabitCountOn).toHaveBeenLastCalledWith(DAY, 'read', 1);
    act(() => plus.props.onClick());
    expect(features.setHabitCountOn).toHaveBeenCalledTimes(2);
    expect(features.setHabitCountOn).toHaveBeenLastCalledWith(DAY, 'read', 1);
  });

  it('corrects a count down, and never below zero', () => {
    features.habitLogs = { [DAY]: { read: 2 } };
    let root = mount();
    act(() => byLabel(item(root, 'read'), 'One less: Read').props.onClick());
    expect(features.setHabitCountOn).toHaveBeenLastCalledWith(DAY, 'read', 1);

    features.habitLogs = { [DAY]: {} };
    root = mount();
    expect(byLabel(item(root, 'read'), 'One less: Read').props.disabled).toBe(true);
  });

  it('keeps a health-synced habit read-only', () => {
    const root = mount();
    const steps = item(root, 'steps');
    expect(steps.findAll((n) => n.type === 'button' && /One (more|less)/.test(n.props['aria-label'] || ''))).toHaveLength(0);
    const ring = steps.find((n) => n.type === 'button');
    expect(ring.props.onClick).toBeUndefined();
  });

  it('closes on Escape', () => {
    const root = mount();
    act(() => { document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' })); });
    expect(features.setHabitDayPopup).toHaveBeenCalledWith(null);
    act(() => root.unmount());
  });
});
