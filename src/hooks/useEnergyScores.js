import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ENERGY_SCORES_KIND, ENERGY_SCORES_STORAGE_KEY,
  normalizeEnergyScores, mergeEnergyScores, energyScoresEqual, energyScoreFor, setEnergyScore, claimEnergyScores,
} from '@glance-apps/dayglance-vault';
import { schedulePush as scheduleVaultPush } from '../sync/dirtyTracker.js';
import { requestVaultRepull } from '../sync/dbEngine.js';
import { ENERGY_CLAIMED_KEY, readEnergySync, writeEnergySync } from '../utils/energyPrefs.js';

// The daily Energy score: how much effortful work a member has in them today,
// 0 to 100. This hook is the ONLY writer of the slice. The day header, the MCP
// write, both sync tiers and a backup restore go through it (a restore through
// utils/energyPrefs.js, before the page reloads).
//
// WHOSE: a row belongs to one member (`owner`, their sync id), and a reader
// asks for one member's. Unlike a wish or a habit, a row with no owner is not
// everyone's: on a device that knows who its user is it is nobody's, and that
// device takes the ones it held over for them once (claimEnergyScores).
//
// SYNC IS A CHOICE, OFF UNTIL MADE, and the one switch in the app that gates
// data rather than the interface. Off, this device sends no Energy key and
// drops a pulled one; what it had already sent stays where it is. Turned on,
// the vault is read again for the rows that went by meanwhile.

const readStored = () => {
  try {
    return normalizeEnergyScores(JSON.parse(localStorage.getItem(ENERGY_SCORES_STORAGE_KEY) || 'null'));
  } catch {
    return [];
  }
};

/**
 * @param {object} [p]
 * @param {string|null} [p.owner]  who this device's user is; null when it has not been told
 * @param {boolean} [p.tidy]       this instance may write on its own (not the tray popup, not the headless root)
 */
export default function useEnergyScores({ owner = null, tidy = false } = {}) {
  const [energyScores, setEnergyScores] = useState(readStored);
  const [energySyncEnabled, setSyncEnabled] = useState(readEnergySync);

  // The sync closures can be a render stale. The refs move with the write, not
  // with the render after it: a cycle can start in between.
  const rowsRef = useRef(energyScores);
  const syncRef = useRef(energySyncEnabled);

  const commit = useCallback((next) => {
    if (next === rowsRef.current) return false;
    rowsRef.current = next;
    try { localStorage.setItem(ENERGY_SCORES_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    setEnergyScores(next);
    return true;
  }, []);

  /** Set this user's value for a day; null clears it. */
  const setEnergy = useCallback((date, value, source = 'manual') => {
    if (commit(setEnergyScore(rowsRef.current, { date, owner, value, source }))) scheduleVaultPush();
  }, [commit, owner]);

  const setEnergySync = useCallback((on) => {
    writeEnergySync(on);
    syncRef.current = on;
    setSyncEnabled(on);
    if (!on) return;
    requestVaultRepull(ENERGY_SCORES_KIND);
    scheduleVaultPush();
  }, []);

  /** The rows for the sync payload, or undefined when this device does not sync them. */
  const energyForSync = useCallback(() => (syncRef.current ? rowsRef.current : undefined), []);

  /** Merge pulled rows. Not a user edit, so no push. */
  const applyRemoteEnergy = useCallback((remote) => {
    if (!syncRef.current) return;
    const { merged } = mergeEnergyScores(rowsRef.current, remote);
    if (!energyScoresEqual(merged, rowsRef.current)) commit(merged);
  }, [commit]);

  // Once per device: later, an unowned row can only be another device's that
  // has not been told who its user is, and so not surely this user's.
  useEffect(() => {
    if (!tidy || !owner) return;
    try {
      if (localStorage.getItem(ENERGY_CLAIMED_KEY)) return;
      localStorage.setItem(ENERGY_CLAIMED_KEY, 'true');
    } catch { return; }
    if (commit(claimEnergyScores(rowsRef.current, owner))) scheduleVaultPush();
  }, [tidy, owner, commit]);

  const energyFor = useCallback((date) => energyScoreFor(energyScores, date, owner), [energyScores, owner]);

  return useMemo(() => ({
    energyScores, energyFor, setEnergy, energySyncEnabled, setEnergySync, energyForSync, applyRemoteEnergy,
  }), [energyScores, energyFor, setEnergy, energySyncEnabled, setEnergySync, energyForSync, applyRemoteEnergy]);
}
