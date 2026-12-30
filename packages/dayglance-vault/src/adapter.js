// dayGLANCE → GLANCEvault entity-to-row adapter.
//
// Moved verbatim from the app's src/sync/dbAdapter.js (#2280) so that every
// GLANCEvault client of dayGLANCE's data (the app, and a host the user runs)
// shreds rows and applies pulled ones with this one copy. "App-side" below
// means dayGLANCE's side of the engine, as opposed to @glance-apps/sync.
//
// Stage 1 (representability): pure shred/reassemble — proven lossless on one
// device. Stage 2 (merge correctness): per-row APPLY logic that merges one
// pulled row into a device's live state without losing concurrent edits made on
// another device. App-side only; @glance-apps/sync is never modified.
//
// The GLANCEvault DB engine (createDbSyncEngine, dbEngine.js) is data-shape
// agnostic. It calls these app-side callbacks:
//   getLocalEntity(entityId)        -> wrapped entity | null   (shred one)
//   applyRemoteEntity(entityId, e)  -> merge one pulled row
//   applyRemoteDelete(entityId)     -> remove one row
//   isInsertOnly(entity)            -> always-apply (merge) vs LWW
//   getEntityLastModified(entity)   -> entity-grain LWW tiebreaker
// On pull the engine applies a row only when the local copy is absent, the kind
// is insert-only, or the remote's lastModified wins (dbEngine.js:262-280).
//
// DISCRIMINATION: explicit in-envelope `_kind`, not structural sniffing —
// dayGLANCE's five task-shaped collections (tasks / unscheduledTasks /
// recurringTasks / recycleBin / todayRoutines) are field-for-field identical and
// cannot be told apart structurally. encryptEntity JSON-stringifies the whole
// entity before AES-GCM (dbCrypto.js:274), so `_kind` rides inside the per-entity
// ciphertext and the server still sees only opaque bytes (zero-knowledge).
//
// SCOPING (rule 4): bundles keep their current shape — completedDates stays an
// array inside its row, habitLogs stays a keyed map carried whole. No finer
// per-completion remodeling.

import { mergeHabitLogs, mergeRoutineCompletions, mergeCompletedDates } from './merges.js';
import { mergeRoutineDefinitions } from '@glance-apps/sync';
import { mergeDeferrals } from './deferrals.js';
import { withMergedExceptions, withMergedSubtaskCompletions } from './recurringExceptions.js';
import { mergePlanTrail, sameTrail } from './planTrail.js';
import { earlierCreatedAt } from './createdAt.js';
import { carriedCompletedAt } from './completedAt.js';
import { carriedObsidianTitle } from './obsidianTitle.js';
import { TOMBSTONE_BUNDLE_KEYS, tombstoneCutoff, pruneCompletedTaskUids } from './tombstoneRetention.js';
import { mergeSkippedEvents } from './skippedEvents.js';
import { mergeWishes } from './wishes.js';
import { mergeMissedTasks } from './missedTasks.js';
import { mergeRetiredTaskIds } from './retiredTaskIds.js';
import { mergeDayWindowMaps } from './dayWindowSync.js';
import { pickJoboRecord } from './jobo.js';
import { pickEnergyScore } from './energyScores.js';

// ── Collection kinds: each array element is one row, keyed by a stable id, with
// entity-grain last-writer-wins on tsField (the same grain the file-tier merge
// in @glance-apps/sync merge.js resolves). Evidence: docs/glancevault-stage1.md.
export const COLLECTION_KINDS = {
  tasks:            { idField: 'id',     tsField: 'lastModified' },
  unscheduledTasks: { idField: 'id',     tsField: 'lastModified' },
  recurringTasks:   { idField: 'id',     tsField: 'lastModified' }, // completedDates[] stays inside
  recycleBin:       { idField: 'id',     tsField: 'lastModified' },
  todayRoutines:    { idField: 'id',     tsField: 'lastModified' },
  habits:           { idField: 'id',     tsField: 'lastModified' }, // falls back to createdAt
  goals:            { idField: 'id',     tsField: 'updatedAt'    },
  projects:         { idField: 'id',     tsField: 'updatedAt'    },
  areas:            { idField: 'id',     tsField: 'updatedAt'    },
  gtdFrames:        { idField: 'id',     tsField: 'lastModified' },
  // Frame sets (#2305, agenda-core frameSets.js): one row per set, LWW on
  // lastModified like the frames they group, deleted with deletedFrameSetIds.
  // Omitted from the payload until read (not loaded is not empty, below).
  frameSets:        { idField: 'id',     tsField: 'lastModified' },
  users:            { idField: 'syncId', tsField: 'updatedAt'    }, // falls back to id
  // The JOBO ledger (docs/jobo-ledger-persistence.md): one row per Do
  // attempt, tombstones as rows that are never pruned, insert-only so every
  // pulled copy runs through core's pickJoboRecord (applyRemoteJobo) rather
  // than the engine's remote-wins tie, which two devices would never agree on.
  joboRecords:      { idField: 'id',     tsField: 'updatedAt'    },
  // The daily Energy score (./energyScores.js): one row per member per day,
  // insert-only for the same reason as the ledger, a cleared day being a row
  // too. Omitted from the payload of a device that does not sync it, so its
  // rows in the vault are left as they are.
  energyScores:     { idField: 'id',     tsField: 'setAt'        },
};

