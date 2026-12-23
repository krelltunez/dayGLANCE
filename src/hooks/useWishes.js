import { useCallback, useMemo, useRef, useState } from 'react';
import { schedulePush as scheduleVaultPush } from '../sync/dirtyTracker.js';
import {
  WISHES_STORAGE_KEY,
  normalizeWishes,
  mergeWishes,
  listWishes,
  addWish as addWishRow,
  editWish as editWishRow,
  removeWish as removeWishRow,
  restoreWish as restoreWishRow,
  moveWish as moveWishRow,
} from '@glance-apps/dayglance-vault';

// Aspire's notebook (#1686): the wishes and mottos a person writes down.
//
// This hook is the ONLY writer of the slice. The notebook, both sync tiers
// and a backup restore all go through it.
//
// SYNCED: the map rides the sync payload as `wishes`, merged per row on the
// file tier (mergeSync.js) and as a vault singleton bundle (adapter.js),
// through the shared primitives in packages/dayglance-vault/src/wishes.js,
// which also hold why a removed row is kept as a tombstone.
//
// THE FLAG GATES THE INTERFACE, NEVER THE DATA: a device with Aspire off
// still loads, stores, pushes, pulls and merges the notebook, so turning the
// switch on never shows less than another device already holds.
//
// `scopeId` is the member's sync id under multi-user, null otherwise: a
// member's wishes are their own.

const readStored = () => {
  try {
    return normalizeWishes(JSON.parse(localStorage.getItem(WISHES_STORAGE_KEY) || 'null'));
  } catch {
    return {};
  }
};

const newId = () => `wish-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export default function useWishes({ scopeId = null, onRemovedRef = null } = {}) {
  const [wishMap, setWishMap] = useState(readStored);

  // buildSyncPayload runs from closures that can be a render stale.
  const wishesRef = useRef(wishMap);
  wishesRef.current = wishMap;

  // Persist inside the mutators, not an effect: the tray popup and the
  // headless root run this hook too and must not write on mount.
  const persist = (next) => {
    try { localStorage.setItem(WISHES_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  };

  // One user edit: write, then push-on-write to the vault (debounced; a no-op
  // when it is off). The file tier picks it up through App's change keys.
  const write = useCallback((change) => {
    setWishMap((prev) => {
      const next = change(prev);
      return next === prev ? prev : persist(next);
    });
    scheduleVaultPush();
  }, []);

  /** Add a row at the end of its kind. Blank text adds nothing. */
  const addWish = useCallback((kind, text) => {
    write((prev) => addWishRow(prev, { id: newId(), kind, text, owner: scopeId }));
  }, [write, scopeId]);

  // A removal drops the row's text (the tombstone holds none), so the row as
  // it was is handed to `onRemovedRef` for the undo step (utils/wishUndo.js).
  // `quiet` is the step's own redo, which must not record a second step.
  const removed = useCallback((id, quiet) => {
    const row = wishesRef.current?.[id];
    if (!quiet && row && !row.deleted) onRemovedRef?.current?.(row);
  }, [onRemovedRef]);

  /** Change a row's text. Blank text removes the row. */
  const editWish = useCallback((id, text) => {
    if (!String(text ?? '').trim()) removed(id, false);
    write((prev) => editWishRow(prev, id, text));
  }, [write, removed]);

  const removeWish = useCallback((id, { quiet = false } = {}) => {
    removed(id, quiet);
    write((prev) => removeWishRow(prev, id));
  }, [write, removed]);

  /** Put back a row that was removed, as it was (the undo of a removal). */
  const restoreWish = useCallback((row) => {
    write((prev) => restoreWishRow(prev, row));
  }, [write]);

  /**
   * Move a row to an index among the rows of its kind this user sees: the
   * list the notebook draws. Only the moved row is written.
   */
  const moveWish = useCallback((id, toIndex) => {
    write((prev) => moveWishRow(prev, id, toIndex, { scopeId }));
  }, [write, scopeId]);

  /**
   * Merge a pulled map into local state. Called by the sync apply: not a user
   * edit, so it schedules no push.
   */
  const applyRemoteWishes = useCallback((remoteMap) => {
    setWishMap((prev) => {
      const merged = mergeWishes(prev, remoteMap);
      return merged === prev ? prev : persist(merged);
    });
  }, []);

  const wishes = useMemo(() => listWishes(wishMap, 'wish', scopeId), [wishMap, scopeId]);
  const mottos = useMemo(() => listWishes(wishMap, 'motto', scopeId), [wishMap, scopeId]);

  return {
    wishMap,
    wishesRef,
    wishes,
    mottos,
    addWish,
    editWish,
    removeWish,
    restoreWish,
    moveWish,
    applyRemoteWishes,
  };
}
