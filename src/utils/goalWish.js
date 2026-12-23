// A goal's wish (#1686): the one line from Aspire's notebook that says why
// the goal is wanted. The link is `goal.wishId`, on the goal row, which both
// sync tiers carry whole on the goal's `updatedAt`; the wish itself gains
// nothing. A wish can stand with no goal, and a goal with no wish.
//
// A LINK THAT RESOLVES TO NOTHING IS NOT AN ERROR. The wish may have been
// removed, may be another member's, or may not have reached this device yet.
// The goal then simply shows no why, and its `wishId` is left alone: only the
// user choosing another wish, or none, changes it.

/**
 * The wish a goal is linked to, from the rows this user sees (useWishes'
 * `wishes`: live, their own), or null.
 */
export function wishForGoal(goal, wishes) {
  const id = goal?.wishId;
  if (!id || !Array.isArray(wishes)) return null;
  return wishes.find((w) => w && w.id === id) ?? null;
}

/**
 * How many goals each wish has, as { [wishId]: count }. An archived goal is
 * not counted: it is out of the workspace until it is restored.
 */
export function goalCountsByWish(goals) {
  const counts = {};
  for (const goal of goals || []) {
    if (!goal?.wishId || goal.status === 'archived') continue;
    counts[goal.wishId] = (counts[goal.wishId] || 0) + 1;
  }
  return counts;
}

/**
 * What a goal form's wish choice saves. `touched` is whether the user changed
 * the choice: an untouched form says nothing about the link, so a link this
 * user cannot see (another member's wish) is not cleared by an unrelated edit.
 */
export function wishFieldForSave({ touched, wishId, isNew }) {
  if (isNew) return wishId ? { wishId } : {};
  if (!touched) return {};
  return { wishId: wishId || undefined };
}
