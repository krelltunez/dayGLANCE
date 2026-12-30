// The daily Energy score on the wire: how much effortful work the user has in
// them that day, 0 to 100, typed in the app or written over MCP. Unrelated to a
// block's `energy` ('effort' or 'restore'), which is what a block takes.
//
// Rows: packages/dayglance-vault/src/energyScores.js, the slice's one
// definition. Each has one owner, and energyScoreFor answers for one member
// alone, so another member's number is never on this surface.

import { ENERGY_MAX, ENERGY_MIN, energyScoreFor, isEnergyValue } from '@glance-apps/dayglance-vault/src/energyScores.js';
import { wireStamp } from './wireStamp.js';

export { ENERGY_MAX, ENERGY_MIN, isEnergyValue };

/**
 * `{ value, source, set_at }` for this user's day, or null when none is set,
 * which is the usual case and never a zero.
 */
export function energyScoreOn(state, date) {
  const row = energyScoreFor(state?.energyScores, date, state?.userSyncId ?? null);
  return row ? { value: row.value, source: row.source, set_at: wireStamp(row.setAt, state.timeZone) } : null;
}
