// Argument rules for dayglance_set_energy, pure in the mcpHabitArgs.ts style:
// the handler in mcpWriteTools.ts is wiring only. The number arrives already on
// the app's scale: nothing here knows a wearable's.

import { ENERGY_MAX, ENERGY_MIN, isEnergyValue } from '@glance-apps/dayglance-mcp';
import { isValidLocalDate } from '@glance-apps/mcp-host';

export interface SetEnergyPlan {
  date: string;
  /** null clears the day. */
  value: number | null;
}

export type SetEnergyPlanResult =
  | { ok: true; plan: SetEnergyPlan }
  | { ok: false; code: 'validation'; message: string };

const reject = (message: string): SetEnergyPlanResult => ({ ok: false, code: 'validation', message });

/** `todayStr` is today in the user's zone: the default day, and the last one that can be set. */
export function planSetEnergy(args: { value?: unknown; date?: unknown }, todayStr: string): SetEnergyPlanResult {
  const { value, date } = args;
  if (value !== null && !isEnergyValue(value)) {
    return reject(
      `value must be a whole number from ${ENERGY_MIN} to ${ENERGY_MAX}, higher meaning more capacity, or null to ` +
      `clear the day, got ${JSON.stringify(value)}. Convert a reading on another scale to 0-100 before writing it.`,
    );
  }
  let day = todayStr;
  if (date !== undefined) {
    if (typeof date !== 'string' || !isValidLocalDate(date)) {
      return reject(`date must be a real local calendar date in strict YYYY-MM-DD form, got ${JSON.stringify(date)}`);
    }
    if (date > todayStr) return reject(`date ${date} is after today (${todayStr}). Energy is set for today or a past day.`);
    day = date;
  }
  return { ok: true, plan: { date: day, value } };
}
