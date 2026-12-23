// Aspire's notebook on the MCP read surface (#1686): the wishes and mottos a
// person wrote down, the "why" above their goals, and the wish a goal names.
//
// Read only. A wish is the user's own words: nothing here creates, edits or
// removes one.
//
// Stored (packages/dayglance-vault/src/wishes.js, the slice's one definition):
//   { [id]: { id, kind: 'wish' | 'motto', text, order, owner?, deleted? } }
// and a goal names its wish with `goal.wishId`.
//
// What a reader sees is what the notebook draws: the rows this user holds
// (their own, and those written before the household had members), in
// notebook order, removed rows left out. That list is `listWishes`, the same
// function the notebook draws from.
//
// THE SWITCH GATES THE SURFACE. Aspire is behind a switch in dayGLANCE's
// Settings. With it off (or not said, as from a host that has no such
// setting and has not been told to show the notebook) the answer is
// `aspire_enabled: false` and no text at all, and no goal carries a wish.

import { listWishes } from '@glance-apps/dayglance-vault/src/wishes.js';

/** Whose rows this surface reads: the member's under multi-user, else everyone's. */
const scopeOf = (state) => (state.multiUserEnabled ? state.userSyncId ?? null : null);

/** The wishes this user holds, in notebook order; none while Aspire is off. */
export function wishesOf(state) {
  return state?.aspireEnabled ? listWishes(state.wishes, 'wish', scopeOf(state)) : [];
}

/**
 * The wish a goal names, as `{ wish_id, wish }`, or null: Aspire is off, the
 * goal names none, or it names one this user does not hold (another
 * member's, a removed one, one not yet pulled). An unresolved link says
 * nothing, as the goal card shows no why for it.
 */
export function wishOfGoal(goal, state, wishes = wishesOf(state)) {
  const id = goal?.wishId;
  if (!id) return null;
  const row = wishes.find((w) => w.id === id);
  return row ? { wish_id: row.id, wish: row.text } : null;
}

/**
 * dayglance_list_wishes: the notebook's two pages. Each wish lists the goals
 * that answer it (the ones this user sees, archived ones left out), so a
 * wish with `goal_ids: []` is one nothing is being done about yet.
 */
export function buildWishes(state) {
  const enabled = !!state?.aspireEnabled;
  if (!enabled) return { aspire_enabled: false, wishes: [], mottos: [] };
  const visible = typeof state.isVisibleForUser === 'function' ? state.isVisibleForUser : () => true;
  const goals = (state.goals ?? []).filter((g) => g && g.status !== 'archived' && visible(g));
  return {
    aspire_enabled: true,
    wishes: wishesOf(state).map((w) => ({
      id: w.id,
      text: w.text,
      goal_ids: goals.filter((g) => g.wishId === w.id).map((g) => g.id),
    })),
    mottos: listWishes(state.wishes, 'motto', scopeOf(state)).map((m) => ({ id: m.id, text: m.text })),
  };
}