// The five task-shaped kinds. A task keeps its `id` while moving between these
// lists, so cross-list reconciliation operates over exactly this set.
export const TASK_KINDS = ['tasks', 'unscheduledTasks', 'recurringTasks', 'recycleBin', 'todayRoutines'];

// Deterministic tie-break order when the same id is live under multiple kinds
// with equal lastModified: earlier in the list wins. recycleBin first so an
// explicit delete beats a same-instant live edit (mirrors merge.js:540-543,
// where a recycle entry wins on a non-older timestamp).
export const CROSS_LIST_PRIORITY = ['recycleBin', 'recurringTasks', 'tasks', 'unscheduledTasks', 'todayRoutines'];

// dailyNotes is a MAP keyed by 'YYYY-MM-DD' → { text, lastModified, deleted? }.
// Each date is its own LWW row (merge.js:217). NOT insert-only: concurrent edits
// to different dates are different entityIds, so neither is lost; same-date edits
// resolve by lastModified, exactly as today.
export const DATE_MAP_KIND = 'dailyNotes';

// Every other top-level payload key → one singleton row carrying the whole
// structure in its current shape. Singletons are INSERT-ONLY (always applied) so
// the per-bundle merge below runs on every pull — a plain LWW upsert of a whole
// bundle row would silently drop the other device's concurrent edit to a
// different entry (the spec-5.3 risk Part A exists to close).
export const SINGLETON_KIND = 'singleton';

// Bundle pairings. A few bundles only merge correctly together: habitLogs needs
// its per-(date,habitId) timestamps, and each *Enabled / config flag needs its
// *UpdatedAt sibling for last-writer-wins. The owner row carries the siblings in
// `_extra`, so a single insert-only apply has everything it needs and stays
// order-independent. This is COARSER grouping, not finer remodeling (rule 4).
export const BUNDLE_OWNS = {
  habitLogs:            ['habitLogTimestamps'],
  routineCompletions:   ['routineCompletionTimestamps'],
  habitsEnabled:        ['habitsEnabledUpdatedAt'],
  routinesEnabled:      ['routinesEnabledUpdatedAt'],
  goalsProjectsEnabled: ['goalsProjectsEnabledUpdatedAt'],
  obsidianConfig:       ['obsidianConfigUpdatedAt'],
  obsidianCompletionDates: ['obsidianCompletionDatesUpdatedAt'],
  multiUserEnabled:     ['multiUserEnabledUpdatedAt'],
  icsCalendars:         ['icsCalendarsUpdatedAt'],
};
const OWNED_KEYS = new Set(Object.values(BUNDLE_OWNS).flat());

// ── small helpers ────────────────────────────────────────────────────────────
const ts = (v) => {
  if (v == null) return 0;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};
const newerIso = (a, b) => (ts(a) >= ts(b) ? a : b);
// Key-order-independent deep equality, used to detect when a bundle merge left
// our local copy richer than the row we just pulled (→ re-push the superset).
const deepEqual = (a, b) => {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== typeof b) return a === b;
  if (typeof a !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
};
// Last-writer-wins for a single config value via paired updatedAt timestamps;
// remote wins ties (mirrors merge.js pickConfigByTs:12-17).
const pickByTs = (localVal, localTs, remoteVal, remoteTs) =>
  (ts(remoteTs) >= ts(localTs) ? remoteVal : localVal);

// ── kind / mutability / tiebreaker (engine callbacks) ──────────────────────────
export function entityKind(entity) {
  if (!entity || typeof entity !== 'object') return null;
  return typeof entity._kind === 'string' ? entity._kind : null;
}

// Singletons (bundles) are insert-only: always applied so their merge runs.
// recurringTasks are too: their completedDates must UNION across devices (the
// row is shared by every occurrence), so the row has to be merged on every pull
// rather than LWW-skipped — otherwise a completion is lost whenever the series is
// edited concurrently. See applyRemoteRecurring (scalar fields still resolve LWW).
// Other collections and per-date dailyNotes use normal entity-grain LWW.
export function isInsertOnly(entity) {
  const k = entityKind(entity);
  return k === SINGLETON_KIND || k === 'recurringTasks' || k === 'joboRecords' || k === 'energyScores';
}

export function getEntityLastModified(entity) {
  const kind = entityKind(entity);
  if (!kind) return undefined;
  const value = entity.value;
  if (kind === DATE_MAP_KIND) {
    return value && typeof value === 'object' ? value.lastModified : undefined;
  }
  if (kind === SINGLETON_KIND) {
    // Insert-only, so the engine ignores this; surface an ISO bundle value
    // (e.g. tombstonePrunedBefore) for completeness, else undefined.
    return typeof value === 'string' ? value : undefined;
  }
  const cfg = COLLECTION_KINDS[kind];
  if (!cfg || !value || typeof value !== 'object') return undefined;
  return value[cfg.tsField] ?? value.lastModified ?? value.updatedAt ?? value.createdAt;
}

// ── entityId scheme: kind is always part of the id so two kinds that share a
// numeric id never collide on one vault row (a cross-list-moving task is the
// case that matters — see TASK_KINDS / reconcileCrossList).
export function makeEntityId(kind, id) {
  return `${kind}:${id}`;
}
function splitEntityId(entityId) {
  const s = String(entityId);
  const i = s.indexOf(':');
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
}

