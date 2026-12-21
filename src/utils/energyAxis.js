// Re-export shim: the energy rule (deriveBlockEnergy, blockEnergySource and
// the keyword lists) lives in @glance-apps/agenda-core
// (packages/agenda-core/src/energy.js), shared with the MCP read surface
// (#2613). What only the app's UI writes stays here.
import { deriveBlockEnergy, ENERGY_EFFORT, ENERGY_RESTORE } from '@glance-apps/agenda-core';

export { ENERGY_EFFORT, ENERGY_RESTORE, RESTORE_KEYWORDS, RESTORE_PHRASES, deriveBlockEnergy, blockEnergySource } from '@glance-apps/agenda-core';

const isOverride = (energy) => energy === ENERGY_RESTORE || energy === ENERGY_EFFORT;

/**
 * The override a click on the card's marker writes: the other value, or null
 * (back to auto) when the derivation already gives the other value. So an
 * override is only ever stored where it disagrees with the derivation, and a
 * second click undoes the first. The context menu's cycle, which can also
 * return to auto, stays as it is.
 *
 * @returns 'effort' | 'restore' | null
 */
export function flipEnergyOverride(task) {
  const target = deriveBlockEnergy(task) === ENERGY_RESTORE ? ENERGY_EFFORT : ENERGY_RESTORE;
  const derived = deriveBlockEnergy({ ...task, energy: undefined });
  return derived === target ? null : target;
}

/**
 * The override, carried onto a task built from another (a series turned into
 * a one-off and back, an occurrence moved to another date or postponed):
 * every such path writes the new row field by field, and one that forgot
 * `energy` dropped the user's word (#2331). Spread it beside carryCreatedAt.
 */
export const carryEnergy = (source) => (isOverride(source?.energy) ? { energy: source.energy } : {});
