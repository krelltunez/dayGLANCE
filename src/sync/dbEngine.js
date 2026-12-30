// dayGLANCE GLANCEvault DB engine wrapper (mirrors lastGLANCE
// src/sync/dbEngine.ts createDbEngine). Constructs @glance-apps/sync's
// createDbSyncEngine with dayGLANCE's entity↔row adapter, returning null when the
// vault is disabled so the whole DB path is inert. Additive and reversible: it
// shares the local data and sync passphrase with the file tier but never touches
// the WebDAV sync file.
//
// Two dayGLANCE-specific concerns the reference handles differently:
//
//  1. Dirty tracking. lastGLANCE calls markDirty at each Dexie write site
//     (queries.ts). dayGLANCE has no such data layer — it holds state in React +
//     localStorage and commits via one save path. So instead of annotating
//     hundreds of call sites, this wrapper computes the dirty set by DIFFING the
//     current shred against a persisted snapshot at cycle time. That captures
//     exactly the entities that changed (and, by absence, the ones deleted →
//     soft-delete), which is what markDirty-at-write-sites would have produced.
//     dirtyTracker.schedulePush still gives prompt push-on-write; this diff is
//     what decides *which* rows move.
//
//  2. Apply target. Remote applies mutate a per-cycle data MIRROR, never the
//     React/localStorage state directly, and the merged mirror is handed to
//     commitData once per cycle. commitData writes through the app's existing
//     applyPayload (which sets the suppress flags), so a pulled row never bounces
//     back out as a file-tier upload or a re-push. Because applyPayload has
//     REPLACE semantics, the commit is MERGE-AWARE: user writes made during the
//     async network window are folded into the mirror at commit time
//     (src/sync/commitMerge.js) so they survive; the post-cycle snapshot stays
//     the PRE-merge (vault-consistent) mirror so those survivors diff dirty and
//     push next cycle. See the commit block in dbSyncCycle.

import { createDbSyncEngine, clearDbRootKey, initDbRootKey, decryptEntity, isSuppressedError } from '@glance-apps/sync';
// Sanctioned deep import (same rationale as obsidianBridgeStream.js): the
// client alone, constructible without the engine, for the own-ack wrapper below.
import { createVaultClient } from '@glance-apps/sync/src/vaultClient.js';
import { getVaultConfig, isVaultEnabled } from './vaultConfig.js';
import { markInitialPullComplete } from './initialPull.js';
import { getDeviceId } from './deviceId.js';
import { SECURE_SLOT, secureGet, secureSet, secureStoreAvailable, readIndexedDbRecord } from '../utils/nativeSecureStore.js';
import {
  getLocalEntity as adapterGetLocalEntity,
  applyRemoteEntity as adapterApplyRemoteEntity,
  applyRemoteDelete as adapterApplyRemoteDelete,
  reconcileCrossList,
  carryAbsentCollections,
  vaultEngineCallbacks,
  pruneAllTombstones,
  tombstoneCutoff,
} from '@glance-apps/dayglance-vault';
import { partitionSnapshotDeletes, reassertPropagatedDeletes } from './snapshotDeleteGuard.js';
import { isPayloadExcludedEntity, agedOutReleaseReason } from './payloadExclusions.js';
import { shredHashes, hashMapsEqual, hashEntity, mergeMidCycleEdits } from './commitMerge.js';
import { noteGlitchUnresolved, clearGlitchUnresolved } from './glitchHealLatch.js';
import { createSyncCycleBreaker, isRateLimitedError } from './syncBrakes.js';
import { shouldSuppressReconcileDelete, consumeWarTripped } from './reconcileWarGuard.js';
import {
  shouldSuppressRetirementHeal, consumeRetirementHealTripped,
  isDeletePropagationLatched, recordDeletePropagation, consumeDeletePropagationTripped,
} from './retirementHealBreaker.js';
import { recordOwnWriteSeq, withOwnAckRecording } from '@glance-apps/dayglance-vault';
import { isObsidianTombstoned } from '../utils/obsidianDeletions.js';
import { ghostSuccessorId, persistDerivedGhostRetirements } from '../utils/obsidianGhostRows.js';
import { createIdbKeyValue } from '../utils/idbKeyValue.js';
import { cycleErrorCode } from './syncErrors.js';
import { nativeHttpRequest } from '../native.js';
import { throwIfBridgeFailure } from './bridgeFailure.js';
import { timeAsync, timeSync } from '../utils/perfTrace.js';

const APP_ID = 'dayglance';
const CRYPTO_DB_NAME = 'dayglance-db-crypto';
// The diff baseline lives here rather than in localStorage. It is the single
// largest consumer of a ~5 MiB budget shared with every other dayGLANCE key,
// and it is pure derived state, so it is the cheapest thing to move out.
const SNAPSHOT_DB_NAME = 'dayglance-db-sync';
// Set synchronously by resetVaultSyncCursor; see the note there.
const SNAPSHOT_VOID_SUFFIX = '-db-sync-snapshot-void';
// The pre-cycle pull cursor, written synchronously BEFORE a cycle's pull and
// cleared once that cycle either commits or rolls itself back. A value still
// present at startup therefore means the last cycle did NEITHER — the process
// died inside it — and the cursor has to be rewound (recoverStrandedPullCursor).
// See the note on the rollback in dbSyncCycle's catch for why that matters.
const PULL_MARK_SUFFIX = '-db-sync-pull-mark';

// The storage prefix App.jsx's engine uses (tests override it per device).
const DEFAULT_STORAGE_KEY_PREFIX = 'dayglance-vault';

// Every persisted cursor/baseline the DB tier keeps between cycles:
//   -db-sync-snapshot   the wrapper's post-cycle diff baseline (this file).
//                       Now stored in IndexedDB; the localStorage key is still
//                       cleared here so pre-migration installs leave nothing
//                       behind.
//   -db-sync-hwm        the engine's PULL cursor (@glance-apps/sync dbEngine.js)
//   -db-sync-push-ack   the engine's push idempotency marker
//   -db-sync-dirty      the engine's persisted dirty set
//   -db-sync-quarantine the engine's undecryptable-row retry set (seq-based,
//                       meaningless after a cursor reset — the full re-pull
//                       re-lists those rows anyway)
const SYNC_CURSOR_KEY_SUFFIXES = [
  '-db-sync-snapshot',
  '-db-sync-hwm',
  '-db-sync-push-ack',
  '-db-sync-dirty',
  '-db-sync-quarantine',
  // Meaningless after a cursor reset, like the quarantine set: the full re-pull
  // from HWM=0 re-lists everything the mark would have rewound to.
  '-db-sync-pull-mark',
];

// Reset the DB tier's persisted sync-cursor state. MUST be called by every
// full-state-replacement path (restore from a local/remote backup, restore from
// a backup file, vault link/re-link/unlink) BEFORE the app reloads:
//
//  • The stale SNAPSHOT would diff the restored (older) rows as "changed" and
//    push them over the vault's NEWER rows.
//  • The stale pull HWM would skip forever every vault row whose seq is below
//    it — rows the restored data no longer contains are never re-pulled.
//  • The stale DIRTY set / push-ack refer to pre-restore state.
//
// After the reset the next cycle runs the first-sync path (HWM=0 + empty
// snapshot): the wrapper full-seeds the dirty set and then pulls BEFORE it
// pushes, and the engine's pull applies per-entity last-writer-wins — a vault
// row newer than the restored copy wins AND removes that entity from the dirty
// set (@glance-apps/sync dbEngine.js applyRemoteRow), so the full-seed MERGES;
// it never blind-pushes restored-but-older rows over newer vault rows.
export function resetVaultSyncCursor(storageKeyPrefix = DEFAULT_STORAGE_KEY_PREFIX) {
  for (const suffix of SYNC_CURSOR_KEY_SUFFIXES) {
    try { localStorage.removeItem(`${storageKeyPrefix}${suffix}`); } catch { /* ignore */ }
  }
  // The snapshot itself now lives in IndexedDB, whose delete is ASYNC — and
  // every caller of this function reloads the page immediately afterwards.
  // Awaiting that delete would mean racing the unload, and a delete that lost
  // the race would leave the stale baseline in place: exactly the
  // push-restored-over-newer hazard described above, reintroduced by the very
  // change meant to be invisible.
  //
  // So invalidation is recorded SYNCHRONOUSLY, as a localStorage tombstone that
  // is durable the moment it is written. loadSnapshot treats the tombstone as an
  // empty baseline whatever IndexedDB still holds, and the next saved snapshot
  // clears it. The delete below is best-effort cleanup, never the mechanism —
  // which is why this function stays synchronous and no caller changes.
  try { localStorage.setItem(`${storageKeyPrefix}${SNAPSHOT_VOID_SUFFIX}`, '1'); } catch { /* ignore */ }
  try { createIdbKeyValue(SNAPSHOT_DB_NAME).del(`${storageKeyPrefix}-db-sync-snapshot`); } catch { /* ignore */ }
}

// Ask the next cycle to read one collection kind from the vault again, from the
// start. For a kind whose syncing is a choice (the Energy score): while the
// choice was off its rows went past the pull cursor unapplied, and an
// incremental pull never lists them again.
//
// Only a note, taken up at the START of a cycle (takeRepull below), so it can
// be written while one is in flight. It stays until a cycle has committed, so
// a failure or a closed app only delays it. Unlike resetVaultSyncCursor it does
// not void the baseline of every other kind, which would push the whole data
// set again.
const REPULL_SUFFIX = '-db-sync-repull';
export function requestVaultRepull(kind, storageKeyPrefix = DEFAULT_STORAGE_KEY_PREFIX) {
  const kinds = readRepull(storageKeyPrefix);
  if (kinds.includes(kind)) return;
  try { localStorage.setItem(`${storageKeyPrefix}${REPULL_SUFFIX}`, JSON.stringify([...kinds, kind])); } catch { /* ignore */ }
}
function readRepull(storageKeyPrefix) {
  try {
    const kinds = JSON.parse(localStorage.getItem(`${storageKeyPrefix}${REPULL_SUFFIX}`) || '[]');
    return Array.isArray(kinds) ? kinds.filter((k) => typeof k === 'string') : [];
  } catch { return []; }
}
function clearRepull(storageKeyPrefix, done) {
  const left = readRepull(storageKeyPrefix).filter((k) => !done.includes(k));
  try {
    if (left.length) localStorage.setItem(`${storageKeyPrefix}${REPULL_SUFFIX}`, JSON.stringify(left));
    else localStorage.removeItem(`${storageKeyPrefix}${REPULL_SUFFIX}`);
  } catch { /* ignore */ }
}

// Native keystore slot for the DB root key. On native shells the bridge exposes a
// SINGLE legacy slot (getSyncKey/storeSyncKey) that the WebDAV file tier already
// uses; storing the DB root key there too makes the two tiers clobber each other,
// which on Android forces a passphrase re-prompt on every launch. Newer shells add
// per-slot methods, so we isolate the DB key under its own slot. The IndexedDB
// path (non-native) is already isolated via the distinct CRYPTO_DB_NAME.
const VAULT_KEY_SLOT = 'db';