function makeRow(kind, entityId, value, extra = {}) {
  return { entityId, kind, entity: { _kind: kind, ...extra, value } };
}

// Build the wrapped entity for one singleton, pulling its owned siblings into
// `_extra`. Returns null when the bundle is genuinely absent.
function makeSingletonEntity(data, key) {
  if (!(key in data) && !BUNDLE_OWNS[key]) return null;
  const entity = { _kind: SINGLETON_KIND, _key: key, value: data[key] };
  const owned = BUNDLE_OWNS[key];
  if (owned) {
    const extra = {};
    for (const k of owned) extra[k] = data[k];
    entity._extra = extra;
  }
  return entity;
}

// ─────────────────────────────────────────────────────────────────────────────
// ABSENT COLLECTIONS: a kind the payload omits is unknown, not empty
// ─────────────────────────────────────────────────────────────────────────────
// A collection KEY that is missing from the payload means "this device has
// nothing to say about that kind" (the JOBO ledger omits `joboRecords` until
// its strict IndexedDB read completes; an older build never had the key). An
// EMPTY array means "this device's copy is empty". shredState cannot tell the
// two apart: it reads both as no rows. On the apply side that is harmless
// (absent carries nothing), but at the push diff it read as every previous
// row of that kind vanishing at once: 23 `joboRecords:do:…` vanish-deletes on
// each launch, all skipped by the snapshot-delete guard as glitches and each
// re-fetched by id from the vault (23 row-gets per launch against the rate
// budget, and a wall of GUARD warnings). This is the missing half of "not
// loaded is not empty" (docs/jobo-ledger-persistence.md).
//
// The rule: for a collection kind whose key is absent from the payload, the
// diff carries the previous snapshot's entries of that kind forward, so the
// cycle proposes neither upserts nor deletes for it, and the saved snapshot
// keeps them, so the cycle after the ledger loads diffs clean too. `[]` still
// means empty and still diffs as such.

// The daily-notes date map follows the same rule: it is omitted until it has
// loaded from IndexedDB (utils/dailyNotesStore.js, #2141), and an omitted map
// must not read as every note deleted.
const ABSENT_CAPABLE_KINDS = [...Object.keys(COLLECTION_KINDS), DATE_MAP_KIND];

/** The collection kinds whose key is missing from the payload (`undefined`). */
export function absentCollectionKinds(data) {
  if (!data || typeof data !== 'object') return [...ABSENT_CAPABLE_KINDS];
  return ABSENT_CAPABLE_KINDS.filter((kind) => data[kind] === undefined);
}

/**
 * The entries of a previous snapshot (entityId → hash) whose kind the payload
 * omits, to be carried forward untouched by the diff and the saved snapshot.
 */
export function carryAbsentCollections(prevHashes, data) {
  const carried = {};
  const absent = new Set(absentCollectionKinds(data));
  if (absent.size === 0 || !prevHashes) return carried;
  for (const entityId of Object.keys(prevHashes)) {
    if (absent.has(splitEntityId(entityId)[0])) carried[entityId] = prevHashes[entityId];
  }
  return carried;
}

// ─────────────────────────────────────────────────────────────────────────────
// SHRED: full payload `.data` → rows
// ─────────────────────────────────────────────────────────────────────────────
export function shredState(data) {
  if (!data || typeof data !== 'object') return [];
  const rows = [];
  const handled = new Set([DATE_MAP_KIND]);

  for (const [kind, cfg] of Object.entries(COLLECTION_KINDS)) {
    handled.add(kind);
    for (const item of (Array.isArray(data[kind]) ? data[kind] : [])) {
      const id = item == null ? undefined : (item[cfg.idField] ?? item.id);
      rows.push(makeRow(kind, makeEntityId(kind, id), item));
    }
  }

  const notes = data[DATE_MAP_KIND];
  if (notes && typeof notes === 'object') {
    for (const dateKey of Object.keys(notes)) {
      rows.push(makeRow(DATE_MAP_KIND, makeEntityId(DATE_MAP_KIND, dateKey), notes[dateKey], { _key: dateKey }));
    }
  }

  // Remaining keys → one singleton row each. Owned siblings ride inside their
  // owner's `_extra`, so skip emitting them standalone.
  for (const key of Object.keys(data)) {
    if (handled.has(key) || OWNED_KEYS.has(key)) continue;
    rows.push({ entityId: makeEntityId(SINGLETON_KIND, key), kind: SINGLETON_KIND, entity: makeSingletonEntity(data, key) });
  }

  return rows;
}

// ─────────────────────────────────────────────────────────────────────────────
// REASSEMBLE: rows → full payload `.data` (single-device, lossless)
// ─────────────────────────────────────────────────────────────────────────────
export function reassembleState(rows) {
  const data = {};
  for (const kind of Object.keys(COLLECTION_KINDS)) data[kind] = [];
  data[DATE_MAP_KIND] = {};

  for (const row of rows || []) {
    const entity = row && row.entity;
    const kind = entityKind(entity);
    if (kind === SINGLETON_KIND) {
      data[entity._key] = entity.value;
      if (entity._extra) Object.assign(data, entity._extra);
    } else if (kind === DATE_MAP_KIND) {
      data[DATE_MAP_KIND][entity._key] = entity.value;
    } else if (COLLECTION_KINDS[kind]) {
      data[kind].push(entity.value);
    } else {
      throw new Error(`reassembleState: unroutable row _kind=${JSON.stringify(kind)}`);
    }
  }
  return data;
}

