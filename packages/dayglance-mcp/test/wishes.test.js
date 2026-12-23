import { describe, it, expect } from 'vitest';
import { buildWishes, wishOfGoal, wishesOf } from '../src/wishes.js';
import { buildMcpReadState } from '../src/readState.js';
import { handleMcpRequest, goalItem } from '../src/readModel.js';

// #1686: Aspire's notebook on the read surface.
const AT = '2026-12-01T00:00:00.000Z';
const NOW = new Date('2026-12-16T09:00:00Z');
const row = (id, kind, text, order, extra = {}) => ({ id, kind, text, order, createdAt: AT, updatedAt: AT, ...extra });
const goal = (id, extra = {}) => ({ id, title: id, status: 'active', ...extra });

const WISHES = {
  w2: row('w2', 'wish', 'Hike the Dolomites at sixty', 2),
  w1: row('w1', 'wish', 'Become a published author', 1),
  w3: row('w3', 'wish', 'Speak Italian', 3),
  gone: { ...row('gone', 'wish', '', 4), deleted: true },
  m1: row('m1', 'motto', 'Done beats perfect', 1),
};
const GOALS = [
  goal('book', { wishId: 'w1' }), goal('draft', { wishId: 'w1', status: 'completed' }),
  goal('walk', { wishId: 'w2' }), goal('old', { wishId: 'w2', status: 'archived' }),
  goal('sail'), goal('lost', { wishId: 'gone' }), goal('unknown', { wishId: 'nowhere' }),
];
const state = (data = {}, opts = {}) => buildMcpReadState({ wishes: WISHES, goals: GOALS, aspireEnabled: true, ...data }, { now: NOW, timeZone: 'UTC', ...opts });

describe('buildWishes', () => {
  it('lists the two pages in notebook order, each wish with the goals that answer it', () => {
    expect(buildWishes(state())).toEqual({
      aspire_enabled: true,
      wishes: [
        { id: 'w1', text: 'Become a published author', goal_ids: ['book', 'draft'] },
        // An archived goal is out of the workspace: not listed.
        { id: 'w2', text: 'Hike the Dolomites at sixty', goal_ids: ['walk'] },
        { id: 'w3', text: 'Speak Italian', goal_ids: [] },
      ],
      mottos: [{ id: 'm1', text: 'Done beats perfect' }],
    });
  });

  it('reads nothing of the notebook while Aspire is off, or when the switch was never said', () => {
    const empty = { aspire_enabled: false, wishes: [], mottos: [] };
    expect(buildWishes(state({ aspireEnabled: false }))).toEqual(empty);
    expect(buildWishes(state({ aspireEnabled: undefined }))).toEqual(empty);
    // Only `true` turns it on: a host's stray value does not.
    expect(buildWishes(state({ aspireEnabled: 'yes' }))).toEqual(empty);
    expect(buildWishes(null)).toEqual(empty);
  });

  it('an empty notebook is two empty pages, with Aspire on', () => {
    expect(buildWishes(state({ wishes: undefined }))).toEqual({ aspire_enabled: true, wishes: [], mottos: [] });
  });

  it("is the member's own under multi-user: their lines and the unowned ones, and the goals they see", () => {
    const wishes = {
      mine: row('mine', 'wish', 'Mine', 1, { owner: 'me' }),
      theirs: row('theirs', 'wish', 'Theirs', 2, { owner: 'you' }),
      shared: row('shared', 'wish', 'From before', 3),
      motto: row('motto', 'motto', 'Their motto', 1, { owner: 'you' }),
    };
    const goals = [
      goal('g1', { wishId: 'mine', assignedUserSyncIds: ['me'] }),
      goal('g2', { wishId: 'mine', assignedUserSyncIds: ['you'] }),
      goal('g3', { wishId: 'theirs', assignedUserSyncIds: ['me'] }),
    ];
    const mine = state({ wishes, goals, multiUserEnabled: true }, { userSyncId: 'me' });
    expect(buildWishes(mine)).toEqual({
      aspire_enabled: true,
      wishes: [{ id: 'mine', text: 'Mine', goal_ids: ['g1'] }, { id: 'shared', text: 'From before', goal_ids: [] }],
      mottos: [],
    });
    // With multi-user off there are no members: every line is read.
    expect(buildWishes(state({ wishes, goals }, { userSyncId: 'me' })).wishes.map((w) => w.id)).toEqual(['mine', 'theirs', 'shared']);
  });
});

describe('a goal names its wish', () => {
  it('as wish_id and wish, when it names one this user holds', () => {
    const s = state();
    expect(wishOfGoal(GOALS[0], s)).toEqual({ wish_id: 'w1', wish: 'Become a published author' });
    expect(goalItem(GOALS[0], s)).toMatchObject({ id: 'book', wish_id: 'w1', wish: 'Become a published author' });
  });

  it('and says nothing for no wish, a removed one, an unknown one, or with Aspire off', () => {
    const s = state();
    for (const g of [GOALS[4], GOALS[5], GOALS[6]]) {
      expect(wishOfGoal(g, s)).toBeNull();
      expect(goalItem(g, s)).not.toHaveProperty('wish_id');
      expect(goalItem(g, s)).not.toHaveProperty('wish');
    }
    const off = state({ aspireEnabled: false });
    expect(wishesOf(off)).toEqual([]);
    expect(goalItem(GOALS[0], off)).not.toHaveProperty('wish_id');
    expect(goalItem(GOALS[0], off)).not.toHaveProperty('wish');
  });

  it("says nothing for another member's wish", () => {
    const wishes = { theirs: row('theirs', 'wish', 'Theirs', 1, { owner: 'you' }) };
    const s = state({ wishes, goals: [goal('g', { wishId: 'theirs' })], multiUserEnabled: true }, { userSyncId: 'me' });
    expect(goalItem(goal('g', { wishId: 'theirs' }), s)).not.toHaveProperty('wish');
  });
});

describe('over the read model', () => {
  it('list_wishes answers the notebook, and goal_progress carries each goal\'s wish', () => {
    const s = state();
    const listed = handleMcpRequest(s, { method: 'list_wishes', params: {} });
    expect(listed.ok).toBe(true);
    expect(listed.data.wishes.map((w) => w.id)).toEqual(['w1', 'w2', 'w3']);
    const tree = handleMcpRequest(s, { method: 'goal_progress', params: {} });
    const byId = Object.fromEntries(tree.data.goals.map((g) => [g.id, g]));
    expect(byId.book).toMatchObject({ wish_id: 'w1', wish: 'Become a published author' });
    expect(byId.walk).toMatchObject({ wish_id: 'w2' });
    expect(byId.sail).not.toHaveProperty('wish_id');
  });

  it('with Aspire off the tree has no wish on any goal', () => {
    const tree = handleMcpRequest(state({ aspireEnabled: false }), { method: 'goal_progress', params: {} });
    expect(tree.data.goals.some((g) => 'wish' in g || 'wish_id' in g)).toBe(false);
  });
});