// Where the per-account DB root key is stored: the Android OS keystore on the
// Android shell (mirrors the file tier in crypto.js), the iOS shell's Keychain
// (utils/nativeSecureStore.js, through the same native hooks and record shape),
// IndexedDB on web and Electron. Centralized so the engine and resetDbRootKey
// agree.
//
// iOS gotcha (the every-launch passphrase re-prompt): iOS exposes
// window.DayGlanceNative as a Proxy whose every property reads truthy, so the
// old `!!bridge?.httpRequest` native-app check returned true on iOS and routed
// it through the bridge's (non-functional, proxy-faked) keystore methods. The
// DB root key was therefore never actually persisted, so restoreDbRootKey()
// returned false on every launch and the passphrase modal reappeared. iOS is
// therefore detected by its explicit marker and routed to its REAL secure-store
// methods; only Android (no marker, a real getSyncKey) uses the Keystore path.
/** The native records are base64 JSON: the DB root key is {rootBytes, salt}, the file-tier key {rawKey, salt}. */
const decodeKeyRecord = (b64) => {
  if (!b64 || typeof b64 !== 'string') return null;
  try { return JSON.parse(atob(b64)); } catch { return null; }
};
export const isRootKeyRecord = (b64) => {
  const r = decodeKeyRecord(b64);
  return !!(r && Array.isArray(r.rootBytes) && r.rootBytes.length > 0);
};

export function nativeKeyConfig() {
  if (secureStoreAvailable()) {
    return {
      cryptoDBName: CRYPTO_DB_NAME,
      nativeGetSyncKey: () => secureGet(SECURE_SLOT.dbRootKey),
      nativeStoreSyncKey: (val) => secureSet(SECURE_SLOT.dbRootKey, val),
    };
  }
  const bridge = typeof window !== 'undefined' ? window.DayGlanceNative : null;
  const isAndroid = !!bridge && !window.DayGlanceIOS && !!bridge.getSyncKey;
  if (!isAndroid) {
    return { cryptoDBName: CRYPTO_DB_NAME, nativeGetSyncKey: null, nativeStoreSyncKey: null };
  }
  // Prefer the isolated per-slot bridge methods. A key written to the shared
  // legacy slot by an older shell is read from there once (when it is a root
  // key record, not the file tier's) so the upgrade does not re-prompt; it is
  // written back under its own slot on the next derivation.
  if (bridge.getSyncKeyForSlot && bridge.storeSyncKeyForSlot) {
    return {
      cryptoDBName: CRYPTO_DB_NAME,
      nativeGetSyncKey: () => {
        const own = bridge.getSyncKeyForSlot(VAULT_KEY_SLOT);
        if (own) return own;
        const legacy = bridge.getSyncKey ? bridge.getSyncKey() : null;
        return isRootKeyRecord(legacy) ? legacy : null;
      },
      nativeStoreSyncKey: (val) => bridge.storeSyncKeyForSlot(VAULT_KEY_SLOT, val),
    };
  }
  // The shared legacy slot (an older shell): the file tier writes here too.
  // A record of the file tier's shape is not our key: reading it as one gave
  // an empty root key that failed the account check as "passphrase doesn't
  // match" (2026-10-10). No record means re-derive from the passphrase.
  return {
    cryptoDBName: CRYPTO_DB_NAME,
    nativeGetSyncKey: bridge.getSyncKey ? () => { const v = bridge.getSyncKey(); return isRootKeyRecord(v) ? v : null; } : null,
    nativeStoreSyncKey: bridge.storeSyncKey ? (val) => bridge.storeSyncKey(val) : null,
  };
}

// Drop any cached DB root key (in-memory + keystore/IndexedDB) so the next sync
// re-derives it from the current session passphrase + the server's account salt.
// Called when the vault is enabled/disabled so a freshly-entered passphrase is
// authoritative — otherwise a key cached during an earlier attempt (wrong/old
// passphrase) stays locked in and decryption of other devices' rows fails.
export async function resetDbRootKey() {
  try { await clearDbRootKey(nativeKeyConfig()); } catch { /* ignore */ }
}

// Restore the cached DB root key from device storage (keystore/IndexedDB) without
// the passphrase. Used by the app's load-time readiness gate so a vault-enabled
// device that already has its key cached unlocks silently instead of prompting.
// Returns false (not throwing) when no key is cached, so the caller can show the
// passphrase prompt.
export async function restoreDbRootKey() {
  try {
    const cfg = nativeKeyConfig();
    if (await initDbRootKey(cfg)) return true;
    // Existing iOS installs cached the root key in IndexedDB before the Keychain
    // mirror existed. Move it once so the upgrade never re-prompts.
    if (secureStoreAvailable() && await migrateLegacyIosDbRootKey()) {
      console.info('[vault] DB root key moved from IndexedDB to the device secure store');
      return await initDbRootKey(cfg);
    }
    return false;
  } catch { return false; }
}

// The package's IndexedDB record is {id, rootBytes: number[], salt: number[]}
// in `${CRYPTO_DB_NAME}-db` / 'db-root-keys'; its native record is the same
// pair as base64 JSON.
async function migrateLegacyIosDbRootKey() {
  const record = await readIndexedDbRecord(`${CRYPTO_DB_NAME}-db`, 'db-root-keys', 'db-root-key');
  if (!record || !record.rootBytes) return false;
  const rootBytes = Array.from(new Uint8Array(record.rootBytes));
  const salt = Array.from(record.salt || []);
  return secureSet(SECURE_SLOT.dbRootKey, btoa(JSON.stringify({ rootBytes, salt })));
}

const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
// entityId → entity-hash maps (shredHashes) are the diff/snapshot currency;
// they live in commitMerge.js so the dirty diff and the commit merge are
// guaranteed to hash identically.

// ─── TEMPORARY push diagnostic (gated) ────────────────────────────────────────
// Set localStorage 'dayglance-debug-push' = '1' to log, every cycle that pushes,
// exactly which rows are dirty and — for snapshot-diff rows — which field changed
// (old -> new). Purpose: name the real per-cycle moving value driving the SSE
// self-nudge loop, without assuming any particular field. Remove once diagnosed.
function debugPushEnabled() {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem('dayglance-debug-push') === '1'; }
  catch { return false; }
}
const debugShort = (v) => {
  let s;
  try { s = typeof v === 'string' ? v : JSON.stringify(v); } catch { s = String(v); }
  if (s === undefined) s = 'undefined';
  return s.length > 100 ? s.slice(0, 100) + '…' : s;
};
// Recursively list differing leaves between two parsed entities as "path: old -> new".
function debugDiffLeaves(a, b, path = '', out = []) {
  if (out.length >= 15) return out;
  if (a === b) return out;
  const oa = a && typeof a === 'object';
  const ob = b && typeof b === 'object';
  if (!oa || !ob) {
    out.push(`${path || '(root)'}: ${debugShort(a)} -> ${debugShort(b)}`);
    return out;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (out.length >= 15) break;
    debugDiffLeaves(a[k], b[k], path ? `${path}.${k}` : k, out);
  }
  return out;
}

/**
 * The fetchImpl a vault engine needs on this shell: the native HTTP bridge,
 * the electron proxy, or undefined (global fetch). Shared by the dayGLANCE
 * engine below and the household roster engine (sync/rosterVault.js).
 */
export function vaultFetchImpl() {
  const nativeBridge = typeof window !== 'undefined' ? window.DayGlanceNative : null;
  const isNativeApp = !!nativeBridge?.httpRequest;
  // The vault client defaults to global fetch, which fails inside the Android
  // WebView (no CORS, restricted network) — the same reason the WebDAV file tier
  // routes through the native HTTP bridge (adapter.js / providers.js). Supply a
  // fetchImpl that bridges to it on native, the electron proxy on desktop
  // electron, and otherwise falls through to global fetch.
  //
  // BOTH native and electron bridges take POSITIONAL args
  // (method, url, headers, body) and return a plain {status, ok, statusText,
  // body, headers} object — NOT the fetch (url, init) -> Response signature the
  // vaultClient calls with. So each branch must adapt: destructure the (url,
  // init) call and re-issue it positionally, then wrap the result in a
  // Response-like shape. Passing the bridge through as `fetchImpl` directly is a
  // bug — the vaultClient's `doFetch(url, init)` would land the URL string in
  // the bridge's `method` slot, which the electron main process rejects with a
  // synthetic 400 ("Method not allowed") WITHOUT ever hitting the network (the
  // file tier avoids this by handing electronProxyFetch to providers.js, which
  // already calls it positionally).
  const electronProxyFetch = typeof window !== 'undefined' && window.electronAPI?.isElectron
    ? (...args) => window.electronAPI.proxyFetch(...args)
    : null;
  // Wrap a bridge's plain {status, ok, statusText, body, headers} result in the
  // subset of the Response interface the vaultClient consumes.
  // A bridge's status-0 "no response" result throws like browser fetch does
  // (bridgeFailure.js, #2445), so the cycle reports it as the network failure
  // it is, with the bridge's reason, rather than as an HTTP status 0.
  const shapeResponse = (raw) => {
    const r = throwIfBridgeFailure(raw);
    return {
      status: r.status,
      ok: r.ok,
      statusText: r.statusText,
      headers: { get: (h) => (h.toLowerCase() === 'etag' ? (r.headers?.etag ?? null) : null) },
      json: async () => JSON.parse(r.body),
      text: async () => r.body,
    };
  };
  return isNativeApp
    ? async (url, { method = 'GET', headers = {}, body } = {}) => {
      // Async on every shell that supports it (native.js, #2048): the old
      // synchronous bridge froze the WebView for the whole request.
      let r;
      try { r = await nativeHttpRequest(method, url, headers, body ?? ''); }
      catch { throw new TypeError('Failed to fetch'); }
      return shapeResponse(r);
    }
    : electronProxyFetch
      ? async (url, { method = 'GET', headers = {}, body } = {}) => {
        // electronProxyFetch is async (IPC) and returns the object directly.
        let r;
        try { r = await electronProxyFetch(method, url, headers, body ?? null); }
        catch { throw new TypeError('Failed to fetch'); }
        return shapeResponse(r);
      }
      : undefined;
}

/**
 * Build the dayGLANCE DB sync engine, or null when the vault is disabled.
 *
 * @param {object} callbacks
 * @param {() => object}        callbacks.getData      - current payload `.data` (e.g. buildSyncPayload().data)
 * @param {(data:object)=>void} callbacks.commitData   - write merged `.data` back (e.g. applyPayload)
 * @param {(s:string)=>void}   [callbacks.onStatusChange]
 * @param {(m:string,c:string)=>void} [callbacks.onError]
 * @param {string}             [callbacks.storageKeyPrefix] - override (tests / multi-instance)
 * @param {object}             [callbacks.vaultClient]      - injected client (tests)
 * @param {Function}           [callbacks.nativeGetSyncKey]
 * @param {Function}           [callbacks.nativeStoreSyncKey]
 * @param {string}             [callbacks.deviceId]
 */
