// What a device keeps about the daily Energy score besides the rows
// (hooks/useEnergyScores.js): whether it syncs them, and whether it has given
// the ones from before the household had members to its user. And what a backup
// does with the rows.

import { ENERGY_SCORES_STORAGE_KEY, normalizeEnergyScores } from '@glance-apps/dayglance-vault';

// Both are kept out of a backup's device settings (utils/deviceSettings.js):
// the first is a consent, which only the person at this device gives.
export const ENERGY_SYNC_KEY = 'day-planner-energy-sync';
export const ENERGY_CLAIMED_KEY = 'day-planner-energy-claimed';

/** On only when it was turned on here. */
export function readEnergySync() {
  try { return localStorage.getItem(ENERGY_SYNC_KEY) === 'true'; } catch { return false; }
}

export function writeEnergySync(on) {
  try {
    if (on) localStorage.setItem(ENERGY_SYNC_KEY, 'true');
    else localStorage.removeItem(ENERGY_SYNC_KEY);
  } catch { /* ignore */ }
}

/**
 * The backup field, to spread into a payload. A backup on this device (a file,
 * a folder, the local history) always holds the rows. One uploaded to a server
 * holds them only where the user agreed to their leaving the device.
 */
export function energyBackupField({ remote = false } = {}) {
  if (remote && !readEnergySync()) return {};
  try {
    return { energyScores: normalizeEnergyScores(JSON.parse(localStorage.getItem(ENERGY_SCORES_STORAGE_KEY) || '[]')) };
  } catch {
    return {};
  }
}

/**
 * Put a backup's rows back, before the reload. A backup without the field (an
 * older one, or a server's) leaves the rows here as they are. The rows may be
 * from before this device's user was named, so they are looked at again.
 */
export function restoreEnergyScores(data) {
  if (!Array.isArray(data?.energyScores)) return;
  try {
    localStorage.setItem(ENERGY_SCORES_STORAGE_KEY, JSON.stringify(normalizeEnergyScores(data.energyScores)));
    localStorage.removeItem(ENERGY_CLAIMED_KEY);
  } catch { /* ignore */ }
}