// ─────────────────────────────────────────────────────────────────────────────
// PER-ROW APPLY / MERGE (stage 2)
//
// These mutate `data` in place — the same contract as the reference's Dexie
// appliers (write directly, never through the dirty-tracked path, so a pulled
// row never bounces back as a push).
// ─────────────────────────────────────────────────────────────────────────────

// Shred one entity by id (engine getLocalEntity). Returns null on absence, which
// the engine treats as a soft-delete on push.
export function getLocalEntity(data, entityId) {
  const [kind, id] = splitEntityId(entityId);
  if (COLLECTION_KINDS[kind]) {
    const cfg = COLLECTION_KINDS[kind];
    const item = (data[kind] || []).find((x) => x != null && String(x[cfg.idField] ?? x.id) === id);
    return item ? { _kind: kind, value: item } : null;
  }
  if (kind === DATE_MAP_KIND) {
    const v = (data[DATE_MAP_KIND] || {})[id];
    return v ? { _kind: DATE_MAP_KIND, _key: id, value: v } : null;
  }
  if (kind === SINGLETON_KIND) {
    if (OWNED_KEYS.has(id)) return null;
    return makeSingletonEntity(data, id);
  }
  return null;
}

// Insert-only merge for one recurring template (always runs on pull). Scalar
// fields (title, time, assignment, recurrence…) resolve by whole-row LWW exactly
// as before — the winner is the newer lastModified — but completedDates UNION
// across both copies (per-date LWW via completedDatesTimestamps) so a completion
// made on one device is never dropped by a concurrent series edit on another,
// and occurrence edits (exceptions) merge per date the same way
// (./recurringExceptions.js, docs/recurring-exceptions-merge.md). Returns the row's entityId to re-push when our merged superset differs
// from the pulled row, so the vault converges (mirrors the bundle superset re-push).
function applyRemoteRecurring(data, remote) {
  if (!Array.isArray(data.recurringTasks)) data.recurringTasks = [];
  const id = String(remote.id);
  const idx = data.recurringTasks.findIndex((x) => x != null && String(x.id) === id);
  if (idx < 0) {
    data.recurringTasks.push(remote);
    return [];
  }
  const local = data.recurringTasks[idx];
  const winner = ts(remote.lastModified) >= ts(local.lastModified) ? remote : local;
  const { completedDates, completedDatesTimestamps } = mergeCompletedDates(
    local.completedDates || [], remote.completedDates || [],
    local.completedDatesTimestamps || {}, remote.completedDatesTimestamps || {},
  );
  // Occurrence edits and the subtasks ticked per occurrence each merge per
  // date by their own stamps (recurringExceptions.js).
  const merged = withMergedSubtaskCompletions(
    withMergedExceptions({ ...winner, completedDates }, local, remote), local, remote,
  );
  if (Object.keys(completedDatesTimestamps).length) merged.completedDatesTimestamps = completedDatesTimestamps;
  else delete merged.completedDatesTimestamps;
  // `createdAt` (utils/createdAt.js): a series is created once; keep the
  // earlier stamp whichever copy won, as for the task lists in upsertCollection.
  const created = earlierCreatedAt(local.createdAt, remote.createdAt);
  if (created !== undefined) merged.createdAt = created;
  data.recurringTasks[idx] = merged;
  return deepEqual(merged, remote) ? [] : [makeEntityId('recurringTasks', id)];
}

// Insert-only merge for one JOBO ledger row. Two copies of one record are
// resolved by core's pickJoboRecord, the ONE rule the file tier and the hook
// use too: newer updatedAt, then lower observedAt, then canonical JSON. That
// last step is what the engine's own tie rule lacks: "remote wins" depends on
// which side is remote, so two devices holding pristine copies of the same
// record (same id, same source-anchored updatedAt, different snapshot) would
// each keep the other's and never converge. Returns the row's entityId to
// re-push when the local copy won, so the vault converges to it (the same
// superset re-push the bundles use). A pulled copy identical to ours is a
// no-op, never a re-push.
function applyRemoteJobo(data, remote) {
  if (!Array.isArray(data.joboRecords)) data.joboRecords = [];
  if (!remote || remote.id == null) return [];
  const id = String(remote.id);
  const idx = data.joboRecords.findIndex((x) => x != null && String(x.id) === id);
  if (idx < 0) {
    data.joboRecords.push(remote);
    return [];
  }
  const local = data.joboRecords[idx];
  let winner;
  try {
    winner = pickJoboRecord(local, remote);
  } catch {
    // A row core will not judge (not plain JSON): fall back to the timestamp,
    // remote winning ties, rather than fail the whole cycle over one row.
    winner = ts(remote.updatedAt) >= ts(local.updatedAt) ? remote : local;
  }
  data.joboRecords[idx] = winner;
  return deepEqual(winner, remote) ? [] : [makeEntityId('joboRecords', id)];
}