export function createDbEngine(callbacks = {}) {
  if (!callbacks.vaultClient && !isVaultEnabled()) return null;
  const cfg = getVaultConfig() || {};
  const storageKeyPrefix = callbacks.storageKeyPrefix || DEFAULT_STORAGE_KEY_PREFIX;
  const SNAPSHOT_KEY = `${storageKeyPrefix}-db-sync-snapshot`;

  // On native shells the root key is stored in the OS keystore (mirrors the file
  // tier in adapter.js), elsewhere in IndexedDB. Default these from the bridge so
  // callers (App wiring, save-time bootstrap) don't each have to pass them.
  const nativeKeys = nativeKeyConfig();
  const nativeGetSyncKey = callbacks.nativeGetSyncKey ?? nativeKeys.nativeGetSyncKey;
  const nativeStoreSyncKey = callbacks.nativeStoreSyncKey ?? nativeKeys.nativeStoreSyncKey;

  const fetchImpl = callbacks.fetchImpl ?? vaultFetchImpl();

  // Diagnostic: wrap the transport so every vault request logs its method, full
  // URL path (which carries the entityId and route; the accountId query string is
  // redacted below) and HTTP status on failure. Turns a bare "get row failed: 400"
  // into the request that produced it, so we can see which entityId/route the
  // server rejected — instead of guessing across repos. Quiet on success.
  const rawFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  // Errors the transport itself threw (no HTTP response at all). The vault
  // client gives every HTTP failure its own code, so a code-less error that is
  // NOT in here came from this device (IndexedDB, the apply path, a bug), and
  // labelling it a network error sent people checking a connection that was
  // fine (#2035). Tracked by identity so the error object the package sees is
  // untouched.
  const transportErrors = new WeakSet();
  const noteTransportError = (e) => { if (e && typeof e === 'object') transportErrors.add(e); };
  // The query string is redacted from failure logs: it carries the accountId,
  // which shouldn't be printed on every transient failure (console captures,
  // attached debuggers). Origin + path keep the diagnostic value — the route and
  // entityId — described above.
  const redactedUrl = (url) => {
    try { const u = new URL(String(url)); return u.origin + u.pathname; } catch { return '<vault url>'; }
  };
  const loggingFetch = async (url, opts = {}) => {
    let res;
    try {
      res = await rawFetch(url, opts);
    } catch (e) {
      console.warn('[dayglance vault]', opts.method || 'GET', redactedUrl(url), '→ network error:', e?.message || e);
      noteTransportError(e);
      throw e;
    }
    if (!res || res.ok === false) console.warn('[dayglance vault]', opts.method || 'GET', redactedUrl(url), '→', res?.status);
    return res;
  };

  // Injectable so tests do not need an IndexedDB implementation, matching the
  // store-injection pattern the intents outbox already uses.
  const snapshotStore = callbacks.snapshotStore || createIdbKeyValue(SNAPSHOT_DB_NAME);
  const SNAPSHOT_VOID_KEY = `${storageKeyPrefix}${SNAPSHOT_VOID_SUFFIX}`;
  const PULL_MARK_KEY = `${storageKeyPrefix}${PULL_MARK_SUFFIX}`;

  // ── Pre-cycle pull-cursor mark ────────────────────────────────────────────
  // localStorage rather than the snapshot's IndexedDB store, for the same reason
  // the Todoist command UUIDs stay in localStorage: only a synchronous write is
  // durable the moment it returns, and this one has to survive the process being
  // killed an instant later. An async put would be exactly the write that never
  // lands in the case this exists to cover.
  const writePullMark = (hwm) => {
    try { localStorage.setItem(PULL_MARK_KEY, String(hwm)); } catch { /* storage unavailable */ }
  };
  const clearPullMark = () => {
    try { localStorage.removeItem(PULL_MARK_KEY); } catch { /* storage unavailable */ }
  };

  const loadSnapshot = async () => {
    // A reset wrote the tombstone but may not have finished — or even started —
    // its async delete before the reload. The tombstone wins: an empty baseline
    // is the first-sync path, which pulls BEFORE it pushes and LWW-merges, so it
    // can never blind-push restored-but-older rows over newer vault rows.
    try { if (localStorage.getItem(SNAPSHOT_VOID_KEY)) return {}; } catch { /* ignore */ }
    const stored = await snapshotStore.get(SNAPSHOT_KEY);
    if (stored && typeof stored === 'object') return stored;
    // One-time migration from the pre-IndexedDB location. Carrying the old
    // baseline across means nobody pays a full re-seed for the upgrade; the
    // store removes the localStorage copy once the new one is written.
    try {
      const legacy = localStorage.getItem(SNAPSHOT_KEY);
      if (legacy) {
        const parsed = JSON.parse(legacy);
        if (parsed && typeof parsed === 'object') {
          await snapshotStore.set(SNAPSHOT_KEY, parsed);
          // Clear the old copy here rather than relying on the store to do it:
          // the migration is this function's job, and the store is injectable.
          try { localStorage.removeItem(SNAPSHOT_KEY); } catch { /* ignore */ }
          return parsed;
        }
      }
    } catch { /* ignore */ }
    return {};
  };
  const saveSnapshot = async (map) => {
    await snapshotStore.set(SNAPSHOT_KEY, map);
    // A fresh baseline satisfies any pending invalidation.
    try { localStorage.removeItem(SNAPSHOT_VOID_KEY); } catch { /* ignore */ }
  };

  // Per-cycle data mirror the adapter callbacks operate on. Seeded from getData
  // at the start of each cycle and committed at the end.
  let mirror = {};
  // The adapter bound to the mirror, as the package builds it for every
  // GLANCEvault client of this data (a host passes it to the engine as it is);
  // the engine callbacks below wrap its apply and delete in this wrapper's
  // guards and bookkeeping.
  const adapter = vaultEngineCallbacks(() => mirror, (id) => engine.markDirty(id));

  // OWN-ACK COVERAGE FOR ENGINE WRITES (2026-08-31 war commission; audit M13
  // closed 2026-09-03): the server emits ONE nudge per batch — carrying the
  // BATCH's maxSeq — and one nudge PER deleteRow, each carrying that delete's
  // own seq (glance-vault routes/sync.ts, verified). pushDirtyRows folds all
  // of them into the single maxSeq it returns, so recording only the fold
  // left every non-max ack looking FOREIGN to the exact-identity ownWrites
  // ring: one self-nudge per multi-delete push (the original fix covered
  // deletes), and — M13 — one per MIXED upsert+delete push, because deletes
  // follow the batch and push the fold above the batch's own maxSeq. The
  // ring is exact-identity by design (no `<=` heuristic — the freshness
  // trap), so the fix is to SEE every seq: build the client ourselves (the
  // same construction the package would run) and record every write ack at
  // the source (withOwnAckRecording wraps batch AND deleteRow). An INJECTED
  // client (tests) passes through untouched — tests live-swap methods on the
  // object they hold, and a wrapping copy would sever that.
  let vaultClient = callbacks.vaultClient;
  if (!vaultClient && cfg.vaultUrl && cfg.vaultToken) {
    try {
      vaultClient = withOwnAckRecording(
        createVaultClient({ vaultUrl: cfg.vaultUrl, vaultToken: cfg.vaultToken, fetchImpl: loggingFetch }));
    } catch { vaultClient = undefined; /* let the package build its own */ }
  }

  const engine = createDbSyncEngine({
    storageKeyPrefix,
    appId: APP_ID,
    vaultApp: APP_ID,
    cryptoDBName: CRYPTO_DB_NAME,
    vaultUrl: cfg.vaultUrl,
    vaultToken: cfg.vaultToken,
    accountId: cfg.accountId,
    fetchImpl: loggingFetch,
    deviceId: callbacks.deviceId || getDeviceId(),
    vaultClient,
    nativeGetSyncKey,
    nativeStoreSyncKey,
    getLocalEntity: adapter.getLocalEntity,
    applyRemoteEntity: (entityId, entity) => {
      // TEMP diagnostic (gated on dayglance-debug-push): a remote row that revives
      // a row this device had dropped is the "re-created" half of a delete↔create
      // ping-pong. Logging every applied entityId shows whether the churn arrives
      // FROM the vault (another device re-pushing) vs originates locally.
      if (debugPushEnabled()) console.log('[pull] apply', entityId);
      // Symmetric enforcement of deletedObsidianKeys at the DB-TIER APPLY —
      // the third face of the shared gate (utils/obsidianDeletions.js; the
      // other two are applyEngineData and the file-tier merge). The channel
      // was honored on the way out but ignored on the way in, and THIS
      // callback was the deepest ignored ingress: without the gate, a
      // tombstoned-and-older row echoed back by the pull re-enters the
      // MIRROR, where the snapshot-diff's blessed delete-marks find it live
      // again and re-upsert it — an engine-level echo war that continues
      // even after the app-level applies are gated (the vault seq climbs
      // every cycle while state stays clean; caught by
      // obsidianTombstoneEchoWar.test.js). Same revive-preserving LWW as
      // every other face: a copy newer than its tombstone applies normally.
      const obsTombs = mirror.deletedObsidianKeys;
      if (obsTombs && entity && typeof entity === 'object') {
        const k = entity._kind;
        const v = entity.value;
        // DROP AND DELETE (the 2026-09-05 stray-row finding). Dropping alone
        // left the VAULT row alive forever: this device never admits the
        // row, so its snapshot never holds it, so the snapshot-diff never
        // sees it vanish, so the guard never propagates a delete — and the
        // cursor moves past the row, so it is never re-listed either. The
        // row then outlives every device's tombstone, visible to anything
        // that reads the vault directly (the plugin's sidebar mirror showed
        // a task dayGLANCE had dropped days earlier). Same shape as the
        // ghost-row containment below: absent from the mirror, a dirty id
        // is pushed as a soft-delete this cycle, and the row dies at the
        // source. LWW unchanged: a copy NEWER than its tombstone still
        // applies (a genuine revive).
        if ((k === 'tasks' || k === 'unscheduledTasks') && v && v.importSource === 'obsidian'
            && isObsidianTombstoned(obsTombs, String(v.id), v.lastModified)) { engine.markDirty(entityId); return; }
        if (k === 'dailyNotes' && isObsidianTombstoned(obsTombs, String(entity._key), v && v.lastModified)) { engine.markDirty(entityId); return; }
      }
      // Ghost-row CONTAINMENT at the DB-tier pull — the third ingress (the
      // #1454 lesson: gate the mirror too, or the guard's blessed delete-marks
      // find the pull-re-applied ghost live in the mirror and re-upsert it).
      // A ghost NOT newer than its live successor is refused outright, its
      // derived retirement persisted, and the entityId marked dirty — the
      // mirror lacks the row, so THIS cycle's push soft-deletes the vault
      // ghost row and the echo dies at the source. A NEWER ghost (an edit the
      // user made on the old client) is deliberately let through: the apply
      // boundary redirects its content onto the successor and records the
      // retirement, and the guard propagates its delete next cycle.
      if (entity && typeof entity === 'object'
          && (entity._kind === 'tasks' || entity._kind === 'unscheduledTasks')) {
        const succId = ghostSuccessorId(entity.value);
        if (succId) {
          const succ = [...(mirror.tasks || []), ...(mirror.unscheduledTasks || [])]
            .find((t) => t && String(t.id) === succId);
          const ts = (x) => { const n = new Date(x ?? 0).getTime(); return Number.isNaN(n) ? 0 : n; };
          if (succ && ts(entity.value.lastModified) <= ts(succ.lastModified)) {
            persistDerivedGhostRetirements({ [String(entity.value.id)]: succId });
            engine.markDirty(entityId); // absent from the mirror → pushed as a soft-delete
            return;
          }
        }
      }
      ackedDeletes.delete(entityId);
      // Bundle merges may leave us richer than the clobbered vault row; re-push
      // the superset so it converges at the vault (see the adapter / stage-2 doc).
      adapter.applyRemoteEntity(entityId, entity);
      // The ack survives only if the vault still holds exactly what we acked
      // (audit fix M5). A push never advances the pull cursor, so this
      // device's OWN pushed rows re-list on the next pull; invalidating the
      // ack on every applied row therefore threw away the ack for our own
      // echo — and with a withheld snapshot the stale baseline then re-marked
      // the row dirty: one identical, seq-advancing re-push every other cycle
      // per changed insert-only row (singletons, recurring templates, whose
      // merge is a union of identical content). Compare the applied mirror
      // row's hash — the same hash the snapshot uses — against the ack: equal
      // means the echo, keep it; different means real remote content, drop it.
      const acked = ackedUpsertHashes.get(entityId);
      if (acked !== undefined) {
        const now = adapterGetLocalEntity(mirror, entityId);
        if (now == null || hashEntity(now) !== acked) ackedUpsertHashes.delete(entityId);
      }
    },
    applyRemoteDelete: (entityId) => {
      // TEMP diagnostic (gated): a remote DELETE row for a row we still hold live
      // is the "deleted" half of the ping-pong — it proves the delete came from
      // the vault log (a peer's soft-delete), not from local state loss.
      if (debugPushEnabled()) console.log('[pull] DELETE', entityId);
      // The vault now holds a delete for this row — remember it so the diff
      // doesn't re-send an identical soft-delete every cycle.
      ackedDeletes.add(entityId);
      ackedUpsertHashes.delete(entityId);
      return adapter.applyRemoteDelete(entityId);
    },
    isInsertOnly: adapter.isInsertOnly,
    getEntityLastModified: adapter.getEntityLastModified,
    onStatusChange: callbacks.onStatusChange,
    onError: callbacks.onError,
  });

  // ── Stranded-pull-cursor recovery (process death mid-cycle) ───────────────
  // The catch in dbSyncCycle rewinds the pull cursor whenever a cycle fails,
  // because our applyRemoteEntity writes into a per-cycle mirror that the catch
  // discards. That covers a THROW. It cannot cover the process being killed:
  // no catch runs, so @glance-apps/sync's per-page cursor stays advanced past
  // pages whose rows only ever reached the discarded mirror, and those rows sit
  // below the cursor forever — never re-listed by an incremental pull, and
  // invisible to the glitch heal (which only re-fetches rows that were in the
  // snapshot and vanished; these were never in either).
  //
  // Android is where this actually bites: it kills app processes on backgrounding
  // and under memory pressure, mid-network-callback, which desktop and Electron
  // do not. The symptom is a device permanently missing a handful of rows while
  // every LATER change syncs normally, because the cursor keeps advancing and
  // only the stranded window is unreachable.
  //
  // A mark left behind means the last cycle neither committed nor rolled back.
  // Rewinding to it costs one re-pull of rows this device already has, which is
  // idempotent (entity-grain LWW), so a spurious rewind is harmless — the
  // asymmetry is deliberate, since the failure it prevents is permanent.
  const recoverStrandedPullCursor = () => {
    let raw;
    try { raw = localStorage.getItem(PULL_MARK_KEY); } catch { return; }
    if (raw == null) return;
    clearPullMark();
    const marked = Number(raw);
    // Only ever REWIND. A corrupt or forward mark must never move the cursor up:
    // that would skip rows outright, which is the very loss this guards against.
    if (!Number.isFinite(marked) || marked < 0) return;
    let current;
    try { current = engine.getHighWaterMark(); } catch { return; }
    if (!(marked < current)) return;
    console.warn(
      `[pull] GUARD: last cycle neither committed nor rolled back (process killed mid-cycle?) — ` +
      `rewinding pull cursor ${current} → ${marked} so its pages are re-listed.`
    );
    try { engine.setHighWaterMark(marked); } catch { /* storage unavailable */ }
  };
  recoverStrandedPullCursor();

  // In-flight guard so a debounced push never overlaps a cadence-triggered cycle.
  let syncing = false;
  // When the cycle in flight started, and a promise that settles when it ends:
  // a caller that must know the vault is current (the launcher's REFRESH) joins
  // the cycle in flight through waitForCycle instead of taking the guard's
  // silent return for a completed cycle.
  let cycleStartedAt = 0;
  let cycleSettled = null;
  let settleCycle = () => {};

  // CYCLE-RATE BRAKE (finding (e), PR #1449 repro): a failed cycle — above all a
  // rate-limited one — must not be immediately eligible for the next trigger
  // (interval / debounced push / SSE nudge), or a throttled client retries as
  // fast as it is triggered and feeds the limiter rejecting it. Gated at the top
  // of dbSyncCycle; a gated cycle performs NO network traffic. Injectable for
  // tests via callbacks.cycleBreaker.
  const breaker = callbacks.cycleBreaker || createSyncCycleBreaker();
  // Log once per imposed cooldown, not once per rejected trigger.
  let throttleAnnounced = false;

  // DEFERRED RETRY — a trigger that arrives during a cooldown must not be
  // LOST, only delayed. Without this, a gated SSE nudge was consumed and
  // dropped (the drain wrapper ignores the return value and the nudge
  // coalescer's seq cursor has already advanced), so a peer edit whose nudge
  // landed inside even a single isolated cooldown waited for the next
  // trigger — worst case the 5-minute poll. Instead, the first gated trigger
  // arms ONE one-shot timer for the cooldown's expiry; further gated triggers
  // coalesce into it (no queue). When it fires it simply calls dbSyncCycle
  // again: if the cooldown was extended meanwhile it re-arms through the same
  // gate, and if the cycle runs and fails, that failure goes through the
  // normal breaker.onFailure path — so storm damping is unchanged (still at
  // most one attempted cycle per cooldown window, with escalating windows).
  // A cycle that COMPLETES cancels any pending retry: its pull already served
  // whatever the gated trigger was announcing, so firing afterwards would be
  // a pointless extra cycle. Timer fns are injectable for deterministic tests.
  const retrySetTimeout = callbacks.retryTimers?.setTimeoutFn || ((fn, ms) => setTimeout(fn, ms));
  const retryClearTimeout = callbacks.retryTimers?.clearTimeoutFn || ((h) => clearTimeout(h));
  // Small pad past the nominal expiry so the retry lands after the gate opens
  // rather than a tick before it (in which case it just re-arms — harmless,
  // but one wasted hop).
  const RETRY_PAD_MS = 250;
  let pendingRetryTimer = null;
  let disposed = false;
  const cancelPendingRetry = () => {
    if (pendingRetryTimer != null) {
      retryClearTimeout(pendingRetryTimer);
      pendingRetryTimer = null;
    }
  };
  const armDeferredRetry = (waitMs) => {
    if (pendingRetryTimer != null) return; // coalesce: one pending retry, never a queue
    // The callback's returned promise is ignored by a real setTimeout but lets
    // an injected test timer await the deferred cycle deterministically.
    pendingRetryTimer = retrySetTimeout(() => {
      pendingRetryTimer = null;
      if (disposed) return undefined; // engine torn down while the timer was in flight
      return dbSyncCycle().catch(() => { /* surfaced via the engine onError */ });
    }, Math.max(0, waitMs) + RETRY_PAD_MS);
  };

  // PUSH CONTENT DEDUP (the self-nudge fuel cut, same finding): what the vault
  // last acknowledged from us, per entityId — upserts as their pushed content
  // hash, deletes as membership. The snapshot diff consults these so a row
  // whose current content the vault already holds (or whose delete it already
  // holds) is never re-marked dirty by a STALE baseline: pushDirtyRows re-sends
  // dirty rows verbatim, and each re-send advances the account seq → SSE nudge
  // → next cycle — the write half of the ~1/s loop. A WITHHELD snapshot (the
  // glitch-heal path deliberately freezes the baseline) is exactly such a stale
  // baseline, so without this map every cycle re-wrote every since-changed row.
  // In-memory by design: after a restart the first push is at most one
  // idempotent re-send, and persisting acks would risk suppressing a push the
  // vault never actually kept. Entries are invalidated whenever a pull applies
  // remote content for the row (see applyRemoteEntity/applyRemoteDelete above).
  const ackedUpsertHashes = new Map();
  const ackedDeletes = new Set();

  // Re-fetch glitch-skipped rows by id and re-inject them into the mirror (see
  // the call site in dbSyncCycle for the full rationale). Uses the vault's
  // single-row GET — the same surface the engine's quarantine self-heal uses —
  // and the package's decryptEntity, which reads the SAME per-account root key
  // the engine's own pull just used (module-level key state in dbCrypto), so a
  // row that pulled fine will heal fine. Resolution outcomes per entityId:
  //   • row fetched + decrypted → re-injected into the mirror (recovered)
  //   • row absent/deleted at the vault → nothing to recover; the local absence
  //     matches the vault (convergence, not divergence) → resolved
  //   • no row-get on this client / fetch or decrypt failed → UNRESOLVED,
  //     returned to the caller (which withholds the snapshot and retries next
  //     cycle).
  //
  // LOAD DISCIPLINE: the heal is one HTTP GET per row, so a large skip set is a
  // request storm. Observed in the field: ~213 per-row GETs per cycle (fresh
  // device, legacy baseline rows) tripped the vault's rate limiter, whose 429s
  // then failed part of the heal → snapshot withheld → the storm repeated at
  // full size every cycle. Two brakes: a per-cycle cap (the remainder stays
  // unresolved and retries next cycle — the withheld snapshot makes that safe
  // and automatic), and a hard bail on the first 429 (every further row-get
  // this cycle is doomed and only feeds the limiter).
  const HEAL_MAX_PER_CYCLE = 40;
  const healGlitchSkips = async (skippedIds) => {
    const unresolved = [];
    const recovered = [];
    let rateLimited = false;
    const canGetRow = typeof engine.vault?.getRow === 'function';
    const toHeal = skippedIds.slice(0, HEAL_MAX_PER_CYCLE);
    if (skippedIds.length > HEAL_MAX_PER_CYCLE) {
      const deferred = skippedIds.slice(HEAL_MAX_PER_CYCLE);
      unresolved.push(...deferred);
      console.warn(
        `[push] GUARD: glitch-skip recovery capped at ${HEAL_MAX_PER_CYCLE} row-get(s) this cycle — ` +
        `${deferred.length} deferred (snapshot withheld; they retry next cycle).`
      );
    }
    for (let i = 0; i < toHeal.length; i++) {
      const entityId = toHeal[i];
      // Already back in the mirror — the pull happened to re-list the row (e.g.
      // its seq sat above our cursor after all). Nothing to fetch.
      if (adapterGetLocalEntity(mirror, entityId) != null) continue;
      if (!canGetRow) { unresolved.push(entityId); continue; }
      try {
        const row = await engine.vault.getRow(APP_ID, entityId, cfg.accountId);
        if (row == null || row.deleted || !row.envelope) continue; // vault agrees it's gone
        const entity = await decryptEntity(row.envelope, entityId);
        // Plain insert (the row is absent from the mirror by definition). Any
        // enrichment re-push ids are ignored: the vault already holds this row,
        // and the snapshot diff re-pushes any divergence next cycle anyway.
        adapterApplyRemoteEntity(mirror, entity);
        recovered.push(entityId);
      } catch (err) {
        unresolved.push(entityId); // transient failure — retry next cycle
        if (isRateLimitedError(err)) {
          rateLimited = true;
          const rest = toHeal.slice(i + 1);
          unresolved.push(...rest);
          console.warn(
            `[push] GUARD: vault rate-limited (429) during glitch-skip recovery — ` +
            `aborted the remaining ${rest.length} row-get(s) this cycle (snapshot withheld; retried next cycle).`
          );
          break;
        }
      }
    }
    if (recovered.length) {
      console.warn(
        `[push] GUARD: recovered ${recovered.length} row(s) from the vault after a local-state vanish ` +
        `(re-fetched by id and re-committed). Ids:`,
        recovered.slice(0, 25), recovered.length > 25 ? `(+${recovered.length - 25} more)` : ''
      );
    }
    return { unresolved, rateLimited };
  };

  // dayGLANCE wraps the engine's push/pull steps in its own cycle so it can
  // (1) seed the dirty set by diffing app state into the mirror, (2) commit the
  // merged mirror back to React/localStorage ONLY on success, and (3) run
  // cross-list reconcile + snapshot. This wrapper is required regardless of the
  // package version — it is the bridge between the engine and dayGLANCE's
  // non-Dexie state, not a transport workaround.
  //
  // Cycle ORDER is pull-then-push, and the ordering is LOAD-BEARING — though not
  // for the cursor: as of @glance-apps/sync 1.4.0 the engine split the cursor so
  // a push never advances the pull cursor (getHighWaterMark is pull-only;
  // getPushAck tracks push idempotency). What pull-first actually protects is
  // the HWM=0 full-seed gate below, which re-fires every cycle until a pull
  // succeeds. Because the pull runs BEFORE the push inside the SAME try, a
  // failing pull throws past the push: a cycle that cannot advance HWM also
  // cannot write or nudge. Reorder to push-first, move the push out of this try,
  // or catch a pull failure and continue, and every cycle would push → advance
  // the account seq → SSE nudge (wired to drainSync, i.e. this exact wrapper) →
  // re-seed → push again: a silent full-dataset re-upload loop that only a
  // successful pull ends. Backoff is no brake here — the loop is made of
  // SUCCESSFUL pushes; the failing pull is what pins HWM at 0. Pull-first also
  // buys marginal freshness (a bundle superset and any cross-list reconcile
  // flush in the SAME cycle instead of the next one), and we compose the cycle
  // from pullRemoteChanges/pushDirtyRows anyway to get commit-only-on-success
  // (the engine's own dbSyncCycle swallows errors, which would let a failed
  // cycle commit a partial mirror).
  const dbSyncCycle = () => timeAsync('vault sync cycle', dbSyncCycleInner);
  const dbSyncCycleInner = async () => {
    if (disposed) return;
    if (typeof callbacks.getData !== 'function') return;
    // Not a completed cycle, and says so: `skipped` on a result is a row count.
    if (syncing) return { cycleSkipped: 'in-flight', since: cycleStartedAt };
    // Failure/429 cooldown gate — see the breaker note above. A gated cycle
    // performs no network traffic and no status churn, but the TRIGGER is not
    // lost: it arms (or coalesces into) the deferred retry, which re-runs the
    // cycle at cooldown expiry. See armDeferredRetry above.
    const gate = breaker.beforeCycle();
    if (!gate.allowed) {
      armDeferredRetry(gate.waitMs);
      if (!throttleAnnounced) {
        throttleAnnounced = true;
        console.warn(
          `[sync] BRAKE: cycle skipped — backing off after ${gate.reason} ` +
          `(deferred retry armed for ~${Math.ceil(gate.waitMs / 1000)}s).`
        );
      }
      return { applied: 0, skipped: 0, skippedEntityIds: [], throttled: true, retryInMs: gate.waitMs, retryPending: true };
    }
    syncing = true;
    cycleStartedAt = Date.now();
    cycleSettled = new Promise((resolve) => { settleCycle = resolve; });
    callbacks.onError?.(null, null);
    // Pull-cursor value as of cycle start, for the rollback in the catch
    // below. Captured under the in-flight guard, so nothing else can move the
    // cursor between here and the rollback.
    const preCycleHwm = engine.getHighWaterMark();
    // Persist it too, synchronously, BEFORE anything can advance the cursor. The
    // in-memory `preCycleHwm` serves the catch below; this serves the case no
    // catch can (recoverStrandedPullCursor). Cleared on both exits, so it is only
    // ever left behind by a death between here and one of them.
    writePullMark(preCycleHwm);
    try {
      mirror = timeSync('vault: read app state', () => clone(callbacks.getData()) || {});

      // Seed the dirty set: full snapshot on first-ever sync, else the diff.
      const pushDbg = debugPushEnabled();
      // TEMP diagnostic (gated): log what getData() actually handed us this cycle.
      // A collection that momentarily drops to 0 (then refills next cycle) is the
      // "deleted → new" churn seen from the source side — it distinguishes a real
      // state wipe (count goes 0) from a remote delete-row (count stays, [pull]
      // DELETE fires instead).
      // Capture the seed-time payload counts, but DON'T log yet — only an ACTIVE
      // cycle (wrote / deleted / pulled / had dirty rows) prints its summary, so a
      // converged fleet's every-tick no-op cycles stay silent even with the flag on.
      let pushCountsLine = null;
      if (pushDbg) {
        const cnt = (k) => Array.isArray(mirror[k]) ? mirror[k].length
          : (mirror[k] && typeof mirror[k] === 'object' ? Object.keys(mirror[k]).length : 0);
        pushCountsLine = `[push] getData counts → tasks:${cnt('tasks')} unscheduled:${cnt('unscheduledTasks')} gtdFrames:${cnt('gtdFrames')} dailyNotes:${cnt('dailyNotes')} goals:${cnt('goals')} projects:${cnt('projects')}`;
      }
      const dbgChanges = pushDbg ? [] : null; // [{ id, kind, diff:[] }]
      // entityId → hash of the state as of cycle START. Reused three ways: the
      // dirty diff below, the mid-cycle-edit detection in the commit merge, and
      // (via the HWM=0 branch) the full seed.
      const baseHashes = timeSync('vault: hash rows', () => shredHashes(mirror));
      // Snapshot entries of a collection kind the payload OMITS (its key is
      // undefined, not []): unknown this cycle, not empty. The diff carries
      // them forward untouched and the saved snapshot keeps them, so a device
      // whose JOBO ledger has not finished its strict read does not propose
      // (and the guard does not have to skip and re-fetch) every ledger row as
      // a vanish-delete on launch. See carryAbsentCollections in dbAdapter.js.
      let carriedHashes = {};
      // Kinds to read again from the start (requestVaultRepull). A kind this
      // cycle's payload omits waits: its pulled rows would not be applied.
      const repull = readRepull(storageKeyPrefix).filter((kind) => mirror[kind] !== undefined);
      const neverPulled = preCycleHwm === 0;
      if (repull.length && !neverPulled) engine.setHighWaterMark(0);
      // Bug-2 state: glitch-suspect vanish-deletes the guard skipped this cycle.
      let glitchSkipped = [];
      // Deletes the diff actually marked dirty this cycle (with the guard's
      // classification), for the post-pull polarity reassert below.
      let propagatedDeletes = [];
      // FULL-SEED GATE — re-fires EVERY cycle while HWM is 0, not just once:
      // HWM advances only when a pull succeeds and lists something. Safe solely
      // because this cycle pulls before it pushes inside one try (catch at the
      // bottom of dbSyncCycle): a failing pull throws past the push, so a
      // stuck-at-0 cycle writes nothing and emits no nudge. If a push ever ran
      // with HWM still 0, each one would advance the account seq → SSE nudge →
      // drainSync → re-seed → push again, re-uploading the full local dataset
      // until a pull finally succeeded. See the cycle-order note in the wrapper
      // header above.
      // Asked of the cursor as it was before a repull rewound it: that cycle has
      // a baseline, and diffs against it as usual.
      if (neverPulled) {
        for (const id of Object.keys(baseHashes)) engine.markDirty(id);
        if (pushDbg) console.log('[push] initial full-seed cycle (HWM=0) — every row dirty');
      } else {
        const prev = await loadSnapshot();
        carriedHashes = carryAbsentCollections(prev, mirror);
        // The cycle-start hashes plus the carried entries: a carried row hashes
        // equal to its snapshot entry, so it is neither dirty nor a delete
        // candidate. baseHashes itself stays the live state as of cycle start
        // (the commit merge below compares live-now against it).
        const cur = { ...baseHashes, ...carriedHashes };
        for (const [id, h] of Object.entries(cur)) {
          if (prev[id] === h) continue;
          // The vault already holds exactly this content for this row (acked on
          // a previous push) — the diff only sees it because the baseline is
          // stale (typically a WITHHELD snapshot). Re-sending it would be a
          // no-op write that still advances the account seq → SSE nudge → next
          // cycle: the self-nudge loop's fuel. Skip it.
          if (ackedUpsertHashes.get(id) === h) continue;
          engine.markDirty(id);
          if (dbgChanges) {
            let a, b;
            try { a = prev[id] === undefined ? undefined : JSON.parse(prev[id]); } catch { a = undefined; }
            try { b = JSON.parse(h); } catch { b = undefined; }
            dbgChanges.push({ id, kind: prev[id] === undefined ? 'new' : 'changed', diff: debugDiffLeaves(a, b) });
          }
        }
        // Deletes: an entity in the last snapshot but absent from getData(). Guard
        // against a transient in-memory shrink (a bad merge / load-save race) being
        // broadcast as permanent fleet-wide deletion — a real delete leaves a
        // tombstone or moves the id to another list; a bare vanish with neither is a
        // suspected glitch and is kept, not deleted. See snapshotDeleteGuard.js.
        const wantDelete = [];
        for (const id of Object.keys(prev)) {
          if (id in cur) continue;
          wantDelete.push(id);
        }
        // The deletion candidates' last-known copies live in the SNAPSHOT (prev):
        // each value is hashEntity(entity) = JSON.stringify of the wrapped entity,
        // so parsing it back recovers the copy being deleted — letting the guard
        // compare its lastModified against the tombstone (stale-tombstone rule).
        // wantDelete is a small set, so the parse cost is negligible.
        const getPrevEntity = (eid) => {
          const h = prev[eid];
          if (typeof h !== 'string') return null;
          try { return JSON.parse(h); } catch { return null; }
        };
        const { propagate, skipped, excluded, reasons, successorTombstoned } = partitionSnapshotDeletes(
          wantDelete, cur, mirror, getPrevEntity,
          // Baseline-release classification: a baseline row whose last-known copy
          // can NEVER reappear in getData() is neither a delete nor a glitch, and
          // healing it every cycle is the churn loop this closes. Causes, each
          // with its own reason string (payloadExclusions.js):
          //   'payload-excluded'        — a class buildSyncPayload structurally
          //     excludes (native / non-synced imports); the payload's own rule.
          //   'completed' / 'sync-horizon' — a task the file tier's zombie-drop
          //     keeps out of getData() (completed & aged, or older than the sync
          //     horizon), invisibly to the vault. The horizon is the SAME 60-day
          //     tombstoneCutoff the file-tier merge uses as tombstonePrunedBefore.
          (eid) => {
            const ent = getPrevEntity(eid);
            if (isPayloadExcludedEntity(ent, {
              multiUserEnabled: callbacks.isMultiUserEnabled?.() === true,
            })) return 'payload-excluded';
            return agedOutReleaseReason(ent, {
              horizonMs: tombstoneCutoff().getTime(),
              // Local midnight: a todayRoutines chip last touched before it is
              // a prior-day chip the rollover cleared by design ('routine-
              // rollover'), not a glitch to heal.
              dayStartMs: new Date().setHours(0, 0, 0, 0),
            });
          },
        );
        glitchSkipped = skipped;
        // RETIREMENT-HEAL BREAKER (fix 4 of the 2026-08-31 war commission): a
        // skipped row whose retirement successor is tombstoned-not-live is the
        // retire/tombstone oscillation signature — healing it back every cycle
        // is one half of a cross-device feedback loop that Phase 7's trigger
        // speed turned from "slow self-correction" into a ~1.5s war. The
        // breaker allows the first two heals in its window (a genuine
        // transient still recovers) and LATCHES on the third: the id is
        // removed from this cycle's heal set, so it is neither re-fetched nor
        // re-pushed, and — because it is then absent from the mirror — the
        // saved snapshot releases it from the diff baseline, ending this
        // device's participation in the loop. The vault row is untouched.
        if (successorTombstoned.length) {
          const latched = new Set();
          for (const { entityId, successor } of successorTombstoned) {
            if (shouldSuppressRetirementHeal(entityId, successor)) latched.add(entityId);
          }
          if (latched.size) glitchSkipped = glitchSkipped.filter((eid) => !latched.has(eid));
        }
        if (excluded.length) {
          // Released from the baseline, not deleted and not healed: the rows stay
          // untouched in the vault; the next SAVED snapshot (hashed from the
          // mirror, which never contains them) simply stops tracking them. Info-
          // level on purpose — this is a one-time convergence, not a problem.
          const counts = { 'payload-excluded': 0, completed: 0, 'sync-horizon': 0, 'routine-rollover': 0 };
          for (const eid of excluded) {
            if (reasons[eid] in counts) counts[reasons[eid]]++;
          }
          const breakdown = [
            counts['payload-excluded'] ? `${counts['payload-excluded']} payload-excluded (native / non-synced imports)` : '',
            counts.completed ? `${counts.completed} completed (aged out of the working set)` : '',
            counts['sync-horizon'] ? `${counts['sync-horizon']} sync-horizon (older than the file-tier zombie-drop fence)` : '',
            counts['routine-rollover'] ? `${counts['routine-rollover']} routine-rollover (prior-day chips the midnight rollover cleared)` : '',
          ].filter(Boolean).join(', ');
          console.info(
            `[push] baseline: released ${excluded.length} row(s) — ${breakdown}. ` +
            `Not deletes, not glitches; nothing was fetched or removed from the vault. Ids:`,
            excluded.slice(0, 10).map((id) => `${id} (${reasons[id]})`),
            excluded.length > 10 ? `(+${excluded.length - 10} more)` : ''
          );
        }
        for (const id of propagate) {
          // Same no-op-write skip as the upsert diff above: a delete the vault
          // already acknowledged (or that arrived FROM the vault) re-fires from
          // a stale baseline every cycle, and each re-send is a seq-advancing
          // write. If the row ever comes back at the vault, the pull applies it
          // live (invalidating this entry) before any delete could be wanted.
          if (ackedDeletes.has(id)) continue;
          // DELETE-PROPAGATION STREAK LATCH (retirementHealBreaker.js — the
          // 2026-08-31 war's propagate-arm wall): a delete leaves the baseline
          // after one propagation, so the same id propagating a 4th time in
          // 10 wall-clock minutes means the row keeps being resurrected
          // between cycles — churn hits this wall regardless of which
          // classification it rides ('retired'/'tombstoned' in the observed
          // war), where the heal breaker above only covers the skipped arm.
          // CHECK only here (audit fix H2): the streak hit is recorded after
          // the push ACKS, below — a failed cycle's retries never count.
          if (isDeletePropagationLatched(id)) continue;
          engine.markDirty(id); // deletes
          propagatedDeletes.push({ entityId: id, reason: reasons[id] });
          if (dbgChanges) dbgChanges.push({ id, kind: 'deleted', diff: [] });
        }
        // Diagnostic: name WHY each delete is being propagated (tombstoned = real
        // deletion; cross-list = the id survives under another kind). Catches a
        // bare-delete this device emits and its cause. Gated on dayglance-debug-push.
        if (debugPushEnabled() && propagate.length) {
          console.warn('[push] propagating delete(s):', propagate.map((id) => `${id} (${reasons[id]})`));
        }
        if (skipped.length) {
          console.warn(
            `[push] GUARD: skipped ${skipped.length} vanish-delete(s) — ` +
            `suspected local-state glitch, rows kept (would-be fleet-wide deletion). ` +
            // 'glitch' = un-tombstoned vanish; 'stale-tombstone' = tombstoned, but the
            // deleted copy is newer than its lingering tombstone (revived entity).
            `Ids:`, skipped.slice(0, 25).map((id) => `${id} (${reasons[id]})`),
            skipped.length > 25 ? `(+${skipped.length - 25} more)` : ''
          );
        }
      }

      callbacks.onStatusChange?.('downloading');
      // LOAD-BEARING ORDER: this pull must stay ahead of pushDirtyRows, in the
      // same try, with its failure left to throw — it is what keeps the HWM=0
      // seed gate above from turning into a push/nudge/re-seed loop.
      let pull;
      try {
        pull = await engine.pullRemoteChanges();   // merge remote into mirror first
      } catch (err) {
        // ── 2.0.0 PER-HALF SUPPRESSION, pull half ─────────────────────────
        // SYNC_SUPPRESSED is the package's OWN gate declining the call
        // BEFORE any network (its 4a backoff/quota windows) — a pause, not
        // a failure. Nothing ran: no rows applied, no cursor moved, so
        // there is nothing to roll back and no strike to record — feeding
        // this to breaker.onFailure would stack dayGLANCE's cooldown on
        // top of the window that produced it, two brakes compounding from
        // one cause. The TRIGGER is preserved by aligning the deferred
        // retry to the window's own retryAt (the package changelog's
        // guidance): a gated SSE nudge lands when the window lifts, not at
        // the next poll. The early return also aborts the push — the
        // pull-first-abort ordering the seed gate depends on is untouched.
        // Real failures fall through to the outer catch (rollback +
        // strike), unchanged.
        if (!isSuppressedError(err)) throw err;
        armDeferredRetry(Math.max(1000, err.retryInMs ?? 1000));
        callbacks.onStatusChange?.('idle');
        // Only a repull had moved the cursor, and it did not run either.
        if (repull.length) engine.setHighWaterMark(preCycleHwm);
        // Nothing ran and the cursor did not move, so the mark equals the live
        // cursor and the startup recovery would no-op on it anyway. Cleared for
        // hygiene, so a mark left in storage always means a real death.
        clearPullMark();
        return {
          applied: 0, skipped: 0, skippedEntityIds: [],
          suppressed: true, direction: 'pull', reason: err.reason, retryInMs: err.retryInMs, retryPending: true,
        };
      }
      // The engine's onRowsSkipped fires from its own dbSyncCycle, which we
      // bypass — so surface undecryptable-row skips from the pull result here.
      if (pull && pull.skipped > 0) callbacks.onRowsSkipped?.(pull.skipped, pull.skippedEntityIds || []);
      // Glitch-skip RECOVERY: a skipped (glitch-suspect) vanish-delete names a
      // row that is missing from local state but still live in the vault, and
      // whose seq sits BELOW the pull cursor (this device consumed it long ago)
      // — an incremental pull will NEVER re-list it. Without recovery a
      // PERSISTENT local shrink leaves this device permanently missing rows the
      // rest of the fleet still has. Re-fetch each such row by id (the same
      // row-get API the engine's quarantine self-heal uses) and re-inject it
      // into the mirror, so the commit below restores it to live state. Runs
      // BEFORE reconcile/prune/snapshot so the healed rows flow through the
      // rest of the cycle like any pulled row. Ids that could NOT be resolved
      // (no row-get on this client, network error, undecryptable) poison the
      // snapshot save below.
      let glitchUnresolved = [];
      let healRateLimited = false;
      if (glitchSkipped.length) {
        const heal = await healGlitchSkips(glitchSkipped);
        healRateLimited = heal.rateLimited;
        // GLITCH-HEAL LATCH (audit fix M6; sync/glitchHealLatch.js): an id
        // unresolved on enough attempts over enough wall-clock time is
        // released from the unresolved set, so a persistently unhealable row
        // cannot withhold the snapshot forever. Resolved ids end their streak.
        const unresolvedSet = new Set(heal.unresolved);
        for (const eid of glitchSkipped) if (!unresolvedSet.has(eid)) clearGlitchUnresolved(eid);
        const nowMs = Date.now();
        glitchUnresolved = heal.unresolved.filter((eid) => !noteGlitchUnresolved(eid, nowMs));
      }
      // THE POLARITY REASSERT (2026-08-31 war — the engine upsert-flip; full
      // argument on reassertPropagatedDeletes): the push decides upsert-vs-
      // delete by mirror PRESENCE at push time, and the pull above runs
      // between the diff that authorized these deletes and that push — so a
      // pulled row (above all this device's own echo, re-listed because a
      // push never advances the pull cursor) re-supplies the mirror and
      // silently flips a blessed delete into an upsert: "written:2 deleted:0"
      // on a delete-only dirty set, the war's resurrection primitive. Weigh
      // each resupplied copy against the evidence that authorized its delete
      // (post-pull bundles, so a peer's fresher state counts): the delete
      // still stands → EVICT the copy from the mirror so the push keeps
      // delete polarity; a copy genuinely newer than its tombstone (or a
      // vanished successor) → the flip is correct newest-write-wins, accept.
      if (propagatedDeletes.length) {
        const { evict, accepted } = reassertPropagatedDeletes(
          propagatedDeletes, mirror, (eid) => adapterGetLocalEntity(mirror, eid));
        if (evict.length) {
          for (const { entityId } of evict) adapterApplyRemoteDelete(mirror, entityId);
          console.warn(
            '[push] polarity reassert: evicted', evict.length,
            'pull-resupplied cop(ies) of blessed delete(s) so the push stays a delete (upsert-flip guard):',
            evict.slice(0, 10).map(({ entityId, reason }) => `${entityId} (${reason})`),
            evict.length > 10 ? `(+${evict.length - 10} more)` : '');
        }
        // An ACCEPTED flip is a legitimate revival — its delete polarity was
        // deliberately dropped, so it must not count toward the propagation
        // streak below (audit fix H2: only deletes that actually push count).
        if (accepted.length) {
          const acceptedIds = new Set(accepted.map(({ entityId }) => entityId));
          propagatedDeletes = propagatedDeletes.filter(({ entityId }) => !acceptedIds.has(entityId));
        }
      }
      reconcileCrossList(
        mirror,
        (id) => engine.markDirty(id),
        // Diagnostic: log every cross-list collision in the MERGED MIRROR (the
        // shared vault state), so a bare-delete war driven by a peer's stale
        // second-kind copy (e.g. a lingering recycleBin row) is visible on THIS
        // device even though the peer emits the delete. Gated on dayglance-debug-push.
        debugPushEnabled()
          ? (c) => console.warn(`[reconcile] cross-list collision ${c.id} → keep ${c.winner}, delete [${c.losers.join(', ')}] |`, c.kinds)
          : undefined,
        // WAR GUARD (#1455): the same id reconcile-deleted 3× in 10min is a
        // delete/resupply war, not a resolution — suppress and brake below.
        shouldSuppressReconcileDelete,
      );
      // Age tombstones out at the fixed 60-day window (packages/dayglance-vault/src/tombstoneRetention.js).
      // The vault bundle merge is grow-only (dbAdapter unionNewerIso), so a pull
      // re-adds every tombstone a peer still holds; without this the mirror would
      // never shed old tombstones and would disagree with the file-tier merge
      // (which prunes at 60 days), leaving the singleton row oscillating pruned↔
      // restored → push → seq advance → SSE self-nudge loop. Pruning HERE — after
      // pull/reconcile, before the push+snapshot save — means the pushed bundle,
      // the saved snapshot, and the committed state all carry the same pruned set,
      // so an unchanged cycle stays clean. The cutoff is day-floored, so the pruned
      // set only shifts once per day (one push), never every cycle. Local-only GC:
      // an entry we drop but a peer keeps is simply re-dropped next cycle, no churn.
      pruneAllTombstones(mirror, tombstoneCutoff());
      callbacks.onStatusChange?.('uploading');
      // TEMP diagnostic: capture the COMPLETE dirty set (snapshot-diff + pull
      // re-push + cross-list reconcile) right before the push, then report what
      // vault.batch actually wrote — so we can see if the client writes every
      // cycle and which exact row/field is moving. Gated on dayglance-debug-push.
      // Captured unconditionally (not just for the debug log): these are the
      // rows the push below sends, and on success their pushed content becomes
      // the acked-hash baseline for the no-op re-push skip in the diff.
      const dirtyBeforePush = typeof engine.getDirtySet === 'function' ? engine.getDirtySet() : null;
      let pushRes = null;
      let pushSuppressedRetryInMs = null;
      try {
        pushRes = await engine.pushDirtyRows();        // push merged superset + local changes
      } catch (err) {
        // ── 2.0.0 PER-HALF SUPPRESSION, push half ─────────────────────────
        // THE CASE THE BLANKET SHAPE WOULD HAVE BROKEN (ruling 1): the pull
        // above SUCCEEDED, and under 'end-of-pull' the package persisted the
        // pull cursor at the end of pullRemoteChanges — so an abort here
        // that skipped the rollback would discard the mirror with the
        // cursor already past its rows: the permanent-loss window the
        // rollback exists for. A suppressed push is therefore a SKIPPED
        // push, mirroring the package cycle's own pushSkipped: the pulled
        // mirror is good data, and committing it below is exactly what
        // makes the pull's cursor advance honest. Nothing was acked, so
        // the acked-hash recording below is skipped and the persisted
        // dirty set is untouched — the rows push when the window lifts,
        // via the deferred retry armed to the window's retryAt at the end
        // of the cycle. No strike: the package already owns this pause.
        if (!isSuppressedError(err)) throw err;
        pushSuppressedRetryInMs = Math.max(1000, err.retryInMs ?? 1000);
      }
      // DELETE-PROPAGATION STREAK, recorded ON ACK (audit fix H2 — see the
      // breaker's COUNT ON ACK note): a propagation counts only once its
      // delete actually reached the vault and the push acknowledged. A
      // thrown cycle never gets here; a window-suppressed push leaves
      // pushRes null; reassert-accepted revivals were filtered out above —
      // so offline/failed retries of one genuine delete can never latch it.
      if (pushRes) {
        for (const { entityId, reason } of propagatedDeletes) recordDeletePropagation(entityId, reason);
      }
      // Own-echo damping (#1455, @glance-apps/dayglance-vault's ownWrites.js): a push that WROTE gets a
      // nudge back carrying exactly this maxSeq — record it so the SSE
      // coalescer can suppress our own echo by identity. Only on an actual
      // write: a no-op push returns the stale push-ack, which is not an
      // echo anyone will emit.
      if (pushRes && ((pushRes.written ?? 0) > 0 || (pushRes.deleted ?? 0) > 0)) {
        recordOwnWriteSeq(pushRes.maxSeq);
      }
      if (pushDbg) {
        const wrote = (pushRes?.written ?? 0) + (pushRes?.deleted ?? 0);
        // Only a cycle that actually moved data logs — wrote/deleted to the vault,
        // pulled remote changes, or had a non-empty dirty set. A pure no-op tick
        // (the common case in a converged fleet) stays silent.
        const active = wrote > 0 || (pull?.applied ?? 0) > 0 || (dirtyBeforePush?.length ?? 0) > 0 || (dbgChanges?.length ?? 0) > 0;
        if (active) {
          if (pushCountsLine) console.log(pushCountsLine);
          console.log(`[push] cycle → vault.batch written:${pushRes?.written ?? 0} deleted:${pushRes?.deleted ?? 0} — client ${wrote > 0 ? 'DID' : 'did NOT'} write this cycle`);
          console.log('[push] dirty ids this cycle:', dirtyBeforePush ?? []);
          if (dbgChanges && dbgChanges.length) {
            for (const c of dbgChanges) {
              console.log(`[push]   snapshot-diff ${c.kind} ${c.id}${c.diff.length ? ` — ${c.diff.join('; ')}` : ''}`);
            }
          } else {
            console.log('[push]   dirt came from pull re-push / cross-list reconcile (superset), not a moving payload field');
          }
        }
      }
      // (The device-cursor report moved BELOW the commit — audit low: it
      // reads the live HWM, and a commit-phase throw rolls that HWM back in
      // the catch, so a report made here left the server's lastSeenSeq ahead
      // of what this device had committed; a tombstone GC'd in that gap was
      // never re-pulled. Reporting after the commit keeps the invariant the
      // rollback exists for: the server never believes we consumed more than
      // we kept.)

      // ── MERGE-AWARE COMMIT ─────────────────────────────────────────────────
      // The mirror was cloned from app state at cycle START; any user write made
      // during the async pull/push window above exists only in LIVE state. A
      // plain commitData(mirror) (which applyEngineData applies with replace
      // semantics) would revert those writes — and snapshotting that same mirror
      // made the loss permanent (never dirty, never pushed). So: capture the
      // VAULT-CONSISTENT snapshot first (the mirror exactly as pushed/pulled),
      // then merge mid-cycle live edits into the mirror (commitMerge.js) and
      // commit THAT.
      //
      // WHY THE SNAPSHOT IS THE PRE-MERGE MIRROR — the surviving-edit trace:
      //   cycle N   : task T@t1 everywhere. User edits T→T'@t2 during N's pull.
      //               Commit merge: live T'@t2 vs mirror T@t1 → live wins →
      //               commit contains T'. Snapshot saved = pushed mirror = T@t1.
      //   cycle N+1 : diff live(T'@t2) vs snapshot(T@t1) → hash differs → T is
      //               marked DIRTY → pushed. Snapshot now advances to T'.
      // Snapshotting the post-merge (committed) state instead would put T' in
      // the baseline, so cycle N+1 would see live == snapshot, never mark it
      // dirty, and the surviving edit would sit locally forever without ever
      // reaching the vault. The snapshot therefore always means "the state the
      // vault knows"; any local deviation from it is exactly the dirt to push.
      // (Same trace for a task CREATED mid-cycle: in the commit, absent from the
      // snapshot → 'new' in cycle N+1's diff → pushed. And for a pulled remote
      // change: in the snapshot AND in the commit → clean, no echo re-push.)
      const vaultSnapshot = shredHashes(mirror);
      // The push above was fully acked (a real throw would have skipped
      // this, and a SUPPRESSED push skips it via the guard — nothing was
      // sent, so nothing is acked), so record what the vault now holds for
      // each pushed id: present in the mirror → its pushed content hash
      // (vaultSnapshot is hashed from the exact mirror the push read);
      // absent → an acked soft-delete.
      if (dirtyBeforePush && pushSuppressedRetryInMs === null) {
        for (const id of dirtyBeforePush) {
          if (vaultSnapshot[id] !== undefined) {
            ackedUpsertHashes.set(id, vaultSnapshot[id]);
            ackedDeletes.delete(id);
          } else {
            ackedDeletes.add(id);
            ackedUpsertHashes.delete(id);
          }
        }
      }
      const liveNow = clone(callbacks.getData()) || {};
      const { survivors, honoredDeletes, liveHashes } = mergeMidCycleEdits(mirror, baseHashes, liveNow);
      if (survivors.length || honoredDeletes.length) {
        // An injected mid-cycle row can collide cross-list with a pulled copy of
        // the same id under another kind — dedupe deterministically; the loser
        // is marked dirty so its stale vault row is soft-deleted next push.
        // Same war guard as the pull-side call (audit low): a delete/resupply
        // war whose resupply arrives mid-cycle counts its hits here too —
        // without the seam this site deleted the loser unconditionally every
        // cycle while the guard on the other site never saw a strike.
        reconcileCrossList(
          mirror,
          (id) => engine.markDirty(id),
          debugPushEnabled()
            ? (c) => console.warn(`[reconcile] commit-merge cross-list collision ${c.id} → keep ${c.winner}, delete [${c.losers.join(', ')}] |`, c.kinds)
            : undefined,
          shouldSuppressReconcileDelete,
        );
        if (debugPushEnabled()) {
          console.log('[commit] mid-cycle merge — survivors:', survivors, 'honored deletes:', honoredDeletes);
        }
      }
      // Cheap safety net on top of the merge: when the pull applied nothing and
      // the merged commit is byte-identical to current live state, commitData is
      // a pure no-op replace — skip it entirely (no spurious re-render, and no
      // window at all in which a replace could race a concurrent write).
      const mergedHashes = (survivors.length || honoredDeletes.length) ? shredHashes(mirror) : vaultSnapshot;
      const commitIsNoop = (pull?.applied ?? 0) === 0 && hashMapsEqual(mergedHashes, liveHashes);
      if (!commitIsNoop) timeSync('vault: apply to app', () => callbacks.commitData?.(clone(mirror)));

      // A cycle with UNRESOLVED glitch-skips is poisoned: saving its snapshot
      // would drop the vanished rows from the diff baseline, silencing the guard
      // forever (they sit below the pull HWM, so nothing would ever bring them
      // back). Withholding the snapshot keeps them in the baseline: a TRANSIENT
      // shrink self-heals next cycle (live regains the rows → hashes match the
      // old snapshot → clean), and a PERSISTENT shrink re-triggers the guard +
      // row-get heal next cycle. Withholding is safe for the push side: rows
      // pushed this cycle were acked, so re-diffing them next cycle just re-sends
      // idempotent upserts; propagated DELETES re-propagate only while their
      // tombstone / cross-list fingerprint still holds (they can never enter the
      // skipped/glitch set, so no guard loop) and a repeated soft-delete is
      // idempotent at the vault.
      // The saved snapshot keeps the carried entries of any omitted kind (a
      // row the pull re-listed this cycle is in vaultSnapshot already and
      // wins): "the state the vault knows" still includes rows this device
      // said nothing about. Without this the next cycle, once the ledger has
      // loaded, would re-push every ledger row as 'new'.
      if (glitchUnresolved.length === 0) {
        await saveSnapshot({ ...carriedHashes, ...vaultSnapshot });
      } else {
        console.warn(
          `[push] GUARD: ${glitchUnresolved.length} glitch-suspect row(s) could not be re-fetched from the vault — ` +
          `snapshot withheld this cycle so they stay in the diff baseline and recovery retries next cycle. Ids:`,
          glitchUnresolved.slice(0, 25), glitchUnresolved.length > 25 ? `(+${glitchUnresolved.length - 25} more)` : ''
        );
      }
      if (repull.length) clearRepull(storageKeyPrefix, repull);
      // Device cursor: reported only once the pulled state is committed and
      // the HWM can no longer be rolled back (see the note above the commit).
      await engine.updateDeviceCursor();
      // This cycle COMPLETED (pull ran; push ran or was window-suppressed),
      // so it served whatever any gated trigger was announcing — a
      // still-pending deferred retry would just run a pointless extra
      // cycle. Cancel it — UNLESS the push half is still owed: then keep
      // exactly one retry armed for the package window's expiry, so the
      // untouched dirty set lands when the window lifts rather than at the
      // next poll. (A THROWN cycle skips this, deliberately: its pull may
      // not have finished, and the retry re-arms itself through the gate
      // anyway.)
      if (pushSuppressedRetryInMs !== null) {
        cancelPendingRetry();
        armDeferredRetry(pushSuppressedRetryInMs);
      } else {
        cancelPendingRetry();
      }
      // Breaker bookkeeping: a clean cycle resets the backoff. A cycle that
      // finished but was rate-limited inside the heal still counts as a strike —
      // the vault told us to slow down, and retrying the heal at full trigger
      // cadence is what sustained the observed 429 storm.
      if (healRateLimited) {
        throttleAnnounced = false;
        breaker.onFailure({ status: 429, message: 'rate-limited during glitch-skip recovery' });
      } else if (consumeWarTripped()) {
        // WAR GUARD (#1455): the guard tripped inside an otherwise-SUCCESSFUL
        // cycle — which is the entire failure class: every cycle of a
        // delete/resupply war succeeds, so failure-armed braking never
        // engages on its own. Count the trip as a strike so the next trigger
        // (above all the SSE nudge that a war's own writes generate) meets a
        // cooldown instead of running at trigger speed.
        throttleAnnounced = false;
        breaker.onFailure({ message: 'reconcile war guard tripped (delete/resupply loop)' });
      } else if (consumeRetirementHealTripped()) {
        // Same failure class, same strike: the retirement-heal breaker latched
        // inside a successful cycle (fix 4, retire/tombstone oscillation).
        throttleAnnounced = false;
        breaker.onFailure({ message: 'retirement-heal breaker latched (retire/tombstone oscillation)' });
      } else if (consumeDeletePropagationTripped()) {
        // And the propagate arm of the same class: the delete-propagation
        // latch tripped inside a successful cycle (2026-08-31 war, fix 3).
        throttleAnnounced = false;
        breaker.onFailure({ message: 'delete-propagation latch tripped (resurrection churn)' });
      } else {
        breaker.onSuccess();
      }
      // The first committed pull of the session releases the intent drains
      // (sync/initialPull.js): their guards can now see the fleet's state.
      markInitialPullComplete();
      // The package stamps its last-synced key at the end of ITS dbSyncCycle,
      // which this wrapper bypasses, so engine.getLastSynced() (the settings
      // card, the diagnostics panel) read "never" on every device however
      // well the vault synced (2026-10-06). Same key, same meaning: a cycle
      // that pulled and pushed with nothing failed or suppressed.
      try { localStorage.setItem(`${storageKeyPrefix}-db-sync-last-synced`, new Date().toISOString()); } catch { /* storage unavailable */ }
      callbacks.onStatusChange?.('success');
      // Committed: the cursor now describes state this device actually holds, so
      // the mark has nothing left to protect. Cleared here rather than in a
      // finally, because a finally would also clear it on the paths that return
      // EARLY (throttled, suppressed) without capturing a mark at all.
      clearPullMark();
      return {
        applied: pull?.applied ?? 0, skipped: pull?.skipped ?? 0, skippedEntityIds: pull?.skippedEntityIds ?? [],
        ...(pushSuppressedRetryInMs !== null ? { pushSuppressed: true, retryInMs: pushSuppressedRetryInMs, retryPending: true } : {}),
      };
    } catch (err) {
      // ROLL THE PULL CURSOR BACK to where this cycle started. This looks like
      // it is fighting the package, and it is — deliberately. As of
      // @glance-apps/sync 1.10.0 pullRemoteChanges persists the pull cursor
      // PER PAGE, on the assumption that an applied row is durable the moment
      // applyRemoteEntity returns. That holds for dbSyncCycle consumers
      // (lastGLANCE/lifeGLANCE apply straight into their stores); it does not
      // hold here: our applyRemoteEntity writes into the per-cycle MIRROR,
      // which this catch discards (commit-only-on-success, above). Without the
      // rollback, a pull that fails mid-pagination leaves the cursor advanced
      // past pages whose rows were applied only to the discarded mirror —
      // those rows sit below the cursor forever, are never re-listed by an
      // incremental pull, and are unreachable by the glitch heal (which only
      // re-fetches rows that were in the SNAPSHOT and vanished locally; these
      // were never in either). Demonstrated as permanent row loss in the
      // 1.10.0 survey and pinned by dbPullPagination.test.js.
      //
      // The rollback restores 1.6.1's mid-pagination failure semantics — a
      // failed cycle re-pulls from where it started — and goes one step
      // further: it also rewinds after a pull that SUCCEEDED when a later step
      // (push, heal, commit) threw, because the mirror is discarded then too
      // and 1.6.1 had the same loss window on that path. The invariant is
      // simple: the cursor must never sit ahead of state this device has
      // actually committed. Re-pulling already-applied rows next cycle is
      // idempotent (entity-grain LWW).
      //
      // The trade, written down: dayGLANCE forfeits 1.10.0's per-page
      // convergence benefit (a huge backlog on a flaky connection resuming
      // from the last good page) because it cannot bank it while its commit
      // is all-or-nothing. Making the benefit safe here would need durable
      // per-page commits, which is an architecture change, not a bump.
      try { engine.setHighWaterMark(preCycleHwm); } catch { /* storage unavailable */ }
      // Rolled back here, so the startup recovery has nothing to do. Clearing
      // AFTER the rewind, never before: a death in between leaves the mark, and
      // the recovery redoes the same rewind.
      clearPullMark();
      // Drain the per-cycle trip flags (audit low). A guard or latch that
      // tripped inside THIS cycle is accounted for by the failure strike
      // below; left set, the flag would surface in the NEXT cycle's success
      // path and charge that cycle a war/heal/propagation strike it did not
      // earn (strike misattribution), extending the cooldown for nothing.
      consumeWarTripped();
      consumeRetirementHealTripped();
      consumeDeletePropagationTripped();
      // Failed cycle → impose/extend the cooldown so the next trigger (interval,
      // debounced push, SSE nudge) cannot immediately re-run us against a vault
      // that just rejected us.
      throttleAnnounced = false;
      breaker.onFailure(err);
      const code = cycleErrorCode(err, transportErrors);
      callbacks.onError?.(err?.message || String(err), code);
      callbacks.onStatusChange?.('error');
      return { applied: 0, skipped: 0, skippedEntityIds: [], error: err?.message, code };
    } finally {
      syncing = false;
      cycleSettled = null;
      settleCycle();
    }
  };

  // Resolves true once no cycle is in flight (at once when none is), false if
  // the one in flight is still running after `timeoutMs`. Never rejects.
  const waitForCycle = (timeoutMs) => {
    if (!syncing || !cycleSettled) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
      cycleSettled.then(() => { clearTimeout(timer); resolve(true); });
    });
  };

  return {
    ...engine,
    dbSyncCycle,
    sync: dbSyncCycle,
    waitForCycle,
    // Tear-down for the wrapper's own state: cancels any pending deferred
    // retry and makes every later dbSyncCycle call (including one from a
    // timer that already left the queue) a no-op. Call when the engine is
    // discarded — the App effect cleanup, a transient bootstrap engine — so a
    // stray timer can never fire a cycle against a dead engine.
    dispose() {
      disposed = true;
      cancelPendingRetry();
    },
  };
}

export { APP_ID, CRYPTO_DB_NAME };
