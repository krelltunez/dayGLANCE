import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import { SyncContext } from '../../context/SyncContext.jsx';
import { GoalForm } from './GoalDashboard.jsx';
import GoalCard from './GoalCard.jsx';

// A goal's wish (#1686, utils/goalWish.js): chosen in the real goal form,
// shown as the why on the real goal card. Both sit behind the Aspire switch,
// and neither touches a link this user cannot see.

const planner = {
  tasks: [], unscheduledTasks: [], recurringTasks: [], currentTimeMinutes: 600,
  isMobile: false, isTablet: false, darkMode: false, use24HourClock: false,
  cardBg: '', borderClass: '', textPrimary: '', textSecondary: '', hoverBg: '',
};
const wishes = [
  { id: 'w1', kind: 'wish', text: 'Become a published author' },
  { id: 'w2', kind: 'wish', text: 'Hike with my kids at 60' },
];
const goal = (extra = {}) => ({ id: 'g1', title: 'Publish my first book', status: 'active', color: 'bg-blue-500', ...extra });

async function wrap(element, features = {}) {
  const bundle = await loaders.en();
  const i18n = i18next.createInstance();
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return (
    <I18nextProvider i18n={i18n}>
      <DayPlannerContext.Provider value={planner}>
        <FeaturesContext.Provider value={{ multiUserEnabled: false, users: [], goals: [], projects: [], areas: [], isVisibleForUser: () => true, updateGoal: vi.fn(), aspireEnabled: true, wishes, ...features }}>
          <SyncContext.Provider value={{ obsidianConfig: { enabled: false }, openInObsidian: vi.fn() }}>
            {element}
          </SyncContext.Provider>
        </FeaturesContext.Provider>
      </DayPlannerContext.Provider>
    </I18nextProvider>
  );
}

async function form(props, features) {
  const onSave = vi.fn();
  let root;
  const tree = await wrap(<GoalForm onSave={onSave} onCancel={vi.fn()} {...props} />, features);
  await act(async () => { root = create(tree); });
  const r = root.root;
  const select = () => r.findAll((n) => n.type === 'select' && n.props.id === 'goal-form-wish')[0];
  return {
    select,
    choose: (value) => act(() => { select().props.onChange({ target: { value } }); }),
    title: (value) => act(() => { r.findAll((n) => n.type === 'input')[0].props.onChange({ target: { value } }); }),
    submit: () => act(() => { r.find((n) => n.type === 'form').props.onSubmit({ preventDefault: vi.fn() }); }),
    saved: () => onSave.mock.calls[0][0],
  };
}

describe('GoalForm: the wish a goal answers', () => {
  it('offers the wishes and saves the one chosen', async () => {
    const f = await form({ initial: goal() });
    expect(f.select().findAll((n) => n.type === 'option').map((o) => o.props.value)).toEqual(['', 'w1', 'w2']);
    expect(f.select().props.value).toBe('');
    f.choose('w2');
    f.submit();
    expect(f.saved().wishId).toBe('w2');
  });

  it('opens on the goal\'s wish, and choosing none clears the link', async () => {
    const f = await form({ initial: goal({ wishId: 'w1' }) });
    expect(f.select().props.value).toBe('w1');
    f.choose('');
    f.submit();
    expect('wishId' in f.saved()).toBe(true);
    expect(f.saved().wishId).toBeUndefined();
  });

  // MUTATION: save `wishId: wishId || undefined` always, and an edit of the
  // title clears a link to another member's wish.
  it('an edit that leaves the choice alone says nothing about the link', async () => {
    const f = await form({ initial: goal({ wishId: 'someone-elses' }) });
    expect(f.select().props.value).toBe('');
    f.title('Publish my first novel');
    f.submit();
    expect('wishId' in f.saved()).toBe(false);
  });

  it('a new goal made from the notebook starts on that wish', async () => {
    const f = await form({ presetWishId: 'w2' });
    expect(f.select().props.value).toBe('w2');
    f.title('Walk the Dolomites');
    f.submit();
    expect(f.saved().wishId).toBe('w2');
  });

  it('a new goal with no wish chosen saves no field', async () => {
    const f = await form({});
    f.title('Run a 10K');
    f.submit();
    expect('wishId' in f.saved()).toBe(false);
  });

  it('is not offered with Aspire off, or with no wish written, and then saves nothing about the link', async () => {
    const off = await form({ initial: goal({ wishId: 'w1' }) }, { aspireEnabled: false });
    expect(off.select()).toBeUndefined();
    off.submit();
    expect('wishId' in off.saved()).toBe(false);
    const none = await form({ initial: goal() }, { wishes: [] });
    expect(none.select()).toBeUndefined();
  });
});

describe('GoalCard: the why line', () => {
  const card = async (g, features) => renderToStaticMarkup(await wrap(<GoalCard goal={g} projects={[]} onEdit={vi.fn()} onNewProject={vi.fn()} compactEmpty />, features));

  it('shows the wish whole under the goal', async () => {
    const html = await card(goal({ wishId: 'w1' }));
    expect(html).toContain('data-goal-why="g1"');
    expect(html).toContain('Become a published author');
    expect(html).toContain('aria-label="Wish: Become a published author"');
  });

  it('shows nothing for a goal with no wish, or one whose wish this user does not hold', async () => {
    expect(await card(goal())).not.toContain('data-goal-why');
    expect(await card(goal({ wishId: 'removed' }))).not.toContain('data-goal-why');
  });

  it('shows nothing with Aspire off', async () => {
    expect(await card(goal({ wishId: 'w1' }), { aspireEnabled: false })).not.toContain('data-goal-why');
  });
});