// Insert-only merge for one Energy row: the shared pick (./energyScores.js),
// re-pushed when the local copy won, as for the ledger above.
function applyRemoteEnergy(data, remote) {
  if (!Array.isArray(data.energyScores)) data.energyScores = [];
  if (!remote || remote.id == null) return [];
  const id = String(remote.id);
  const idx = data.energyScores.findIndex((x) => x != null && String(x.id) === id);
  if (idx < 0) {
    data.energyScores.push(remote);
    return [];
  }
  const winner = pickEnergyScore(data.energyScores[idx], remote);
  data.energyScores[idx] = winner;
  return deepEqual(winner, remote) ? [] : [makeEntityId('energyScores', id)];
}

function upsertCollection(data, kind, value) {
  const cfg = COLLECTION_KINDS[kind];
  if (!Array.isArray(data[kind])) data[kind] = [];
  const idOf = (x) => String(x[cfg.idField] ?? x.id);
  const id = idOf(value);
  const idx = data[kind].findIndex((x) => x != null && idOf(x) === id);
  if (idx >= 0) {
    // Whole-entity LWW replaces the local row with the pulled winner. But a
    // "sticky" app-only flag the winner never carried — `archived` — would be
    // silently lost: archiving didn't always bump lastModified, so an older
    // archived copy can be beaten by a newer copy from a device that never
    // archived it. Carry archived forward when the winner OMITS it (undefined)
    // but our local copy had archived:true. An explicit archived:false on the
    // winner is a real unarchive and is honored (not undefined → not carried).
    //
    // `originalPlan` (utils/originalPlan.js) is sticky for the same reason and
    // carried unconditionally: it is write-once and nothing can clear it, so an
    // absent value on the winner can only mean that device never had it.
    const local = data[kind][idx];
    let merged = value;
    if (merged && merged.archived === undefined && local && local.archived === true) {
      merged = { ...merged, archived: true };
    }
    if (merged && merged.originalPlan === undefined && local && local.originalPlan !== undefined) {
      merged = { ...merged, originalPlan: local.originalPlan };
    }
    // `createdAt` (utils/createdAt.js) is write-once too, but MERGED rather
    // than carried: keep the earlier stamp, so the result does not depend on
    // which copy won or on the order the two tiers apply it.
    {
      const created = earlierCreatedAt(merged?.createdAt, local?.createdAt);
      if (merged && created !== undefined && created !== merged.createdAt) merged = { ...merged, createdAt: created };
    }
    // `completedAt` (completedAt.js): a done winner without a stamp takes the
    // stamp of a done local copy, so a device that never recorded one cannot
    // erase it.
    {
      const stamp = carriedCompletedAt(merged, local);
      if (merged && stamp !== merged.completedAt) merged = { ...merged, completedAt: stamp };
    }
    // An Obsidian task's title (obsidianTitle.js): a winner holding the text
    // of a damaged vault line keeps the clean text of the local copy, so a
    // device without the damaged-line guard cannot spread it.
    if (merged) {
      const { title, obsidianRawTitle } = carriedObsidianTitle(merged, local);
      if (title !== merged.title) merged = { ...merged, title };
      if (obsidianRawTitle !== merged.obsidianRawTitle) merged = { ...merged, obsidianRawTitle };
    }
    // `clientId` (intents/launcherWrites.js) likewise: write-once at creation,
    // never cleared, so absent on the winner means that device never had it.
    if (merged && merged.clientId === undefined && local && local.clientId !== undefined) {
      merged = { ...merged, clientId: local.clientId };
    }
    // `starredDate` (utils/starredTasks.js) the same way. An unstar writes an
    // explicit null, so only an ABSENT value means the winner predates the field.
    if (merged && merged.starredDate === undefined && local && local.starredDate !== undefined) {
      merged = { ...merged, starredDate: local.starredDate };
    }
    // `deferrals` (utils/deferrals.js) merges by MAX rather than carrying: both
    // devices may have watched the same slip, so summing double-counts, and a
    // winner that never carried the field would otherwise erase a real count.
    {
      const count = mergeDeferrals(merged?.deferrals, local?.deferrals);
      if (merged && count !== merged.deferrals) merged = { ...merged, deferrals: count };
    }
    // `planTrail` (utils/planTrail.js) is the count's detail and merges by
    // UNION for the same reason the count takes the max: each device may have
    // watched different slips, and whichever copy wins would otherwise drop the
    // other's history, which nothing can reconstruct.
    {
      const trail = mergePlanTrail(merged?.planTrail, local?.planTrail);
      if (merged && !sameTrail(trail, merged.planTrail)) merged = { ...merged, planTrail: trail };
    }
    data[kind][idx] = merged;
    // Re-push when we enriched the pulled row so the vault converges to the
    // superset (mirrors the bundle-superset re-push).
    return merged !== value ? [makeEntityId(kind, id)] : [];
  }
  data[kind].push(value);
  return [];
}

// Apply one pulled row, merging it into `data`. Returns an array of entityIds
// the device should re-mark dirty (re-push). This is non-empty only for a bundle
// whose per-key/union merge left our local copy richer than the row we pulled:
// because the vault stores ONE row per entityId (upsert, last-write-wins), a
// device that pushes before pulling clobbers the other device's concurrent
// bundle edit at the vault. Re-pushing the merged superset is what lets union /
// key-recency bundles still converge at the vault (mirrors the file-tier
// `remoteChanged` → "remote needs this" flag in merge.js). It terminates: once
// the vault holds the full superset, the merge changes nothing and no re-push
// is emitted. Collections and per-date dailyNotes never need this — independent
// edits there already land on distinct entityIds.
export function applyRemoteEntity(data, entity) {
  const kind = entityKind(entity);
  if (kind === 'recurringTasks') {
    return applyRemoteRecurring(data, entity.value);
  }
  if (kind === 'joboRecords') {
    return applyRemoteJobo(data, entity.value);
  }
  if (kind === 'energyScores') {
    return applyRemoteEnergy(data, entity.value);
  }
  if (COLLECTION_KINDS[kind]) {
    return upsertCollection(data, kind, entity.value);
  }
  if (kind === DATE_MAP_KIND) {
    if (!data[DATE_MAP_KIND] || typeof data[DATE_MAP_KIND] !== 'object') data[DATE_MAP_KIND] = {};
    data[DATE_MAP_KIND][entity._key] = entity.value;
    return [];
  }
  if (kind === SINGLETON_KIND) {
    const key = entity._key;
    mergeBundle(data, key, entity.value, entity._extra || {});
    if (keptLocalBundle(data, key)) return []; // kept local, never re-pushed
    const merged = makeSingletonEntity(data, key);
    const same = deepEqual(merged.value, entity.value) && deepEqual(merged._extra || {}, entity._extra || {});
    return same ? [] : [makeEntityId(SINGLETON_KIND, key)];
  }
  return [];
}

export function applyRemoteDelete(data, entityId) {
  const [kind, id] = splitEntityId(entityId);
  // A ledger row is never removed: its deletion is a `deleted: true` version
  // of the row, which merges like any edit. A row-level delete can only come
  // from a device whose ledger vanished from its payload, and the snapshot
  // guard already refuses to propagate that; refusing it here too keeps the
  // history on a device that receives one anyway.
  if (kind === 'joboRecords') return;
  // Nor is an Energy row: a cleared day is a row with no value.
  if (kind === 'energyScores') return;
  if (COLLECTION_KINDS[kind]) {
    const cfg = COLLECTION_KINDS[kind];
    data[kind] = (data[kind] || []).filter((x) => x == null || String(x[cfg.idField] ?? x.id) !== id);
  } else if (kind === DATE_MAP_KIND) {
    if (data[DATE_MAP_KIND]) delete data[DATE_MAP_KIND][id];
  }
  // singletons are never row-deleted
}

// ── Per-bundle merge: the spec-5.3 fix. Each bundle merges by its own strategy
// so concurrent edits to DIFFERENT entries are never lost. See the strategy
// table in docs/glancevault-stage2.md.
const MERGE = {
  // {key → ISO}: keep the newer timestamp per key (grow-only set-union).
  unionNewerIso(local = {}, remote = {}) {
    const out = { ...local };
    for (const [k, v] of Object.entries(remote)) out[k] = newerIso(out[k], v);
    return out;
  },
  // string[]: set-union (grow-only).
  unionArray(local = [], remote = []) {
    return [...new Set([...(local || []), ...(remote || [])])];
  },
};

// Grow-only during a single merge (unionNewerIso). Aging tombstones OUT to the
// fixed 60-day window is a separate concern the DB engine handles on the mirror
// (dbEngine.js) — see ./tombstoneRetention.js — so this stays a pure,
// order-independent union and never loses an entry mid-merge.
export const TOMBSTONE_BUNDLES = new Set(TOMBSTONE_BUNDLE_KEYS);
// Device-local prefs: the file-tier merge keeps the local value (merge.js:900-901
// / weather not in merge output), so a pulled value never overwrites it. Listed
// so the default branch doesn't LWW-clobber them. obsidianConfig is here
// unconditionally because the Obsidian vault genuinely differs per machine
// (installed or not, different path).
const ALWAYS_DEVICE_LOCAL = new Set([
  'minimizedSections', 'use24HourClock', 'weatherZip', 'weatherTempUnit', 'multiUserEnabled',
  'obsidianConfig',
]);
// Feature-enablement toggles and the calendar-subscription URLs are device-local
// ONLY when multi-user is on. For the toggles, so one household member hiding a
// feature does not hide it for everyone; for the URLs, because each user's
// calendar config travels per-user via the calendarConfigByUser map instead (so
// it never leaks to other users on the same account). A single-user install
// keeps both syncing across that user's own devices — the gate reads the LOCAL
// multiUserEnabled flag (itself device-local, so stable regardless of merge order).
const MULTIUSER_DEVICE_LOCAL = new Set([
  'habitsEnabled', 'routinesEnabled', 'goalsProjectsEnabled', 'syncUrl', 'taskCalendarUrl',
  'icsCalendars', 'obsidianCompletionDates',
]);
// True when `key` must keep the local value rather than accept the pulled one,
// given this device's multi-user state. Used by both the merge and the re-push
// guard so they stay in lockstep.
const keptLocalBundle = (data, key) =>
  ALWAYS_DEVICE_LOCAL.has(key) || (MULTIUSER_DEVICE_LOCAL.has(key) && !!data.multiUserEnabled);

// Exported for the commit merge (src/sync/commitMerge.js): for a device-local
// bundle the pull merge keeps "local" — which at commit-merge time is the STALE
// cycle-start mirror copy — so the commit must write the LIVE value through
// directly instead.
export const isDeviceLocalBundle = keptLocalBundle;

function mergeBundle(data, key, value, extra) {
  if (TOMBSTONE_BUNDLES.has(key)) {
    data[key] = MERGE.unionNewerIso(data[key] || {}, value || {});
    return;
  }
  switch (key) {
    case 'retiredTaskIds':
      // Id-retirement record ({oldId → {retiredAt, successor}}): union with
      // per-key LWW on retiredAt (deterministic tie-break) — its object values
      // can't ride the flat unionNewerIso the deletion bundles use. Retention
      // pruning happens on the mirror alongside the other tombstone bundles
      // (tombstoneRetention.pruneAllTombstones). See utils/retiredTaskIds.js.
      data.retiredTaskIds = mergeRetiredTaskIds(data.retiredTaskIds || {}, value || {});
      return;
    case 'habitLogs': {
      // per-(date,habitId) recency merge; timestamps ride in _extra so the merge
      // is self-contained and order-independent.
      const res = mergeHabitLogs(
        data.habitLogs || {}, value || {},
        data.habitLogTimestamps || {}, extra.habitLogTimestamps || {},
      );
      data.habitLogs = res.merged;
      data.habitLogTimestamps = res.mergedTimestamps;
      return;
    }
    case 'routineDefinitions': {
      // per-chip merge, claim-aware, respecting chip tombstones (which converge
      // separately as their own union bundle).
      const res = mergeRoutineDefinitions(
        data.routineDefinitions || {}, value || {}, data.deletedRoutineChipIds || {},
      );
      data.routineDefinitions = res.merged;
      return;
    }
    case 'routineCompletions': {
      // Per-routine LWW on the timestamp sibling (rides in _extra) so an
      // un-complete propagates instead of being resurrected by a grow-union.
      const res = mergeRoutineCompletions(
        data.routineCompletions || {}, value || {},
        data.routineCompletionTimestamps || {}, extra.routineCompletionTimestamps || {},
      );
      data.routineCompletions = res.merged;
      data.routineCompletionTimestamps = res.mergedTimestamps;
      return;
    }
    case 'completedTaskUids':
      // Union, then the FIXED-window prune every writer of this set applies
      // (tombstoneRetention.js, M7) — a grow-only union here ping-ponged with
      // the pruned set a file-tier or payload-build peer pushed.
      data.completedTaskUids = pruneCompletedTaskUids(MERGE.unionArray(data.completedTaskUids || [], value || []));
      return;
    case 'routinesDate':
      data.routinesDate = (data.routinesDate && data.routinesDate > value) ? data.routinesDate : value;
      return;
    case 'unscheduledOrderTimestamp':
      data[key] = newerIso(data[key], value);
      return;
    case 'tombstonePrunedBefore':
      // Recompute-and-overwrite, IGNORING the pulled value. The fence is a pure
      // function of the current UTC day (= the fixed 60-day tombstone-GC window),
      // so the peer's value carries no information we can't reproduce locally.
      // newerIso/max()-merging it was the monotonic-max() trap: a stuck-high peer
      // value could never be lowered, so a device emitting the correct (lower)
      // value re-pushed forever without ever converging (PR #1142). Overwriting
      // with the locally-recomputed cutoff converges in one cycle. Same canonical
      // tombstoneCutoff() the payload (App.jsx buildSyncPayload) and the file-tier
      // merge (mergeSync.js) use — one flooring implementation, no skew.
      data[key] = tombstoneCutoff().toISOString();
      return;
    case 'syncUrl':
    case 'taskCalendarUrl':
      // Multi-user: keep local — the per-user calendarConfigByUser map carries
      // each user's URL instead, so it never leaks across users on one account.
      if (data.multiUserEnabled) return;
      // prefer a non-empty value; don't let an unconfigured device clear a URL
      // (mirrors merge.js:810-815).
      data[key] = value || data[key] || '';
      return;
    case 'icsCalendars': {
      // Additional event calendars: per-user in multi-user (rides
      // calendarConfigByUser like syncUrl); single-user LWW across own devices
      // by the sibling icsCalendarsUpdatedAt (stamped on every local edit),
      // matching the file tier's wrapper in mergeSync.js.
      if (data.multiUserEnabled) return;
      const tsKey = 'icsCalendarsUpdatedAt';
      data[key] = pickByTs(data[key], data[tsKey], value, extra[tsKey]);
      data[tsKey] = newerIso(data[tsKey], extra[tsKey]);
      return;
    }
    case 'dayWindows': {
      // {date|'defaults' → {start, stop, lastModified}}: union by key, newer
      // lastModified wins per entry — concurrent edits to DIFFERENT days never
      // collide, and the sticky-forward 'defaults' entry merges like any date.
      // Same shared merge as the file tier (./dayWindowSync.js).
      data.dayWindows = mergeDayWindowMaps(data.dayWindows || {}, value || {});
      return;
    }
    case 'skippedEvents':
      // {'date|start|title' → {skipped, at}}: per-key newer stamp, a skip on
      // a tie, pruned at the fixed window. Same shared merge as the file tier
      // (./skippedEvents.js). An un-skip is an entry, not a deletion, so it
      // travels like a skip.
      data.skippedEvents = mergeSkippedEvents(data.skippedEvents || {}, value || {});
      return;
    case 'wishes':
      // Aspire's notebook (#1686), {id → row}: per-row newer updatedAt, a
      // removal on a tie. Same shared merge as the file tier (./wishes.js). A
      // removed row is a tombstone row, so it travels like an edit.
      data.wishes = mergeWishes(data.wishes || {}, value || {});
      return;
    case 'missedTasks':
      // Tasks logged as missed (#2261), {task|day → row}: per-row newer
      // updatedAt, a removal on a tie, pruned at a fixed window. Same shared
      // merge as the file tier (./missedTasks.js).
      data.missedTasks = mergeMissedTasks(data.missedTasks || {}, value || {});
      return;
    case 'bucketConfig': {
      // Whole-object LWW by the config's embedded updatedAt (stamped on every
      // setBucketConfig edit); remote wins ties via pickByTs, matching the
      // file tier's wrapper (mergeSync.js) so the tiers cannot disagree.
      // Field grain isn't warranted for three rarely-edited fields.
      data.bucketConfig = pickByTs(data.bucketConfig, data.bucketConfig?.updatedAt, value, value?.updatedAt);
      return;
    }
    case 'calendarConfigByUser': {
      // {syncId → {syncUrl, taskCalendarUrl, auth?, updatedAt}}: union by syncId,
      // keep the newer entry per user (LWW). Each device reads only its own
      // syncId's entry, so concurrent edits by different users never collide.
      const local = data.calendarConfigByUser || {};
      const remote = value || {};
      const out = { ...local };
      for (const [sid, entry] of Object.entries(remote)) {
        if (!out[sid] || ts(entry?.updatedAt) > ts(out[sid]?.updatedAt)) out[sid] = entry;
      }
      data.calendarConfigByUser = out;
      return;
    }
    case 'habitsEnabled':
    case 'routinesEnabled':
    case 'goalsProjectsEnabled':
    // obsidianCompletionDates rides the same shape: a synced vault-convention
    // toggle (NOT part of the device-local obsidianConfig — see useObsidian),
    // LWW across a single user's devices, kept local under multi-user so one
    // household member's choice doesn't flip everyone's vault convention.
    // Mirrors the file tier (mergeSync.js) exactly.
    case 'obsidianCompletionDates': {
      // Multi-user: keep local (device-local). Single-user: LWW across own devices.
      if (data.multiUserEnabled) return;
      const tsKey = `${key}UpdatedAt`;
      data[key] = pickByTs(data[key], data[tsKey], value, extra[tsKey]);
      data[tsKey] = newerIso(data[tsKey], extra[tsKey]);
      return;
    }
    default:
      // obsidianConfig (and the clock/weather/minimized prefs) are kept local —
      // see ALWAYS_DEVICE_LOCAL for why these are per-device, not last-writer-wins.
      if (ALWAYS_DEVICE_LOCAL.has(key)) return; // keep local
      // Unknown bundle: fall back to LWW overwrite, but make it visible so a new
      // bundle type isn't silently subjected to a loss window.
      // eslint-disable-next-line no-console
      console.warn(`[dbAdapter] bundle '${key}' has no merge strategy — LWW overwrite (possible loss window)`);
      data[key] = value;
  }
}

// ── Cross-list reconciliation (spec 5.2). A task can be live under more than one
// kind after concurrent moves on two devices. Keep exactly one copy — newest
// lastModified, ties broken by CROSS_LIST_PRIORITY — and report each removed
// copy via onLoser so the caller can soft-delete its stale ${kind}:${id} row,
// converging the vault. Deterministic, so every device picks the same winner.
export function reconcileCrossList(data, onLoser, onCollision, shouldSuppress) {
  const byId = new Map();
  for (const kind of TASK_KINDS) {
    for (const item of (data[kind] || [])) {
      if (item == null) continue;
      const id = String(item.id);
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push({ kind, item });
    }
  }
  for (const [id, entries] of byId) {
    if (entries.length < 2) continue;
    entries.sort((a, b) => {
      const d = ts(b.item.lastModified) - ts(a.item.lastModified);
      if (d !== 0) return d;
      return CROSS_LIST_PRIORITY.indexOf(a.kind) - CROSS_LIST_PRIORITY.indexOf(b.kind);
    });
    // Optional diagnostic: report the collision (which kinds held this id, with
    // their timestamps, and which won) BEFORE the losers are soft-deleted. This
    // is how a cross-list-driven bare-delete war is caught even when the emitting
    // device is a peer — the collision surfaces in every device's merged mirror.
    if (onCollision) {
      onCollision({
        id,
        kinds: entries.map((e) => ({ kind: e.kind, lastModified: e.item.lastModified })),
        winner: entries[0].kind,
        losers: entries.slice(1).map((e) => e.kind),
      });
    }
    // WAR GUARD seam (sync/reconcileWarGuard.js): a suppressed id keeps both
    // copies this cycle — visibly duplicated beats invisibly at war. The
    // guard only pauses THIS mechanism's action; the collision's what-wins
    // ordering above is untouched.
    if (shouldSuppress && shouldSuppress(id)) continue;
    for (const loser of entries.slice(1)) {
      data[loser.kind] = (data[loser.kind] || []).filter((x) => String(x.id) !== id);
      if (onLoser) onLoser(makeEntityId(loser.kind, id));
    }
  }
}
