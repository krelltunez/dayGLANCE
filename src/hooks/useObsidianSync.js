import { useEffect, useCallback, useRef } from 'react';
import i18n from 'i18next';
import {
  tryRestoreVaultAccess, getVaultAccess, probeVaultAccess,
  syncObsidianVault, syncObsidianVaultNative,
  writeTaskStateToFile, writeTaskStateNative,
  simpleHash as obsidianSimpleHash,
  deriveBlockId, appIdForBlockId,
  readWikiNote, writeWikiNote, scanVaultNotes,
  vaultHasTasksPlugin, detectTasksPluginNativeAsync,
  readVaultHeartbeat, readVaultHeartbeatNativeAsync,
  OBSIDIAN_IMPORT_WINDOW_DAYS, obsidianWindowCutoffDate,
} from '../obsidian.js';
import {
  isNativeAndroid, isNativeApp,
  nativeGetVaultConfig, nativeGetNote, nativeWriteNote, nativeOpenNote,
  nativeListNotesAsync, nativeSetVaultSettings, nativeSetLaunchOnWrite,
} from '../native.js';
import { effectiveLaunchOnWrite } from '../utils/obsidianLaunchOnWrite.js';
import { validateWikiNoteName } from '../utils/obsidianFilename.js';
import { classifyVaultPaths } from '../utils/vaultPortability.js';
import { mergeObsidianDailyNotes } from '../utils/mergeObsidianDailyNotes.js';
import { mergeObsidianTasks, preserveObsidianAppFields, noteMtimesFromDailyNotes, noteMtimesFromScopedNotes } from '../utils/mergeObsidianTasks.js';
import { createOwnWriteRegistry } from '../utils/obsidianOwnWrites.js';
import { applyLateObservationGate, dropTasksOfSkippedNotes } from '../utils/lateObservationGate.js';
import { detectObsidianDeletions, addObsidianTombstones, commitObsidianTombstones } from '../utils/obsidianDeletions.js';
import { reattachTasksMetadata } from '../utils/obsidianTasksMetadata.js';
import { obsidianHeartbeatState } from '../utils/obsidianHeartbeat.js';
import { vaultPosture, isStreamPosture, isPluginPosture } from '../utils/obsidianVaultPosture.js';
import { isStalePairing } from '../utils/bridgeStatus.js';
import { deriveBridgeFleet } from '../utils/bridgeFleet.js';
import { inboundFailureNotice } from '../utils/bridgeInboundPolicy.js';
import { planNoteLinkUpdates, normalizeNotePath, noteDisplayName, projectByNotePath, projectRefFor, noteLinkOf } from '../utils/obsidianProjectNotes.js';
import {
  readRetiredTaskIds,
  recordRetirements as recordRetirementEntries,
  isTombstonedRemint,
  isLiveCollisionMint,
  placementTokenOwner,
  PLACEMENT_COLLISION_HOLD_MS,
  RETIRED_TASK_IDS_STORAGE_KEY,
  RETIRED_ID_DUAL_WRITE,
  resolveRetirement,
} from '../utils/retiredTaskIds.js';
import { planTaskNoteMigration, planLinkedNoteAppend, planNoteLinkReassert, titleLinksTarget } from '../utils/taskNoteName.js';
import { recordSentNotes } from '../utils/obsidianNotesJournal.js';
import { lineReappendStamp, readLineReappends, writeLineReappends } from '../utils/obsidianLineReappend.js';
import { blockIdWritesEnabled, completionMarkerWritesEnabled } from '../utils/obsidianWritePolicy.js';
import { titleConflictNoticeText } from '../utils/obsidianTitleConflict.js';
import { withCreationFrontmatter } from '../utils/obsidianFrontmatter.js';
import { writebackSnapshotEntry, hasUnwrittenChange } from '../utils/obsidianWritebackSnapshot.js';
import { emitBridgeIntent, flushBridgeOutbox, publishBridgeConfig, publishBridgeCalendarProjection, getBridgePairingMeta, cachedBridgePairingMeta, checkBridgeDelivery, readBridgeDeliveryState } from '../utils/obsidianBridgeStream.js';
import { vaultViewerFor, visibleToViewer, assignVaultViewer, knownTaskIds } from '../utils/obsidianUserScope.js';
import { writebackTargetFor } from '../utils/obsidianWritebackTarget.js';

// PLACEMENT pacing (companion §4.3, project routing): at most this many
// tasks bound, moved or removed per writeback pass. A fresh link fills its
// note over a few passes; a vault-wide burst of line writes is the shape
// that has started wars (the declined-backfill cost record).
const PLACEMENT_PER_PASS = 25;
import { noteTaskId, withScheduledMetadata, withProjectMetadata, noteTextHash, replaceNoteDescription, mergeNoteDescription, normalizeScope } from '@glance-apps/obsidian-format';
import { fetchBridgeObservations, applyBridgeObservations, commitBridgeObservationCursor, pendingBridgeObservations, lastBridgeInboundFailure, readBridgeCopies, fetchReportedNoteDescription, fetchReportedNote, reportedNotesAvailability } from '../utils/obsidianBridgeInbound.js';
import { parseTaskNoteLink, knownTaskNotePaths, taskNoteCandidates, resolveReportedTaskNote, indexedTaskNote, newestTaskNote, newNotesFolderOutsideScope } from '../utils/taskNoteSources.js';
import { resolveIndexedTaskNote } from '../utils/reportedNotePaths.js';
import { reportedNoteIndexForRead, noteCyclePathListing } from '../utils/reportedNoteIndexStore.js';
import { fileNoteDescription, newestNoteDescription, isReportedDescription } from '../utils/linkedNoteDescription.js';
import {
  fetchBridgeActions, planBridgeActions, applyActionsToTasks, applyActionsToRecurring,
  deleteBridgeActions, commitBridgeActionCursor,
} from '../utils/obsidianBridgeActions.js';
import { buildCalendarProjection, calendarProjectionHash, isProjectedCalendarEvent, CALENDAR_PROJECTION_WINDOW_DAYS } from '../utils/obsidianCalendarProjection.js';
import {
  readCalendarProjectionCache, writeCalendarProjectionCache, pruneCalendarProjectionCache,
  absorbCalendarWindow, calendarProjectionInput,
} from '../utils/calendarProjectionCache.js';
import { shiftDateStr } from '@glance-apps/agenda-core';
import { getDeviceId } from '../sync/deviceId.js';
import { dateToString } from '../utils/taskUtils.js';
import { recordBridgeMode, reconcileArchivedBaseline } from '../utils/obsidianBridgeMode.js';
import { restoreBinnedVaultTasks, binRestoreNoticeText } from '../utils/obsidianBinRestore.js';
import {
  inferNoteScopedDeletionCandidates, reconcileNoteScopedDeletions,
  readPendingNoteDeletions, writePendingNoteDeletions, applyPendingContinuityGuard,
  PENDING_NOTE_DELETIONS_KEY,
} from '../utils/obsidianNoteScopedDeletions.js';
import { markMilestone, timeAsync, timeSync } from '../utils/perfTrace.js';

/**
 * Obsidian vault sync — extracted from App.jsx (see "App.jsx — Ongoing
 * Decomposition" in CLAUDE.md), logic moved verbatim.
 *
 * Owns the full sync lifecycle: vault-handle restore + initial sync on mount,
 * re-sync on visibility change, the 5-minute poll, the task-writeback effect
 * (completion/title/schedule changes written back to daily notes), and the
 * iOS vault-settings persistence. Returns the imperative callbacks App.jsx
 * exposes through the sync context: performObsidianSync, loadWikiNote,
 * saveWikiNote, and openInObsidian (plus notifyNativeReady for completeness).
 *
 * State/refs stay owned by useObsidian (obsidianConfig, status, the vault
 * handle and dedup refs) and are passed in, so existing persistence and
 * settings wiring is untouched.
 */
// The one task-write failure message, latched (see the reporters below). It
// names the CONDITION, never the tasks, and is precise about the actual retry
// semantics: there is no background retry queue — a failed write re-attempts
// when the task next changes.
// Vault task scope (companion §6, ruling C): notes withdrawn from the scope,
// path → withdrawal time, so a note re-entering the scope is treated as
// fresh vault evidence for its tasks' revival. Device-local bookkeeping.
const WITHDRAWN_NOTES_KEY = 'day-planner-withdrawn-obsidian-notes';
const readWithdrawnNotes = () => {
  try { const v = JSON.parse(localStorage.getItem(WITHDRAWN_NOTES_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch { return {}; }
};
const writeWithdrawnNotes = (store) => {
  try { localStorage.setItem(WITHDRAWN_NOTES_KEY, JSON.stringify(store)); } catch { /* best-effort */ }
};

export const OBSIDIAN_TASK_WRITE_ERROR =
  "Couldn't write to your Obsidian vault. Your changes are saved in dayGLANCE and will be written on the next edit.";

// A plugin-mode cycle whose inbound fetch produced nothing (audit low): the
// stream is the ONLY way vault changes reach this device while the plugin is
// authoritative, so a cycle that could not read it is not a successful sync.
// It used to finish green (last-synced stamped, latches cleared).
export const BRIDGE_INBOUND_UNAVAILABLE_ERROR =
  'Vault changes are not arriving: the Obsidian bridge stream could not be read. The next sync cycle retries.';
export const BRIDGE_INBOUND_RATE_LIMITED_ERROR =
  'Vault changes are paused: the Obsidian bridge is rate limited. They will catch up when the pause lifts.';

// A note restore failed (Android crash-safe writes, SafeReplace RESTORE_FAILED):
// the note is genuinely MISSING from the vault, so the task-write message's
// reassurance ("your changes are saved in dayGLANCE") would be wrong — the
// content at risk is the note's, and it is preserved in the hidden temp beside
// where the note was.
export const obsidianRestoreFailureMessage = (fileName) =>
  `Vault note "${fileName}" is missing and couldn't be restored automatically. Its content is preserved in a hidden backup (".${fileName}.dgtmp") in the same folder — check the note in Obsidian.`;

// Vault-ACCESS-LOSS scan errors persist instead of auto-dismissing: they are
// the user's only signal (native reads used to fail silently — the #1461
// contract made them throw these) and each names its own fix. Matched against
// the bridge messages: Android's SecurityException "Vault access has been
// revoked — re-select the vault folder in Settings" (ObsidianRepository
// .getAllDailyNotes) and iOS's "vault access failed — the stored folder
// bookmark could not be opened" (ObsidianBridge.getAllDailyNotes).
export const isVaultAccessLossError = (message) =>
  /revoked|bookmark could not be opened/i.test(message || '');

export default function useObsidianSync({
  defaultTaskHeading = '## Tasks',
  isTrayMode, dataLoaded,
  tasks, setTasks,
  unscheduledTasks, setUnscheduledTasks,
  setDailyNotes,
  // The app's daily notes (date → { text, lastModified }): the observation
  // applier reads the last observed text of a note outside the batch for the
  // vault-wide duplicate-token dedupe. Optional; the applier falls back to
  // the app's own store when absent.
  dailyNotes = null,
  setWikilinkCandidates,
  setUnportableVaultFiles,
  obsidianConfig, setObsidianConfig,
  obsidianLaunchOnWrite,
  obsidianCompletionDates,
  obsidianSyncError,
  setObsidianSyncStatus, setObsidianSyncError, setObsidianLastSynced,
  setObsidianSyncNotice,
  setObsidianVaultAccess,
  obsidianVaultHandleRef, obsidianSyncInProgressRef, obsidianPrevTaskStateRef,
  obsidianTasksRef, obsidianInboxRef,
  recycleBin, setRecycleBin,
  // The sidebar's completion actions (companion spec 4.2) apply to recurring
  // templates too; optional so existing harnesses need no change.
  recurringTasks = [], setRecurringTasks = null,
  // Multi-user changes which imported rows the sync payload excludes, and
  // therefore which ones the calendar projection carries.
  multiUserEnabled = false,
  // The device's multi-user identity; stamped on the calendar projection so
  // the plugin can show its viewer's calendars only.
  meUserSyncId = null,
  // Project and goal notes (companion §4.3): the plugin's link observations
  // update these records; optional so existing harnesses need no change.
  projects = [], goals = [], updateProject = null, updateGoal = null,
}) {
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const goalsRef = useRef(goals);
  goalsRef.current = goals;
  // Fresh bin contents for the async sync cycle (same staleness fix as the
  // task refs above — interval-triggered syncs must not see the closure's
  // render-time copy).
  const recycleBinRef = useRef(recycleBin);
  recycleBinRef.current = recycleBin;
  const recurringTasksRef = useRef(recurringTasks);
  recurringTasksRef.current = recurringTasks;
  // Callbacks for reading/writing linked wiki notes from the vault
  const loadWikiNote = useCallback(async (noteName) => {
    const handle = obsidianVaultHandleRef.current;
    if (!handle) return null;
    // Strip [[Note#Heading]] fragment — we load the whole note file, not just a section
    const notePath = noteName.split('#')[0].trim();
    if (handle === 'native') {
      const res = nativeGetNote(notePath);
      // readFailed = the note exists (or may exist) but could not be read —
      // fail closed: never offer a create editor whose save overwrites it.
      if (res?.readFailed) return null;
      // null = reported absence (both bridges return "" only after looking),
      // so it is creatable. The residual: "" also covers an unconfigured
      // vault, where a create attempt fails VISIBLY through nativeWriteNote's
      // false return — fail-annoying, never data loss.
      return res === null ? { notFound: true } : res;
    }
    try {
      const note = await readWikiNote(handle, notePath);
      // readWikiNote returns null EXACTLY when the note is absent (NotFound
      // on the path walk / whole-vault search) and throws on real failures,
      // so null is proven absence: report it as creatable, not as an error.
      // The linked-note panel turns notFound into an empty editor whose save
      // creates the note (saveWikiNote's creation path, newNotesFolder).
      return note === null ? { notFound: true } : note;
    } catch (err) {
      console.error('Failed to read wiki note:', err);
      return null;
    }
  }, [obsidianVaultHandleRef]);

  // REFUSE ON CHANGE (owner ruling 2026-10-03, task notes and the
  // description section alike): `base` is the hash of the text the editor
  // loaded. Before writing, the note is read again; when it moved, nothing
  // is written and the caller gets the current text to reload into the
  // editor. The intent carries the same base so the applier can tell too
  // (a race of seconds, or a sync lag between copies).
  const saveWikiNote = useCallback(async (noteName, content, { base = null } = {}) => {
    const handle = obsidianVaultHandleRef.current;
    if (!handle) return;
    // Strip [[Note#Heading]] fragment for write path too
    const notePath = noteName.split('#')[0].trim();
    if (base) {
      const current = await loadWikiNote(notePath);
      if (current && !current.notFound && typeof current.text === 'string' && noteTextHash(current.text) !== base) {
        return { refused: 'changed', text: current.text, lastModified: current.lastModified ?? null };
      }
    }
    // Bridge stream (Phase 6): the same write as a semantic intent, applied
    // by the plugin to any paired vault copy. Convergent with the direct
    // write below — applyBridgeIntent enforces the same creation-only
    // portability gate and frontmatter rule, so a name refused here is
    // refused there too.
    const queued = emitBridgeIntent('wiki_note_write', {
      noteName: notePath, content, newNotesFolder: obsidianConfig?.newNotesFolder ?? 'dayGLANCE',
      ...(base ? { base } : {}),
    });
    // Arbitration (§3.2): plugin authoritative → the intent IS the write;
    // a failed enqueue surfaces through the same visible error state the
    // direct branches use (never a silent write loss).
    if (isStreamPosture(bridgeHeartbeatRef.current)) {
      if (!queued) {
        setObsidianSyncError(`Note "${notePath}" was not written: the bridge queue is unavailable.`);
        setObsidianSyncStatus('error');
      }
      return;
    }
    // Portability gate on CREATION ONLY (see writeWikiNote): the existence
    // check runs before the validator, so a note that already exists is
    // written whatever its name — the harm is in creating NEW unportable
    // names, and refusing writes to existing files would strand the task in a
    // permanent error state. Refusals surface through the same visible
    // sync-error state performObsidianSync uses; the old console.error was a
    // silent write loss the user could never see.
    if (handle === 'native') {
      // Android: same ordering — only validate when the note doesn't exist yet.
      const existing = await Promise.resolve(nativeGetNote(notePath)).catch(() => ({ readFailed: true }));
      // A FAILED existence read refuses the write outright: before the
      // readFailed sentinel this fell into the "existing" arm (no frontmatter,
      // content written as-is) — or worse, with the old collapsed null, into
      // the CREATION arm, decorating and overwriting a note that exists but
      // couldn't be read.
      if (existing?.readFailed) {
        setObsidianSyncError(`Note "${notePath}" was not written: the note could not be read to verify whether it already exists.`);
        setObsidianSyncStatus('error');
        return;
      }
      if (!existing) {
        const reason = validateWikiNoteName(notePath);
        if (reason) {
          setObsidianSyncError(`Note "${notePath}" was not written: ${reason}. Edit the [[wikilink]] in the task title.`);
          setObsidianSyncStatus('error');
          return;
        }
      }
      // Frontmatter on CREATION only — mirrors writeWikiNote's desktop
      // branch (utils/obsidianFrontmatter.js): a note dayGLANCE brings into
      // being gets the minimal queryable block; an existing note is never
      // decorated.
      const finalContent = existing ? content : withCreationFrontmatter(content);
      // Honor the bridge's write result, surfacing failure through the same
      // visible sync-error state the desktop branch below uses — a silently
      // ignored false return here was exactly the "silent write loss the user
      // could never see" this comment block already warns about.
      if (!nativeWriteNote(notePath, finalContent)) {
        setObsidianSyncError(`Note "${notePath}" was not written: the vault write failed.`);
        setObsidianSyncStatus('error');
      }
      return;
    }
    try {
      await writeWikiNote(handle, notePath, content, obsidianConfig?.newNotesFolder ?? 'dayGLANCE');
    } catch (err) {
      console.error('Failed to write wiki note:', err);
      setObsidianSyncError(err.code === 'unportable_name' && err.reason
        ? `Note "${notePath}" was not written: ${err.reason}. Edit the [[wikilink]] in the task title.`
        : err.message);
      setObsidianSyncStatus('error');
    }
  }, [obsidianConfig?.newNotesFolder, obsidianVaultHandleRef, setObsidianSyncError, setObsidianSyncStatus, loadWikiNote]);

  // ── The description section (companion §4.3, owner ruling 2026-10-03) ──
  // A project's or goal's notes box IS the section under its linked note's
  // title: the panel loads it from the vault, edits it, and writes it back
  // through a section-replace intent. An editor over the file, like the
  // task panel's over a wikilinked note; nothing lives in the record once
  // the note exists. The pure halves are noteDescription.js in the format
  // package; the refuse-on-change rule is saveWikiNote's.
  // THE LINK IS A PATH, THE READER TAKES A NAME. A project's locator ends in
  // .md (normalizeNotePath); the wiki note reader and writer take the note as
  // a wikilink names it and append .md themselves, so the path has to lose
  // its extension on the way in or the file looked for is "Note.md.md" (the
  // 2026-10-04 field report: a linked project's planner said its note was
  // not found).
  //
  // TWO SOURCES (#2291): the vault file as this device reads it, and the
  // note as the plugin last reported it on the bridge's observation stream
  // (obsidianBridgeInbound.js fetchReportedNoteDescription, one row read on
  // demand, nothing kept). A device without the folder shows the reported
  // section; a device with both shows the newer, file mtime to file mtime;
  // a reported deletion is not found. The rule is utils/linkedNoteDescription.js.
  // A reported section carries `source: 'report'` and its `observedAt`.
  const readNoteDescriptionSources = useCallback(async (notePath) => {
    // With Obsidian running here (the 'plugin' posture) the folder IS the
    // live note, so a readable file answers alone: no GLANCEvault request per
    // box, or per linked entity in an MCP goal tree (up to 40 at once), on the
    // device that needs it least. Elsewhere (holding, no folder) both are read
    // and the newer wins.
    if (isPluginPosture(bridgeHeartbeatRef.current)) {
      const note = await loadWikiNote(noteDisplayName(notePath));
      const fromFile = fileNoteDescription(note);
      if (fromFile && !fromFile.notFound) return { note, shown: fromFile };
      return { note, shown: newestNoteDescription(fromFile, await fetchReportedNoteDescription(notePath)) };
    }
    const [note, reported] = await Promise.all([
      loadWikiNote(noteDisplayName(notePath)),
      fetchReportedNoteDescription(notePath),
    ]);
    return { note, shown: newestNoteDescription(fileNoteDescription(note), reported) };
  }, [loadWikiNote]);
  const loadNoteDescription = useCallback(async (path) => {
    const notePath = normalizeNotePath(path);
    if (!notePath) return null;
    return (await readNoteDescriptionSources(notePath)).shown;
  }, [readNoteDescriptionSources]);
  const saveNoteDescription = useCallback(async (kind, id, path, content, { base = null } = {}) => {
    const notePath = normalizeNotePath(path);
    if (!notePath) return { ok: false };
    const noteName = noteDisplayName(notePath);
    // Refuse on change against the section as it would be SHOWN now, by the
    // same newest-source rule the box loaded it under: a text the user
    // edited from the plugin's report is checked against the report, not
    // against a copy here that is behind it.
    const { note: current, shown } = await readNoteDescriptionSources(notePath);
    if (base && shown && !shown.notFound && typeof shown.text === 'string' && shown.base !== base) {
      return {
        refused: 'changed', text: shown.text, lastModified: shown.lastModified ?? null,
        ...(isReportedDescription(shown) ? { source: 'report', observedAt: shown.observedAt ?? null } : {}),
      };
    }
    const at = new Date().toISOString().slice(0, 16).replace('T', ' ');
    // The stream carries the write in stream posture, and also on a device
    // that read the section only from the plugin's report (no folder here,
    // or a copy without the note): the plugin applies it inside Obsidian
    // and refuses there if the note moved since `base`.
    const fileReadable = !!current && !current.notFound && typeof current.text === 'string';
    if (isStreamPosture(bridgeHeartbeatRef.current) || (!fileReadable && isReportedDescription(shown))) {
      const queued = emitBridgeIntent('project_note_description', {
        path: notePath, targetId: String(id), content, mode: 'replace', ...(base ? { base } : {}), at,
      });
      if (!queued) {
        setObsidianSyncError(`Note "${notePath}" was not written: the bridge queue is unavailable.`);
        setObsidianSyncStatus('error');
        return { ok: false };
      }
      return { ok: true, mode: 'queued' };
    }
    // Direct access (an unpaired vault): the whole note, with its section
    // replaced; the note must exist (a link names an existing note).
    const handle = obsidianVaultHandleRef.current;
    if (!handle || handle === 'native' || !current || current.notFound) return { ok: false };
    try {
      await writeWikiNote(handle, noteName, replaceNoteDescription(current.text, content), obsidianConfig?.newNotesFolder ?? 'dayGLANCE');
      return { ok: true, mode: 'written' };
    } catch (err) {
      setObsidianSyncError(err.message);
      setObsidianSyncStatus('error');
      return { ok: false };
    }
  }, [obsidianConfig?.newNotesFolder, obsidianVaultHandleRef, setObsidianSyncError, setObsidianSyncStatus, readNoteDescriptionSources]);

  // ── A task's linked note (#2291 follow-up: task notes) ──────────────────
  // The task panel's loader: the whole note a task's [[wikilink]] names,
  // from the vault folder or, where this device cannot read it or its copy
  // is behind, from the plugin's report of it (utils/taskNoteSources.js has
  // the name-to-path resolution and the newest-source rule). Answers:
  //   { text, lastModified, source: 'file' }         the folder's note
  //   { text, base, lastModified, observedAt, path, source: 'report' }
  //   { notFound: true }  a reachable folder without the note: the panel's
  //                       empty editor whose save creates it (unchanged)
  //   { unavailable: reason, … }  why nothing can be shown: 'not_set_up'
  //       (no folder, no paired vault), 'not_shared' (paired, but the note
  //       is not one the plugin reports; `newNotesFolderOutsideScope` when
  //       the folder dayGLANCE creates notes in is not shared), 'ambiguous',
  //       'deleted', 'unreachable' (the report could not be asked for), or
  //       'read_failed' (a folder whose read failed, the report no help).
  // loadWikiNote keeps its own contract for every other caller; the panel
  // asks for this one through it ({ taskPanel: true }).
  // THE NAME, RESOLVED ON THE STREAM: against the index of reported note
  // paths (utils/reportedNotePaths.js) once it is complete, brought up to
  // the stream first within a budget; a link that matches nothing in an
  // index that could not be brought up just now is also read at its own
  // path, in case the note was reported since. Until the index is complete,
  // the likely homes and known paths are guessed (taskNoteCandidates), as
  // before it existed.
  const reportedTaskNoteByName = useCallback(async (link, availability) => {
    if (availability.status === 'unpaired') return { unavailable: 'not_set_up' };
    if (availability.status !== 'ready') return { unavailable: 'unreachable' };
    const newNotesFolder = obsidianConfig?.newNotesFolder ?? 'dayGLANCE';
    const scope = normalizeScope(availability.scope);
    let resolved;
    const { index, fresh } = await reportedNoteIndexForRead();
    if (index?.complete) {
      const match = resolveIndexedTaskNote(link, index);
      const path = match.path ?? (match.none && !fresh ? link.path : null);
      resolved = indexedTaskNote(match, path ? await fetchReportedNote(path) : null);
    } else {
      const plan = taskNoteCandidates(link, {
        knownPaths: knownTaskNotePaths({
          tasks: [...(obsidianTasksRef.current || []), ...(obsidianInboxRef.current || []), ...(recurringTasksRef.current || [])],
          projects: projectsRef.current || [], goals: goalsRef.current || [],
        }),
        newNotesFolder,
        dailyNotesFolder: obsidianConfig?.dailyNotesPath || '',
        scopeFolders: scope.folders,
      });
      const readings = plan.ambiguous ? [] : await Promise.all(plan.paths.map((p) => fetchReportedNote(p)));
      resolved = resolveReportedTaskNote(plan, readings);
    }
    if (resolved.unavailable === 'not_shared' && newNotesFolderOutsideScope(link, newNotesFolder, scope)) {
      return { ...resolved, newNotesFolderOutsideScope: true, newNotesFolder: String(newNotesFolder).replace(/^\/+|\/+$/g, '') };
    }
    return resolved;
  }, [obsidianConfig?.newNotesFolder, obsidianConfig?.dailyNotesPath, obsidianTasksRef, obsidianInboxRef]);
  const loadTaskNote = useCallback(async (noteName) => {
    const link = parseTaskNoteLink(noteName);
    if (!link) return { unavailable: 'read_failed' };
    if (!obsidianVaultHandleRef.current) {
      // No folder here: the plugin's report, or why there is none.
      return reportedTaskNoteByName(link, await reportedNotesAvailability());
    }
    const note = await loadWikiNote(noteName);
    const fileReadable = !!note && !note.notFound && typeof note.text === 'string';
    // Obsidian runs here (the 'plugin' posture): the folder IS the live
    // vault, so it answers alone, found or not (the create editor for a new
    // link appears without a GLANCEvault round trip).
    if (isPluginPosture(bridgeHeartbeatRef.current) && (fileReadable || note?.notFound)) {
      return fileReadable ? { ...note, source: 'file' } : { notFound: true };
    }
    const availability = await reportedNotesAvailability();
    if (fileReadable) {
      // The report of THE SAME note: the path the folder read (exact for a
      // link with a folder; where the search found a bare name). A native
      // vault does not say where it found a bare name: its file stands.
      const path = link.qualified ? link.path : (typeof note.path === 'string' ? normalizeNotePath(note.path) : null);
      if (!path || availability.status !== 'ready') return { ...note, source: 'file' };
      return newestTaskNote(note, await fetchReportedNote(path));
    }
    // The folder lacks the note, or could not read it: the report, when the
    // name finds one. Otherwise the folder's own answer (the create editor,
    // or today's "not found"), unless the stream knows better.
    const fromStream = availability.status === 'unpaired' ? null : await reportedTaskNoteByName(link, availability);
    if (fromStream?.source === 'report') return fromStream;
    if (fromStream?.unavailable === 'ambiguous') return fromStream;
    if (note?.notFound) return { notFound: true };
    if (fromStream?.unavailable === 'deleted') return fromStream;
    return { unavailable: 'read_failed' };
  }, [loadWikiNote, obsidianVaultHandleRef, reportedTaskNoteByName]);

  // The task panel's save: refuse on change against the note as it would be
  // SHOWN now, by the same newest-source rule the panel loaded it under, so
  // a text edited from the plugin's report is checked against the report.
  // A note shown from a report goes out as the wiki_note_write intent under
  // the PATH the report named (the plugin resolves an existing path first,
  // so it writes the note that was shown) and the shown text's base (the
  // plugin refuses there if the note moved meanwhile). Everything else is
  // saveWikiNote, as before.
  const saveTaskNote = useCallback(async (noteName, content, { base = null } = {}) => {
    const shown = await loadTaskNote(noteName);
    const shownText = !!shown && typeof shown.text === 'string';
    if (base && shownText && noteTextHash(shown.text) !== base) {
      return {
        refused: 'changed', text: shown.text, lastModified: shown.lastModified ?? null,
        ...(shown.source === 'report' ? { source: 'report', observedAt: shown.observedAt ?? null } : {}),
      };
    }
    if (shown?.source === 'report') {
      const queued = emitBridgeIntent('wiki_note_write', {
        noteName: String(shown.path).replace(/\.md$/i, ''), content,
        newNotesFolder: obsidianConfig?.newNotesFolder ?? 'dayGLANCE',
        ...(base ? { base } : {}),
      });
      if (!queued) {
        setObsidianSyncError(`Note "${noteName}" was not written: the bridge queue is unavailable.`);
        setObsidianSyncStatus('error');
        return { ok: false };
      }
      return { ok: true, mode: 'queued' };
    }
    if (shown?.unavailable && shown.unavailable !== 'read_failed') {
      // Nothing this device can check the edit against (the report could
      // not be read now, or the note is gone or not shared): not written.
      if (!obsidianVaultHandleRef.current || shown.unavailable === 'deleted') {
        setObsidianSyncError(`Note "${noteName}" was not written: this device could not read the note to check it has not changed in Obsidian.`);
        setObsidianSyncStatus('error');
      }
      return { ok: false, unavailable: shown.unavailable };
    }
    return saveWikiNote(noteName, content, { base });
  }, [loadTaskNote, saveWikiNote, obsidianConfig?.newNotesFolder, obsidianVaultHandleRef, setObsidianSyncError, setObsidianSyncStatus]);

  // What the sync context hands every task panel: loadWikiNote and
  // saveWikiNote unchanged, or the task-note pair when the panel asks.
  const loadWikiNoteFor = useCallback((noteName, opts) => (opts?.taskPanel ? loadTaskNote(noteName) : loadWikiNote(noteName)), [loadTaskNote, loadWikiNote]);
  const saveWikiNoteFor = useCallback((noteName, content, opts) => (opts?.taskPanel
    ? saveTaskNote(noteName, content, opts)
    : saveWikiNote(noteName, content, opts)), [saveTaskNote, saveWikiNote]);

  // The one-time move of the notes box into the section, on direct access
  // (the stream's twin is the `merge` intent): the note as this device
  // reads it, the box merged below its own text, written back whole; the
  // record empties and the body is journaled only once the write landed.
  // A note this device cannot read or write leaves the box on the record
  // for the first authoritative pass to move.
  const mergeNoteDescriptionDirect = useCallback(async (kind, id, path, body) => {
    const handle = obsidianVaultHandleRef.current;
    if (!handle || !body) return false;
    const noteName = noteDisplayName(normalizeNotePath(path));
    const current = await loadWikiNote(noteName);
    if (!current || current.notFound || typeof current.text !== 'string') return false;
    const merged = mergeNoteDescription(current.text, body);
    try {
      if (merged.changed) {
        if (handle === 'native') {
          if (!nativeWriteNote(noteName, merged.text)) return false;
        } else {
          await writeWikiNote(handle, noteName, merged.text, obsidianConfig?.newNotesFolder ?? 'dayGLANCE');
        }
      }
    } catch (err) {
      console.error('Failed to move the notes box into the note:', err);
      return false;
    }
    recordSentNotes({ id: `${kind}:${id}`, target: path, body });
    (kind === 'goal' ? updateGoal : updateProject)?.(id, { description: '' });
    return true;
  }, [loadWikiNote, obsidianVaultHandleRef, obsidianConfig?.newNotesFolder, updateProject, updateGoal]);

  // ── Task-write / restore failure surfacing ────────────────────────────────
  //
  // Task writes fire on every completion, reschedule and title edit, so the
  // shape is a LATCH over the existing sync-error state, not per-failure
  // alerts: the first failure sets the state once; further failures while
  // latched do nothing (ten failed writes during an outage = one transition);
  // and the error PERSISTS (no auto-dismiss) — the red sync-dot is the
  // signal. Clearing: the next CONFIRMED task write (only when the displayed
  // error is still ours — a concurrent wiki-note error must never be
  // stomped), or the next successful scan (performObsidianSync's success path
  // resets the channel wholesale, as it always has).

  // Mirror of the displayed error, so the exact-match clears below can tell
  // "our message is still showing" from "something else took the channel".
  const syncErrorValueRef = useRef(obsidianSyncError);
  useEffect(() => { syncErrorValueRef.current = obsidianSyncError; }, [obsidianSyncError]);

  const taskWriteErrorRef = useRef(null); // the message we latched, or null
  const restoreErrorRef = useRef(null);   // ditto, for a failed note restore
  // Audit fix M1: set when the writeback effect fires DURING a sync cycle
  // and is skipped by the in-progress guard — a task change landing in that
  // window (cycles last ≥2s and are triggered by the visibility flip that
  // coincides with the user returning to click something) used to wait for
  // the next unrelated task change to be written. The cycle's finally reads
  // this and pokes one writeback pass; a pass with nothing to diff is a
  // no-op, so the poke can never loop.
  const writebackPendingRef = useRef(false);
  // (task id)>(token) pairs whose re-mint refusal has been logged this session.
  const remintRefusalLoggedRef = useRef(new Set());
  // Tasks waiting to learn whose token theirs is (placementTokenOwner): {id → since}.
  const placementHoldRef = useRef(new Map());
  // Line writes sent and not yet seen back (utils/obsidianOwnWrites.js).
  const ownWritesRef = useRef(null);
  if (!ownWritesRef.current) ownWritesRef.current = createOwnWriteRegistry();

  // ── Tasks-plugin detection (completion-marker format) ─────────────────────
  // Vault-level: is the Obsidian Tasks plugin enabled? Decides the marker
  // format (✅ date vs [completed:: …] Dataview field) at WRITE TIME only —
  // historical lines are never rewritten for a detection change (they adopt
  // the current format the next time their task changes anyway). Refreshed on
  // every sync cycle; persisted so the first write after an app start uses
  // the last known answer instead of flapping the format. Default false →
  // the Dataview field, the safe direction when nothing is known.
  const tasksPluginRef = useRef((() => {
    try { return localStorage.getItem('day-planner-obsidian-tasks-plugin') === 'true'; }
    catch { return false; }
  })());
  // ── Bridge-plugin heartbeat (Phase 5 arbitration plumbing) ────────────────
  // Refreshed once per sync cycle. In Phase 5 NOTHING acts on it here —
  // `paired` is always false, so pluginAuthoritative never fires; the wiring
  // exists so Phase 6 only changes the decision (gate direct writes on
  // pluginAuthoritative), not the plumbing. Launch-on-write suppression does
  // NOT read this ref: the platform layers that own the launches (Electron
  // main, Android ObsidianRepository) do their own freshness reads at
  // fire/arm time, where the answer is current rather than up to a scan old.
  const bridgeHeartbeatRef = useRef({ obsidianRunning: false, pluginAuthoritative: false });

  // ── Vault access (probeVaultAccess) ──────────────────────────────────────
  // Recorded at startup and at the head of every cycle. A LOST vault is
  // said once, as an error, on the transition into it; after that it stays
  // visible (the header dot, Settings, the bridge panel) without re-raising
  // a toast on every poll. A cycle never reports success while it is lost,
  // since a paired device's tasks still sync through GLANCEvault and that
  // success would read as the vault being fine.
  const vaultAccessRef = useRef('unknown');
  const vaultLostUnsaidRef = useRef(false);
  // English when i18next has nothing to give (not yet initialised).
  const vaultLostText = () => i18n.t('settings.obsidianVaultAccessLost')
    || "Can't reach your Obsidian vault on this device. Press Sync Now to allow access again, or choose the folder with Change Vault in Settings.";
  const noteVaultAccess = (state) => {
    if (state === 'lost' && vaultAccessRef.current !== 'lost') vaultLostUnsaidRef.current = true;
    if (state === 'ok') vaultLostUnsaidRef.current = false;
    vaultAccessRef.current = state;
    setObsidianVaultAccess?.(state);
  };
  // Say a newly lost vault now, outside a cycle (startup, a failed
  // re-acquire): one error, never repeated while the vault stays lost.
  const sayVaultLost = () => {
    if (!vaultLostUnsaidRef.current) return;
    vaultLostUnsaidRef.current = false;
    setObsidianSyncError(vaultLostText());
    setObsidianSyncStatus('error');
  };
  // Consecutive plugin-mode cycles whose inbound fetch produced nothing
  // (utils/bridgeInboundPolicy.js): the dead-stream toast shows on the
  // second, a key-pending hold counts as nothing, a successful fetch resets.
  const inboundFailuresRef = useRef(0);
  // The ref carries the heartbeat's own state PLUS the cycle's posture
  // decision (utils/obsidianVaultPosture.js): every arbitration site reads
  // isStreamPosture(bridgeHeartbeatRef.current), never pluginAuthoritative
  // directly — since the 2026-09-06 posture ruling a paired vault keeps this
  // device on the stream side even while its own heartbeat is stale
  // ('holding'), and pluginAuthoritative alone would send it back to a
  // direct scan of a copy Obsidian is not refreshing.
  const refreshBridgeHeartbeat = async (handle) => {
    try {
      const hb = handle === 'native' ? await readVaultHeartbeatNativeAsync() : await readVaultHeartbeat(handle);
      const state = obsidianHeartbeatState(hb);
      // The pairing meta is the "is the vault paired" fact the posture
      // needs. It is normally cached by the last cycle; on a first cycle
      // (fresh install, cleared storage) discover it before deciding, so a
      // paired vault never gets one direct scan by accident. Cached
      // negatives inside the TTL return at once; failures read as unpaired.
      let meta = cachedBridgePairingMeta();
      if (meta == null) { try { meta = await getBridgePairingMeta(); } catch { meta = null; } }
      // THE PAIRING SPLIT (2026-09-29): the beat names the pairing the local
      // plugin holds. When it differs from the row this device seals under,
      // one of the two is behind. Refresh the row past its TTL, once per
      // beat generation, so a re-pair done on THIS copy is sealed under
      // within a cycle rather than five minutes (the window in which an
      // intent sealed under the superseded pairing is readable by nobody
      // current). If the row still differs, the plugin here is the stale
      // one: it applies nothing, another copy does, and this device says
      // so once, as an error, and keeps the panel red (bridgeStatus.js).
      if (state.generation && meta?.generation && state.generation !== meta.generation && metaRefreshedForRef.current !== state.generation) {
        metaRefreshedForRef.current = state.generation;
        try { meta = (await getBridgePairingMeta({ force: true })) ?? meta; } catch { /* keep what we have */ }
      }
      const stale = isStalePairing(state, meta);
      // Said at the end of the cycle with the other bridge alarms (see
      // finishObsidianCycle): once per change, then quiet, never "Synced".
      bridgeAlarmsRef.current.stale = stale
        ? bridgeAlarmText('settings.obsidianBridgeStalePairing', {},
          'The plugin in this copy of the vault holds an older pairing than the vault, so it is not applying your changes here or reporting its notes; another copy of the vault handles both. Restart Obsidian on this device so it loads the synced pairing.')
        : null;
      bridgeHeartbeatRef.current = { ...state, pairingStale: stale, vaultPosture: vaultPosture({ heartbeat: state, vaultPaired: !!meta }) };
    } catch { /* a liveness probe must never fail a sync */ }
  };
  const metaRefreshedForRef = useRef(null);
  // THE BRIDGE ALARMS (2026-09-29, the fleet-wide half of the pairing
  // split). Three conditions that mean "your changes are not reaching the
  // vault the way the panel implies", each computed during the cycle and
  // said together at its end: this device's own plugin copy on a stale
  // pairing (stale), another copy of the vault behind or holding changes
  // (fleet, from the copy status rows every plugin copy publishes), and
  // this device's own intents left unconsumed while a copy is applying
  // (delivery, the safety net that watches the effect whatever the cause).
  // The vault-lost pattern: said once as an error per change of the set,
  // then the cycle ends idle rather than "Synced" while any holds, and the
  // settings panels stay red on every device that reads the stream.
  const bridgeAlarmsRef = useRef({ stale: null, fleet: null, delivery: null });
  const bridgeAlarmsSaidRef = useRef(null);
  // English when i18next has nothing to give (not yet initialised), like
  // vaultLostText: an alarm must never be an empty string.
  const bridgeAlarmText = (key, vars, fallback) => {
    let text = null;
    try { text = i18n.t(key, vars); } catch { text = null; }
    if (typeof text === 'string' && text && text !== key) return text;
    return Object.entries(vars || {}).reduce((acc, [k, v]) => acc.split(`{{${k}}}`).join(String(v)), fallback);
  };
  const surfaceBridgeFleet = async () => {
    try {
      const fleet = deriveBridgeFleet(readBridgeCopies(), cachedBridgePairingMeta());
      bridgeAlarmsRef.current.fleet = fleet.behind.length
        ? bridgeAlarmText('settings.obsidianBridgeFleetBehind', { names: fleet.behind.map((c) => c.name).join(', ') },
          '{{names}}: these copies of your vault hold an older pairing than the vault and are not applying changes. Your changes still apply through the current copies. On those machines, restart Obsidian so it loads the synced pairing, or start pairing again and enter the code there.')
        : null;
      const verdict = await checkBridgeDelivery();
      if (verdict) {
        bridgeAlarmsRef.current.delivery = verdict.alarm
          ? bridgeAlarmText('settings.obsidianBridgeDeliveryWaiting', { count: verdict.waiting },
            '{{count}} of your changes have been waiting more than 10 minutes to reach the vault while a copy of it is applying. Check the copies listed here and the Obsidian console on the applying copy.')
          : null;
      } else if (!readBridgeDeliveryState().waiting) {
        bridgeAlarmsRef.current.delivery = null;
      }
    } catch { /* a status read must never fail a sync */ }
  };

  const refreshTasksPluginDetection = async (handle) => {
    try {
      const detected = handle === 'native'
        ? await detectTasksPluginNativeAsync()
        : await vaultHasTasksPlugin(handle);
      // null = could not determine (old native shell / failed read): keep the
      // last known value rather than flapping the format.
      if (detected === true || detected === false) {
        tasksPluginRef.current = detected;
        try { localStorage.setItem('day-planner-obsidian-tasks-plugin', String(detected)); } catch { /* ignore */ }
      }
    } catch { /* detection must never fail a sync */ }
  };

  const reportTaskWriteFailure = useCallback(() => {
    if (taskWriteErrorRef.current) return; // latched
    taskWriteErrorRef.current = OBSIDIAN_TASK_WRITE_ERROR;
    setObsidianSyncError(OBSIDIAN_TASK_WRITE_ERROR);
    setObsidianSyncStatus('error');
  }, [setObsidianSyncError, setObsidianSyncStatus]);

  const reportTaskWriteSuccess = useCallback(() => {
    const ours = taskWriteErrorRef.current;
    if (!ours) return;
    taskWriteErrorRef.current = null;
    if (syncErrorValueRef.current === ours) {
      setObsidianSyncError(null);
      setObsidianSyncStatus('idle');
    }
  }, [setObsidianSyncError, setObsidianSyncStatus]);

  // Android's crash-safe writes push restore outcomes up through this window
  // hook (ObsidianBridge wires ObsidianRepository.onRestoreEvent to it).
  // 'failed' = a note is missing from the vault and the restore didn't take —
  // materially different from a failed write, hence its own message; a later
  // 'restored' (every vault touch retries) clears it. Successful SILENT
  // restores never reach here as errors — nothing to tell the user about a
  // note that contains exactly what they last wrote.
  useEffect(() => {
    if (isTrayMode || typeof window === 'undefined') return undefined;
    window.__dgVaultRestoreEvent = (outcome, fileName) => {
      if (outcome === 'failed') {
        if (restoreErrorRef.current) return; // latched — one indicator
        const msg = obsidianRestoreFailureMessage(fileName);
        restoreErrorRef.current = msg;
        setObsidianSyncError(msg);
        setObsidianSyncStatus('error');
      } else if (outcome === 'restored') {
        const ours = restoreErrorRef.current;
        if (!ours) return;
        restoreErrorRef.current = null;
        if (syncErrorValueRef.current === ours) {
          setObsidianSyncError(null);
          setObsidianSyncStatus('idle');
        }
      }
    };
    return () => { delete window.__dgVaultRestoreEvent; };
  }, [isTrayMode, setObsidianSyncError, setObsidianSyncStatus]);

  // Opens a vault note in the Obsidian app (Android) or via obsidian:// URI (web/desktop).
  const openInObsidian = useCallback((noteName) => {
    const handle = obsidianVaultHandleRef.current;
    if (!handle) return;
    // obsidian://open names a FILE: a heading or block part (`Note#^abc1`,
    // which a task added from Obsidian with "Link to the exact paragraph"
    // carries) would be read as part of the file name and match nothing.
    // The note opens; the Electron main process strips it the same way
    // (electron/obsidianUri.ts).
    const fileName = String(noteName ?? '').split('#')[0].trim();
    if (!fileName) return;
    if (handle === 'native') {
      nativeOpenNote(fileName);
      return;
    }
    // Electron: hand the note name to the main process, which builds the
    // obsidian:// URL and opens it. The renderer's own window.open() below never
    // works here — setWindowOpenHandler routes it to openExternalSafe, which
    // only permits http/https — and `handle` is the shim from
    // obsidianElectronHandle.js, whose name is the placeholder 'vault' rather
    // than the real folder name. The main process has both capabilities.
    if (window.electronAPI?.obsidian?.openNote) {
      window.electronAPI.obsidian.openNote(noteName);
      return;
    }
    // Web: construct obsidian:// deep link using the vault folder name
    const vaultName = handle.name;
    if (vaultName) {
      window.open(
        `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(fileName)}`,
        '_blank',
      );
    }
  }, [obsidianVaultHandleRef]);

  // Signal the native Android side that the app is interactive and the initial
  // Obsidian sync has completed. This releases the splash screen that was held
  // to hide the blocking sync freeze. Only fires once per session.
  const nativeReadyNotifiedRef = useRef(false);
  const notifyNativeReady = useCallback(() => {
    if (!isNativeAndroid()) return;
    if (nativeReadyNotifiedRef.current) return;
    nativeReadyNotifiedRef.current = true;
    markMilestone('splash released');
    try { window.DayGlanceNative?.notifyAppReady?.(); } catch {}
  }, []);

  // The shared tail of a successful sync cycle — direct scan or bridge
  // inbound, one finish: last-synced stamps, the one-shot title-conflict
  // notice, and the error-channel resets. A successful cycle of EITHER kind
  // proves the pipeline is healthy, so the task-write latch clears here in
  // both modes — which is exactly how a latch set in direct mode carries
  // over a pairing flip and still clears (the channel is shared; only the
  // proof changed from "scan completed" to "bridge cycle completed").
  const finishObsidianCycle = async (syncStart, titleConflicts, binRestores = []) => {
    // The cycle's work is done; the floor below only keeps the Sync button's
    // spinner visible. Release the Android splash now: it waited out the full
    // 2 s on every open, which was most of a warm start.
    notifyNativeReady();
    const elapsed = Date.now() - syncStart;
    if (elapsed < 2000) await new Promise(r => setTimeout(r, 2000 - elapsed));
    const now = new Date().toISOString();
    setObsidianLastSynced(now);
    localStorage.setItem('day-planner-obsidian-last-synced', now);
    // Fire-and-forget notices: neutral, never red, never latched,
    // auto-dismissing. The durable record is already on each task's notes —
    // the toast is only the immediate half (§3.10 ruling 5, #1465 pattern).
    const notices = [];
    if (titleConflicts.length) {
      notices.push(titleConflicts.length === 1
        ? titleConflictNoticeText(titleConflicts[0].vaultTitle)
        : `${titleConflicts.length} title conflicts: Obsidian's edits won. Your dayGLANCE renames are saved in each task's notes.`);
    }
    if (binRestores.length) notices.push(binRestoreNoticeText(binRestores, i18n.t.bind(i18n)));
    if (notices.length && setObsidianSyncNotice) {
      setObsidianSyncNotice(notices.join(' '));
      setTimeout(() => setObsidianSyncNotice(null), 8000);
    }
    // A successful cycle proves the vault pipeline is healthy again — the
    // channel reset clears any latched task-write error (clearing path 2).
    taskWriteErrorRef.current = null;
    if (vaultAccessRef.current === 'lost') {
      // The stream side may have synced, but this device cannot reach its
      // vault: never "Synced". Said once (sayVaultLost); quiet after that,
      // with the header and Settings still showing it.
      if (vaultLostUnsaidRef.current) sayVaultLost();
      else setObsidianSyncStatus(s => (s === 'syncing' ? 'idle' : s));
    } else if (Object.values(bridgeAlarmsRef.current).some(Boolean)) {
      // A bridge alarm holds (see bridgeAlarmsRef): said once per change of
      // the set, as an error; quiet afterwards, never "Synced".
      const texts = ['stale', 'fleet', 'delivery'].map((k) => bridgeAlarmsRef.current[k]).filter(Boolean);
      const key = texts.join('\n');
      if (bridgeAlarmsSaidRef.current !== key) {
        bridgeAlarmsSaidRef.current = key;
        setObsidianSyncError(texts.join(' '));
        setObsidianSyncStatus('error');
      } else {
        setObsidianSyncStatus(s => (s === 'syncing' ? 'idle' : s));
      }
    } else if (restoreErrorRef.current) {
      // …but a MISSING-NOTE condition outlives a successful cycle (it
      // legitimately completes without the missing file). Keep it showing;
      // it clears on the 'restored' event when a retry lands.
      setObsidianSyncError(restoreErrorRef.current);
      setObsidianSyncStatus('error');
    } else {
      bridgeAlarmsSaidRef.current = null;
      setObsidianSyncError(null);
      setObsidianSyncStatus('success');
      setTimeout(() => setObsidianSyncStatus(s => s === 'success' ? 'idle' : s), 3000);
    }
  };

  // Obsidian vault sync — reads daily notes + imports tasks
  const performObsidianSync = () => timeAsync('obsidian cycle', performObsidianSyncInner);
  const performObsidianSyncInner = async () => {
    if (obsidianSyncInProgressRef.current) return;
    // No vault handle — a failed startup restore (unmounted drive, sleeping
    // network share, stale macOS bookmark) or an expired browser permission.
    // Re-acquire it here: this runs on EVERY sync trigger — the 5-minute poll,
    // the visibility-change handler (neither is gated on a handle anymore),
    // and the manual Sync Now button — so a vault that comes back reachable
    // reconnects on the next tick without user action. On Electron this is one
    // obsidian:restore IPC ending in one fs access check; in the browser, a
    // button click can prompt for permission, while a timer/visibility caller
    // without a user gesture silently gets null. Null → skip the cycle, and
    // record the vault as lost: said once as an error on the way in, then
    // shown quietly (header, Settings), never raised once per poll.
    if (!obsidianVaultHandleRef.current) {
      // No vault was ever set up on this device: nothing is lost, so nothing
      // is said. Every trigger is meant to be gated on enabled already; this
      // keeps a missed gate from telling a user who never chose Obsidian
      // that their vault is unreachable (v5.4.2, the visibility handler).
      if (!obsidianConfig?.enabled) return;
      if (isNativeApp()) {
        // A native shell holds the vault in its bridge (Android's SAF URI,
        // iOS's bookmark), never in a browser handle: getVaultAccess() below
        // is the web/desktop restore and always answers null here, so asking
        // it marked a configured phone's vault "lost". That happened whenever
        // a cycle ran before the mount effect named the handle (the poll, a
        // nudge, Sync Now), and the stale answer could land after a real
        // cycle had already marked the vault reachable. Ask the bridge.
        let cfg = null;
        try { cfg = nativeGetVaultConfig(); } catch { cfg = null; }
        if (!cfg?.configured) { noteVaultAccess('lost'); sayVaultLost(); return; }
        obsidianVaultHandleRef.current = 'native';
      } else {
        try {
          const handle = await getVaultAccess();
          // A handle set while the restore was pending (the folder was just
          // picked, or a native-style startup named it) is the answer; this
          // stale null must not overwrite it with "lost".
          if (!handle) {
            if (!obsidianVaultHandleRef.current) { noteVaultAccess('lost'); sayVaultLost(); }
            return;
          }
          obsidianVaultHandleRef.current = handle;
          scanVaultNotes(handle).then(({ names, unportable }) => { setWikilinkCandidates(names); setUnportableVaultFiles?.(unportable); }).catch(() => {});
        } catch {
          if (!obsidianVaultHandleRef.current) { noteVaultAccess('lost'); sayVaultLost(); }
          return;
        }
      }
    }
    // Whether the vault is really reachable, before the cycle reports
    // anything: finishObsidianCycle reads the answer.
    noteVaultAccess(await probeVaultAccess(obsidianVaultHandleRef.current));
    obsidianSyncInProgressRef.current = true;
    // Set by the plugin branch when stampable (untagged) tasks exist after a
    // merge: the writeback effect run that merge triggers is skipped by the
    // in-progress guard above it, so the finally below re-triggers ONE pass
    // once the guard is down. See "STAMP ON SIGHT" in the plugin branch.
    let nudgeWriteback = false;
    const syncStart = Date.now();
    setObsidianSyncStatus('syncing');

    try {
      const isNative = obsidianVaultHandleRef.current === 'native';
      // Use refs so interval-triggered syncs always see the latest task state,
      // not the stale closure from when the interval was set up.
      const currentTasks = obsidianTasksRef.current;
      const currentInbox = obsidianInboxRef.current;
      // The Obsidian scan window is FIXED (OBSIDIAN_IMPORT_WINDOW_DAYS), decoupled
      // from the calendar "Keep past events" retention (syncRetentionDays) — that
      // setting is about imported calendar events, not the vault. See obsidian.js.
      // Two-sided retitle resolutions this scan performed (vault won the
      // title; the DG rename was preserved in task.notes). Collected for ONE
      // fire-and-forget notice below — a conflict is a one-shot event, not a
      // persisting condition, so it never touches the error latch.
      const titleConflicts = [];
      const onTitleConflict = (c) => titleConflicts.push(c);
      // Bin-versus-vault restores this cycle performed (§3.10 ruling 5) —
      // same one-shot toast channel as title conflicts; the durable record
      // is on each task's notes.
      const binRestores = [];
      // Refresh the completion-marker format detection and the bridge
      // heartbeat once per cycle (cheap: two small dotfile reads; never
      // fail the sync).
      await refreshTasksPluginDetection(obsidianVaultHandleRef.current);
      await refreshBridgeHeartbeat(obsidianVaultHandleRef.current);
      // App-only field carry across a re-parse (the scan/observation merge
      // rebuilds every task from its line): utils/mergeObsidianTasks.js
      // preserveObsidianAppFields, exported so the carry contract is tested
      // where the merge is. Shared by BOTH inbound sources below.

      // ── ARBITRATION (§3.2, Phase 6 PR 3) ────────────────────────────────
      // A fresh AND paired heartbeat means the plugin owns THIS vault copy:
      // this device stops scanning and writing directly, and its inbound
      // source becomes the observation stream — one inbound source per
      // device, never both, so the stream and the scan can't churn against
      // each other. The posture is re-evaluated every cycle from the
      // heartbeat just refreshed above. Since the 2026-09-06 posture ruling
      // (utils/obsidianVaultPosture.js) a STALE heartbeat on a PAIRED vault
      // no longer reverts to direct: the device HOLDS — stream in, intents
      // out, no scan and no direct write — because a copy Obsidian is not
      // running against is not current data. §3.3's revert path now exists
      // only for an unpaired vault, which has no stream to fall back on.
      // `authoritative` below therefore means "on the stream side", which
      // is what every branch it gates has always actually needed.
      const authoritative = isStreamPosture(bridgeHeartbeatRef.current);
      const holding = bridgeHeartbeatRef.current.vaultPosture === 'holding';
      if (holding) console.info('[Obsidian] vault posture: holding (paired vault, Obsidian not running here) — stream in, intents out, no scan.');

      // ── SIDEBAR ACTIONS (companion spec 4.2) ────────────────────────────
      // The plugin's agenda view completes a task by emitting an `act:` row;
      // dayGLANCE — the single data-plane writer — applies it here through
      // the ordinary setters, so the completion log, the vault writeback and
      // DB sync all see a completion made in the app. Runs in BOTH
      // arbitration modes: the row was written by a paired plugin, but the
      // Obsidian that wrote it may be a phone that has since gone to sleep,
      // leaving this device's heartbeat stale. Unknown targets are held
      // (the cursor stops below them); consumed rows are deleted.
      try {
        const fetchedActions = await fetchBridgeActions();
        if (fetchedActions) {
          // A target tombstoned on this device (user delete, detector or
          // note-scoped inference, or sitting in the recycle bin) never
          // arrives; a retired one is redirected to its successor.
          const readBundle = (key) => { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; } };
          const deletedIds = readBundle('day-planner-deleted-task-ids');
          const obsidianTombs = readBundle('day-planner-deleted-obsidian-keys');
          const retiredRecord = readRetiredTaskIds();
          const binned = new Set((recycleBinRef.current || []).map(t => String(t?.id)));
          const plan = planBridgeActions(fetchedActions.actions, {
            tasks: currentTasks, unscheduledTasks: currentInbox, recurringTasks: recurringTasksRef.current,
            isTombstoned: (id) => !!deletedIds[id] || !!obsidianTombs[id] || binned.has(id),
            resolveId: (id) => resolveRetirement(retiredRecord, id) || id,
          });
          if (plan.apply.length) {
            setTasks(prev => applyActionsToTasks(prev, plan.apply));
            setUnscheduledTasks(prev => applyActionsToTasks(prev, plan.apply));
            if (setRecurringTasks) setRecurringTasks(prev => applyActionsToRecurring(prev, plan.apply));
            console.info('[Obsidian] sidebar completion action(s) applied:',
              plan.apply.map(a => a.templateId ? `${a.templateId}@${a.instanceDate}` : a.taskId).join(', '));
          }
          if (plan.hold.length) {
            console.info('[Obsidian] sidebar action(s) held (target not on this device yet):',
              plan.hold.map(a => `${a.actionId} → ${a.templateId ? `${a.templateId}@${a.instanceDate}` : a.taskId}`).join(', '));
          }
          if (plan.stale.some(a => a && a.type === 'task_complete')) {
            console.info('[Obsidian] sidebar action(s) consumed as stale (target tombstoned, binned, or past the window):',
              plan.stale.filter(a => a && a.type === 'task_complete').map(a => `${a.actionId} → ${a.taskId ?? `${a.templateId}@${a.instanceDate}`}`).join(', '));
          }
          await deleteBridgeActions([...plan.apply, ...plan.stale]);
          commitBridgeActionCursor(fetchedActions.maxSeq, plan.hold);
        }
      } catch (e) {
        console.warn('[Obsidian] sidebar action pass failed (retried next cycle):', e);
      }

      // ── CALENDAR PROJECTION (companion spec 4.2) ────────────────────────
      // Read-only calendar events never sync (payloadExclusions.js), so the
      // plugin's mirror cannot show them. Publish this device's view of them
      // for the sidebar's window as one upserted row; the publish guard
      // inside skips an unchanged calendar, and the daily window slide
      // republishes at least once a day. Paired-gated and fail-silent inside.
      try {
        const today = dateToString(new Date());
        const window = { from: shiftDateStr(today, -CALENDAR_PROJECTION_WINDOW_DAYS), to: shiftDateStr(today, CALENDAR_PROJECTION_WINDOW_DAYS) };
        // Built from the per-day CACHE (utils/calendarProjectionCache.js), not
        // the live task list: on native-calendar devices that list holds only
        // the five days around the viewed date, and nothing before the first
        // fetch, which made the published events vanish and return. Seeded
        // once from the live list when the cache is empty (first run after
        // the change, or a cleared store) so the sidebar never regresses
        // below what the old path published.
        let cache = pruneCalendarProjectionCache(readCalendarProjectionCache(), window);
        if (!Object.keys(cache.days).length) {
          const live = currentTasks.filter(t => isProjectedCalendarEvent(t, { multiUserEnabled }));
          if (live.length) {
            cache = absorbCalendarWindow(cache, live, { ...window, multiUserEnabled });
            writeCalendarProjectionCache(cache);
          }
        }
        const input = calendarProjectionInput(cache, window);
        const projection = buildCalendarProjection(input.tasks, {
          today, deviceId: getDeviceId(), multiUserEnabled, days: input.days,
          userSyncId: multiUserEnabled ? meUserSyncId : null,
        });
        void publishBridgeCalendarProjection(projection, calendarProjectionHash(projection));
      } catch (e) {
        console.warn('[Obsidian] calendar projection build failed:', e);
      }

      // Gate (b), as amended: a direct→plugin transition ARCHIVES the
      // detector baseline (stamped with the transition time); both
      // directions clear the live one — see utils/obsidianBridgeMode.js,
      // and the reconcile in the direct branch below.
      recordBridgeMode(authoritative ? 'plugin' : 'direct');
      // Bridge stream (Phase 6): once per cycle, refresh the pairing-meta
      // discovery (it also gates the emit sites), retry anything the emit
      // sites left queued, and (re)publish the config row the plugin's
      // observation scope reads. All fail-silent and paired-gated inside —
      // on an unpaired vault they are no-ops. FORCED past the cache TTL
      // while authoritative: on the authority rising edge a stale NEGATIVE
      // cache (written by the last pre-pairing cycle) would otherwise gate
      // emits off for up to a TTL while direct writes are already stopped —
      // a systematic silent-drop window after every pairing. While
      // authoritative the meta is load-bearing for every write, so the
      // per-cycle refresh is the honest cadence.
      void getBridgePairingMeta({ force: authoritative }).then(() => flushBridgeOutbox());
      void publishBridgeConfig({
        dailyNotesPath: obsidianConfig?.dailyNotesPath || '',
        dailyNotePattern: obsidianConfig?.dailyNotePattern || 'yyyy-MM-dd',
        taskHeading: obsidianConfig?.taskHeading || defaultTaskHeading,
        // Carries the §3.9 block-id write release to the plugin, which gates
        // normalize-then-observe (§3.10 ruling 7) on it — see
        // publishBridgeConfig. Read fresh each cycle so a release flip
        // reaches the plugin within one config republish.
        blockIdWrites: blockIdWritesEnabled(),
      });

      // Deletion tombstones apply to BOTH inbound sources (they record
      // past observed deletions; honoring them is not detecting new ones).
      // Every WRITE of this bundle below goes through commitObsidianTombstones,
      // which re-reads storage first (audit fix M11): this copy is held across
      // multi-second awaits, and a peer's tombstone the engine applies in
      // that window must not be clobbered by it.
      let tombstones = {};
      try { tombstones = JSON.parse(localStorage.getItem('day-planner-deleted-obsidian-keys') || '{}'); } catch { tombstones = {}; }

      if (authoritative) {
        // ── Plugin-mode inbound: apply the observation stream ───────────
        // Observations flow through the SAME per-note pipeline as a scan
        // (utils/obsidianBridgeInbound.js), then through the same merge
        // helpers. The VAULT-WIDE deletion detector does NOT run —
        // observations can never establish scan completeness — but each
        // observation IS complete at the grain of its one note, so
        // NOTE-SCOPED deletion inference runs below instead
        // (utils/obsidianNoteScopedDeletions.js): a task claiming to live
        // in an observed note whose parse no longer carries its id or hint
        // is tombstoned through the existing deletedObsidianKeys LWW
        // channel, stamped at the observation's mtime, after the WALL-CLOCK
        // confirmation hold (≥90s of continuous absence plus a subsequent
        // complete fetch — never a cycle count; see the util's header for
        // the 2026-08-31 lesson). What remains conservative: notes never
        // observed while paired still report nothing (§3.10 availability
        // note, as amended).
        // The cursor commits only after the merges are dispatched, so a
        // crash mid-cycle replays the batch — application is idempotent.
        const fetched = await fetchBridgeObservations();
        // The copy status rows passed in that fetch; the delivery probe runs
        // on its own schedule. Both feed the alarms said at cycle end.
        await surfaceBridgeFleet();
        if (fetched) {
          inboundFailuresRef.current = 0;
          // The index of reported note paths (utils/reportedNoteIndexStore.js)
          // takes the paths this pull already decrypted, under its own
          // cursor: the commit below is not touched, and the cycle does not
          // wait. Holding, where a task panel reads the index, an index this
          // pull does not continue (or one never completed) lists from its
          // own seq, once from zero.
          void noteCyclePathListing(fetched.pathListing, { catchUp: holding });
          // THE LISTS AS THEY ARE NOW, not as they were before the fetch.
          // currentTasks and currentInbox were read when the cycle began; the
          // awaits above take as long as the network does, and React hands
          // out a new array on every write, so a write made meanwhile is
          // missing from them. The per-note merge copies a task's schedule,
          // duration, priority and deadline from the copy it is given, and
          // the commit below takes those fields from the merge, so a stale
          // copy silently undid the write: a task scheduled over MCP while a
          // cycle was fetching went back to the inbox with its old length,
          // and when its own timed line was then observed it was scheduled
          // again from the line, at the right time, with that old length
          // (the durations that "kept reverting to 30"). Nothing awaits
          // between here and the commit, so these are the lists it commits to.
          const liveTasks = obsidianTasksRef.current;
          const liveInbox = obsidianInboxRef.current;
          const applied = fetched.observations.length
            ? applyBridgeObservations(fetched.observations, {
                existingTasks: liveTasks,
                existingInbox: liveInbox,
                dailyNotesPath: obsidianConfig?.dailyNotesPath || '',
                dailyNotePattern: obsidianConfig?.dailyNotePattern || 'yyyy-MM-dd',
                onTitleConflict,
                // Vault task scope (companion §6): the window for scoped notes
                // comes from the plugin's pairing-meta row.
                scope: cachedBridgePairingMeta()?.scope ?? null,
                today: dateToString(new Date()),
                // Project notes (companion §4.3, ruling H).
                projectByNotePath: projectByNotePath(projectsRef.current),
                projects: projectsRef.current,
                knownDailyNotes: dailyNotes ?? null,
                staleOwnWrite: (existing, observedRaw) => ownWritesRef.current.isStale(existing, observedRaw),
              })
            : null;

          // LATE-OBSERVATION GATE (spec 2.7 ruling, 2026-09-09; extended
          // 2026-09-17 to scoped notes and to the tasks parsed from a note):
          // judged at the head of the batch, before anything reads it, so a
          // stale report's text, tasks and mtime evidence never reach the
          // deletion inference, the bin restore or the merges. Keyed by date
          // for daily notes and by path for scoped ones; the parsed tasks of
          // a skipped note leave the batch and its scanned-id set, so the
          // app's own copies are retained untouched.
          if (applied) {
            const allMtimes = applied.noteMtimes
              ?? { ...noteMtimesFromDailyNotes(applied.dailyNotes), ...noteMtimesFromScopedNotes(applied.scopedNotes) };
            // A note read with a damaged line is applied but does not move the
            // gate's memory (utils/lateObservationGate.js).
            const gate = applyLateObservationGate(applied.dailyNotes, allMtimes, undefined, applied.scopedNotes, new Set(applied.damagedNotes || []));
            applied.dailyNotes = gate.dailyNotes;
            applied.scopedNotes = gate.scopedNotes;
            applied.noteMtimes = gate.noteMtimes;
            if (gate.skippedKeys.size) {
              applied.scheduledTasks = dropTasksOfSkippedNotes(applied.scheduledTasks, gate.skippedKeys);
              applied.inboxTasks = dropTasksOfSkippedNotes(applied.inboxTasks, gate.skippedKeys);
              const kept = [...applied.scheduledTasks, ...applied.inboxTasks];
              applied.scannedIds = new Set([
                ...kept.map((t) => String(t.id)),
                ...kept.filter((t) => t.obsidianLegacyId).map((t) => String(t.obsidianLegacyId)),
              ]);
            }
          }

          // PROJECT AND GOAL NOTES (companion §4.3, rulings A and F): the
          // plugin reports which note carries each entity's id key — on
          // link, rename (new path, same id), deletion (the note is missing;
          // the record keeps its path and is marked) and unlink. The record
          // is the synced locator; the key in the vault is the identity.
          if (applied?.links?.length) {
            const plan = planNoteLinkUpdates(applied.links, { projects: projectsRef.current, goals: goalsRef.current });
            for (const { id, updates } of plan.projects) updateProject?.(id, updates);
            for (const { id, updates } of plan.goals) updateGoal?.(id, updates);
          }

          // WITHDRAWAL (companion §6, ruling C): a note that left the scope
          // takes its tasks out of dayGLANCE — tombstoned through the
          // vault-origin channel at the withdrawal time, so every device
          // drops them; nothing is deleted in the vault and the stamps stay.
          // Re-entry re-imports under the same ids: the path is remembered
          // so its next scoped observation counts as fresh vault evidence
          // (its mtime alone may predate the withdrawal).
          if (applied?.withdrawn?.length) {
            const withdrawnAt = new Date().toISOString();
            const withdrawnPaths = new Set(applied.withdrawn);
            const ids = [...liveTasks, ...liveInbox]
              .filter(t => t?.importSource === 'obsidian' && withdrawnPaths.has(t.obsidianNotePath))
              .map(t => String(t.id));
            if (ids.length) {
              tombstones = commitObsidianTombstones(addObsidianTombstones({}, ids, withdrawnAt));
              console.info('[Obsidian] vault task scope: note(s) left the scope; withdrawing', ids.length, 'task(s):', applied.withdrawn.join(', '));
            }
            const store = readWithdrawnNotes();
            for (const p of applied.withdrawn) store[p] = withdrawnAt;
            writeWithdrawnNotes(store);
          }
          if (applied?.scopedNotes) {
            // A withdrawn note re-entering the scope: lift its evidence time
            // past the withdrawal so revival stamping re-admits its tasks.
            const store = readWithdrawnNotes();
            let touched = false;
            for (const [p, note] of Object.entries(applied.scopedNotes)) {
              if (!store[p]) continue;
              const lifted = new Date(Math.max(Date.parse(note.lastModified || 0) || 0, (Date.parse(store[p]) || 0) + 1000)).toISOString();
              applied.scopedNotes[p] = { ...note, lastModified: lifted };
              delete store[p];
              touched = true;
            }
            if (touched) writeWithdrawnNotes(store);
          }

          // NOTE-SCOPED DELETION INFERENCE (see the util's header for the
          // full rules). Runs on EVERY successful fetch — an empty fetch is
          // still complete knowledge that no pended id reappeared, so it
          // confirms the hold. Tombstones extend BEFORE the merges so a
          // commit drops its task this cycle, and they are stamped with the
          // observation's file mtime, never "now" — an app edit newer than
          // the note beats them under the channel's existing LWW rule.
          const batchScannedIds = applied ? applied.scannedIds : new Set();
          // THE CONTINUITY GUARD (audit fix C1 — rationale in the util's
          // header): the store carries when reconcile last ran; a gap beyond
          // the bound (app closed, mode flipped, plugin gone, re-pair)
          // restarts every pending clock, because "90s of absence" is only
          // evidence while something was watching. Without this, the first
          // fetch after a days-long discontinuity committed stale entries
          // as deletions of live tasks.
          const pendingStore = readPendingNoteDeletions();
          const pendingNoteDeletions = applyPendingContinuityGuard(pendingStore.entries, pendingStore.touchedAt);
          const liveObsidianIds = new Set(
            [...liveTasks, ...liveInbox].filter(t => t?.importSource === 'obsidian').map(t => String(t.id)));
          // A DELETED daily note is complete knowledge that none of its lines
          // exist (2026-09-05 finding: it used to be parked unread). Its tasks
          // enter the same wall-clock hold as any other absent line; the
          // note's own copy is tombstoned below at the deletion's stamp.
          const candidates = applied
            ? inferNoteScopedDeletionCandidates({
                observedNotes: { ...applied.dailyNotes, ...(applied.deletedDailyNotes || {}) },
                observedPaths: applied.scopedNotes,
                scannedIds: batchScannedIds,
                tasks: liveTasks,
                inbox: liveInbox,
              })
            : [];
          const { commits, nextPending } = reconcileNoteScopedDeletions({
            pending: pendingNoteDeletions,
            candidates,
            scannedIds: batchScannedIds,
            liveIds: liveObsidianIds,
          });
          if (commits.length) {
            let committed = {};
            for (const c of commits) committed = addObsidianTombstones(committed, [c.id], c.deletedAt);
            tombstones = commitObsidianTombstones(committed);
            // Loud on purpose: a deletion inference is the one action here
            // that removes user-visible data, and its evidence should be on
            // the record when it runs.
            console.warn(
              `Obsidian: ${commits.length} task line(s) confirmed removed from observed note(s) — tombstoning (LWW, stamped at note mtime):`,
              commits.map(c => `${c.id} [note ${c.noteDate}, mtime ${c.deletedAt}]`).join('; '));
          }
          if (candidates.length) {
            console.log('Obsidian: note-scoped deletion candidates pending wall-clock confirmation (>=90s + a subsequent fetch):',
              candidates.map(c => `${c.id} [note ${c.noteDate}]`).join('; '));
          }
          writePendingNoteDeletions(nextPending);

          if (applied) {
            // BIN-VERSUS-VAULT (§3.10 ruling 5): an observed line whose task
            // sits in the recycle bin restores it, visibly. In plugin mode
            // this fires when the note is next OBSERVED — observations are
            // per-changed-note, so a binned task whose note never changes
            // waits for the next direct-mode scan (the same availability
            // bound as deletion detection; §3.10's availability note).
            const binRestore = restoreBinnedVaultTasks({
              recycleBin: recycleBinRef.current,
              scheduledTasks: applied.scheduledTasks,
              inboxTasks: applied.inboxTasks,
              liveIds: liveObsidianIds, // the live-copy guard (ruling 5 correction)
              // A line the app asked to cancel restores only on a note
              // written since (obsidianBinRestore.js, the one exception).
              noteMtimes: applied.noteMtimes,
            });
            if ((binRestore.restored.length || binRestore.superseded.length) && setRecycleBin) {
              const dropIds = new Set([...binRestore.restored, ...binRestore.superseded].map(r => r.id));
              setRecycleBin(prev => (prev || []).filter(t => !dropIds.has(String(t.id))));
              binRestores.push(...binRestore.restored);
              if (binRestore.superseded.length) {
                console.info('[Obsidian] bin entries superseded by a live copy of the same task (dropped, not restored):',
                  binRestore.superseded.map(s => `${s.id} "${s.title}"`));
              }
            }
            const deletedDates = Object.entries(applied.deletedDailyNotes || {});
            if (deletedDates.length) {
              let deletedNotes = {};
              for (const [date, note] of deletedDates) deletedNotes = addObsidianTombstones(deletedNotes, [date], note.lastModified);
              tombstones = commitObsidianTombstones(deletedNotes);
              console.info('[Obsidian] daily note(s) deleted in the vault; their copies drop now, their tasks after the confirmation hold:', deletedDates.map(([d]) => d).join(', '));
            }
            // The observed notes' mtimes are the revival evidence (§3.10
            // ruling 6): a scanned line whose tombstone predates its note's
            // mtime is re-admitted with lastModified lifted to that mtime.
            // Real mtimes only (audit fix M10): a note the plugin reported
            // without an mtime is no revival evidence at all.
            // The late-observation gate ran at the head of this batch: the
            // notes, the parsed tasks and the mtime evidence here are the
            // fresh ones. Same rule on the direct-scan path below.
            setDailyNotes(prev => mergeObsidianDailyNotes(prev, applied.dailyNotes, tombstones));
            const observedNoteMtimes = applied.noteMtimes;
            // FIRST-IMPORT ASSIGNMENT (utils/obsidianUserScope.js): a task new
            // to the app is the vault's viewer's — here the pairing meta's
            // user, since every device on the account applies this stream.
            const viewer = vaultViewerFor({ authoritative: true, meta: cachedBridgePairingMeta() });
            const known = knownTaskIds(liveTasks, liveInbox, recycleBinRef.current);
            const scheduledIn = assignVaultViewer(binRestore.scheduledTasks, { viewer, knownIds: known });
            const inboxIn = assignVaultViewer(binRestore.inboxTasks, { viewer, knownIds: known });
            // Each list is given the other as it stood BEFORE this commit, so
            // a task the batch moves between them keeps its app-only fields
            // (mergeObsidianTasks). Copied first: the second merge must not
            // see the first one's result.
            const inboxBefore = [...liveInbox];
            const tasksBefore = [...liveTasks];
            setTasks(prev => mergeObsidianTasks(prev, scheduledIn, applied.scannedIds, preserveObsidianAppFields, tombstones, observedNoteMtimes, inboxBefore));
            setUnscheduledTasks(prev => mergeObsidianTasks(prev, inboxIn, applied.scannedIds, preserveObsidianAppFields, tombstones, observedNoteMtimes, tasksBefore));
            // Refresh the writeback snapshot for the OBSERVED tasks only —
            // observations are per-note, so untouched entries stay put.
            // This is also how this device's own emitted writes settle
            // their bookkeeping: the plugin applies the intent, the file
            // comes back as an observation, and the existing adoption
            // machinery (title ownership, ^dg- identity) absorbs it exactly
            // like another device's write.
            const snap = obsidianPrevTaskStateRef.current;
            const beforeById = new Map([...tasksBefore, ...inboxBefore].map(t => [String(t?.id), t]));
            for (const t of [...binRestore.scheduledTasks, ...binRestore.inboxTasks]) {
              // A change the app made and has not written yet (one made while
              // this cycle ran: the writeback is held until it ends) keeps
              // its entry, or the refresh would record it as written.
              if (hasUnwrittenChange(snap[t.id], beforeById.get(String(t.id)))) continue;
              // A line whose time differs from DG's is recorded with the
              // LINE's time, so the writeback enforces DG's (see the helper).
              snap[t.id] = writebackSnapshotEntry(t, applied.lineSchedule);
            }
            // STAMP ON SIGHT (spec §3.10, identity-versus-content): an
            // imported untagged line should acquire its ^dg- identity on
            // first import, not on its next edit — the stamp is emitted by
            // the writeback effect (the ONE emit site, so gate (a)'s
            // commit-on-enqueue rule rides unchanged), but that effect's
            // run for THIS merge is skipped by the sync-in-progress guard
            // and would otherwise wait for an arbitrary later task change.
            // Nudge one writeback pass after the cycle ends (the finally
            // below) whenever stampable tasks exist. Self-limiting: once
            // stamped, nothing here matches and the nudge stops firing.
            if (blockIdWritesEnabled()
              && [...binRestore.scheduledTasks, ...binRestore.inboxTasks, ...liveTasks, ...liveInbox]
                .some(t => t?.importSource === 'obsidian' && t.obsidianRawTitle && !t.obsidianBlockId)) {
              nudgeWriteback = true;
            }
          } else if (commits.length) {
            // No observations this batch, but the hold just confirmed
            // deletions — apply the tombstones to state now rather than on
            // the next row-bearing merge. An empty scanned set retains
            // everything except the newly tombstoned.
            setTasks(prev => mergeObsidianTasks(prev, [], new Set(), preserveObsidianAppFields, tombstones));
            setUnscheduledTasks(prev => mergeObsidianTasks(prev, [], new Set(), preserveObsidianAppFields, tombstones));
          }
          if (fetched.maxSeq) commitBridgeObservationCursor(fetched.maxSeq);
          await finishObsidianCycle(syncStart, titleConflicts, binRestores);
        } else {
          // No fetch = no inbound this cycle (audit low). The stream is the
          // only inbound while the plugin is authoritative, so this is not
          // a successful sync: "last synced" stays where it was, the
          // task-write latch stays set, and the state shows — a dead stream
          // used to finish green. The next successful cycle clears it
          // through finishObsidianCycle like any other channel error.
          const reason = lastBridgeInboundFailure();
          const verdict = inboundFailureNotice(reason, inboundFailuresRef.current);
          inboundFailuresRef.current = verdict.count;
          if (verdict.hold) {
            // The root key is not loaded yet (first cycle after launch):
            // not a failure, nothing shown, the next cycle reads normally.
            console.info('[Obsidian] plugin-mode cycle held: the vault key is not loaded yet; last synced left unchanged.');
          } else {
            console.warn(`[Obsidian] plugin-mode cycle read no observations (${reason || 'unknown'}, ${verdict.count} in a row); last synced left unchanged.`);
            if (verdict.notice && !restoreErrorRef.current) {
              setObsidianSyncError(verdict.notice === 'rate-limited' ? BRIDGE_INBOUND_RATE_LIMITED_ERROR : BRIDGE_INBOUND_UNAVAILABLE_ERROR);
              setObsidianSyncStatus('error');
            }
          }
        }
        return;
      }

      const result = isNative
        ? await syncObsidianVaultNative(
            obsidianConfig?.dailyNotesPath || '',
            OBSIDIAN_IMPORT_WINDOW_DAYS,
            currentTasks,
            currentInbox,
            onTitleConflict,
          )
        : await syncObsidianVault(
            obsidianVaultHandleRef.current,
            obsidianConfig?.dailyNotesPath || '',
            OBSIDIAN_IMPORT_WINDOW_DAYS,
            currentTasks,
            currentInbox,
            obsidianConfig?.dailyNotePattern || 'yyyy-MM-dd',
            onTitleConflict,
          );

      // A successful DIRECT scan clears the note-scoped deletion pending set
      // (audit fix C1, second closure — rationale in the util's header): a
      // vault-wide scan is strictly stronger evidence than any observation
      // batch. Every pended id the scan finds is rescued by definition, and
      // every id it doesn't find is the vault-wide detector's jurisdiction
      // (below), with its own completeness guards and channel. Dropping the
      // entries is conservative — they re-infer from fresh evidence if
      // plugin mode resumes with the line still gone.
      try { localStorage.removeItem(PENDING_NOTE_DELETIONS_KEY); } catch { /* storage unavailable */ }

      // Keys this device's scan produced: daily-note dates + task ids (across BOTH
      // task lists, so a task that moved scheduled↔inbox counts as scanned and
      // isn't retained as a stale duplicate in the list it left).
      const allScannedTasks = [...result.scheduledTasks, ...result.inboxTasks];
      const scannedObsidianIds = new Set([
        ...allScannedTasks.map(t => String(t.id)),
        // Transition bridge (Phase 2): a ^dg- tagged line also "accounts for"
        // the content-derived id it would have had untagged. Including the
        // hint means the old id of a freshly-stamped line is neither retained
        // as a ghost copy (mergeObsidianTasks treats it as scanned) nor
        // reported to the deletion detector as missing — a rename is not a
        // deletion, and a burst of stampings must not trip the detector's
        // incomplete-scan threshold.
        ...allScannedTasks.filter(t => t.obsidianLegacyId).map(t => String(t.obsidianLegacyId)),
      ]);
      const scannedKeys = [...Object.keys(result.dailyNotes), ...scannedObsidianIds];
      // Dates for block-id task keys (obsidian-dg-…), which — unlike legacy
      // ids — carry no date of their own. The deletion detector needs a date
      // to tell "aged out of the scan window" from "deleted"; without one it
      // conservatively never tombstones, which would silently break deletion
      // propagation for every tagged task. A tagged task is visible exactly
      // while its daily note is in the window, so the note's date is the
      // honest answer.
      const scannedKeyDates = {};
      for (const t of allScannedTasks) {
        if (t.obsidianBlockId && t.obsidianFileDate) scannedKeyDates[String(t.id)] = t.obsidianFileDate;
      }

      // Option 1 — DELETION DETECTION (conservative). Diff this device's current
      // scan against what it scanned last time; keys it previously saw and no
      // longer sees were genuinely removed from the vault → tombstone them (synced,
      // so every device stops re-adding them). Only items THIS device scanned can
      // be reported, and an empty/large-drop scan is treated as incomplete and
      // reports nothing — so a not-yet-downloaded or partial vault can't delete
      // real data. See utils/obsidianDeletions.js. (Tombstones were read
      // above, shared with the plugin-mode branch.)
      let lastScanned = [];
      try { lastScanned = JSON.parse(localStorage.getItem('day-planner-obsidian-last-scanned') || '[]'); } catch { lastScanned = []; }
      // Sidecar of the PREVIOUS scan's key→date map — dates the missing-key
      // check below against the scan the keys actually came from. Absent (first
      // run after upgrade, or cleared storage) every dg key is conservatively
      // excluded from deletion detection for one cycle, exactly like any other
      // undatable key.
      let lastScannedDates = {};
      try { lastScannedDates = JSON.parse(localStorage.getItem('day-planner-obsidian-last-scanned-dates') || '{}'); } catch { lastScannedDates = {}; }
      // The scan only reads notes/tasks within the fixed Obsidian window of today
      // (OBSIDIAN_IMPORT_WINDOW_DAYS, src/obsidian.js), so notes aging out of that
      // window must NOT be mistaken for deletions. Use the SAME helper the scan uses
      // so the two windows can't drift.
      const obsidianCutoff = obsidianWindowCutoffDate(OBSIDIAN_IMPORT_WINDOW_DAYS);
      const { deletions, skipped } = detectObsidianDeletions(lastScanned, scannedKeys, obsidianCutoff, { keyDates: lastScannedDates });
      if (deletions.length) {
        // PROVENANCE (see utils/retiredTaskIds.js): THIS site is the
        // detector-observed vanish. It saw a key disappear and knows NEITHER
        // user intent NOR a successor (an untagged line retitled in the vault
        // is indistinguishable from delete+create by construction), so it
        // writes deletedObsidianKeys — the conservative, LWW-revivable
        // channel — and never retiredTaskIds (commit-that-renames) or
        // deletedTaskIds (user-pressed delete).
        tombstones = commitObsidianTombstones(addObsidianTombstones({}, deletions, new Date().toISOString()));
      }
      // Only advance the baseline on a scan we trusted — a skipped (incomplete) scan
      // leaves lastScanned intact so the next clean scan can still catch the delete.
      // The dates sidecar advances with it, in lockstep.
      if (!skipped) {
        localStorage.setItem('day-planner-obsidian-last-scanned', JSON.stringify(scannedKeys));
        localStorage.setItem('day-planner-obsidian-last-scanned-dates', JSON.stringify(scannedKeyDates));
      }

      // ARCHIVE RECONCILE (gate b, amended): if this device spent time in
      // plugin mode, its pre-pairing baseline is waiting in the archive —
      // run the SAME detector against this fresh scan so deletions made in
      // the vault while paired still propagate. The reconcile applies its
      // own guards (window cutoff, empty-scan, drop-too-large → archive
      // kept for the next scan) and its tombstones are stamped with the
      // ARCHIVE time, never now — anything touched since the device
      // entered plugin mode beats them under the existing LWW rule, so a
      // month-late detection can only drop rows untouched since before the
      // paired window. Runs before the merges below so the tombstones
      // apply this cycle.
      const reconciled = reconcileArchivedBaseline(scannedKeys, obsidianCutoff);
      if (reconciled && !reconciled.skipped && reconciled.deletions.length) {
        tombstones = commitObsidianTombstones(addObsidianTombstones({}, reconciled.deletions, reconciled.archivedAt));
      }

      // Update daily notes — MERGE the scan in, don't replace. Replacing deletes
      // any note this device's vault lacks (different vault, shorter retention, or
      // no Obsidian at all), which another device then re-adds → an endless
      // cross-device delete↔re-add loop (measured via [pull] DELETE dailyNotes:… ↔
      // new dailyNotes:…). Merge keeps other devices' dates, carries the prior
      // lastModified forward for unchanged text, and honors deletion tombstones so
      // a genuine vault deletion still propagates. See mergeObsidianDailyNotes.
      // The scanned notes' mtimes carry the revival evidence (§3.10 ruling 6),
      // so a verbatim re-creation revives on a direct scan exactly as it does
      // on an observation.
      // Real mtimes only (audit fix M10): the native scan's "now" fallback for
      // an old bridge build is a note-text stamp, not the vault's statement
      // time, so it is excluded from the evidence (result.noteMtimes).
      const scannedNoteMtimesAll = result.noteMtimes ?? noteMtimesFromDailyNotes(result.dailyNotes);
      // LATE-OBSERVATION GATE (spec 2.7 ruling, 2026-09-09): this device's
      // own copy can lag an observation it already applied (Obsidian Sync
      // behind); an older mtime is stale evidence here too, one rule for
      // both paths.
      const scanGate = applyLateObservationGate(result.dailyNotes, scannedNoteMtimesAll, undefined, null, new Set(result.damagedNotes || []));
      setDailyNotes(prev => mergeObsidianDailyNotes(prev, scanGate.dailyNotes, tombstones));
      // The tasks parsed from a skipped note are stale too (2026-09-17):
      // they leave the merge and the snapshot, and their ids leave the
      // MERGE's scanned set so the app's copies are retained. The deletion
      // detector above already ran on the full key set, so nothing reads as
      // removed from the vault.
      const scanScheduled = dropTasksOfSkippedNotes(result.scheduledTasks, scanGate.skippedKeys);
      const scanInbox = dropTasksOfSkippedNotes(result.inboxTasks, scanGate.skippedKeys);
      const mergeScannedIds = scanGate.skippedKeys.size
        ? new Set([...scanScheduled, ...scanInbox].flatMap((t) => [String(t.id), ...(t.obsidianLegacyId ? [String(t.obsidianLegacyId)] : [])]))
        : scannedObsidianIds;

      // BIN-VERSUS-VAULT (§3.10 ruling 5): a scanned line whose task sits in
      // the recycle bin restores it — the vault controls task existence, and
      // this makes the win VISIBLE (notes record + toast) instead of the old
      // silent shape, where the bin copy's fresher delete stamp sent the
      // epoch-stamped re-import back through the cross-list reconciler every
      // cycle (a #1455-class delete/resupply loop). The restored copy rides
      // the scanned slot through the normal merges below.
      const binRestore = restoreBinnedVaultTasks({
        recycleBin: recycleBinRef.current,
        scheduledTasks: scanScheduled,
        inboxTasks: scanInbox,
        // The live-copy guard (ruling 5 correction): ids live in app state,
        // either list, are binned DUPLICATES, never restore candidates.
        liveIds: new Set(
          [...(obsidianTasksRef.current || []), ...(obsidianInboxRef.current || [])]
            .filter(t => t?.importSource === 'obsidian').map(t => String(t.id))),
        // A line the app asked to cancel restores only on a note written
        // since (obsidianBinRestore.js, the one exception).
        noteMtimes: scanGate.noteMtimes,
      });
      if ((binRestore.restored.length || binRestore.superseded.length) && setRecycleBin) {
        const dropIds = new Set([...binRestore.restored, ...binRestore.superseded].map(r => r.id));
        setRecycleBin(prev => (prev || []).filter(t => !dropIds.has(String(t.id))));
        binRestores.push(...binRestore.restored);
        if (binRestore.superseded.length) {
          console.info('[Obsidian] bin entries superseded by a live copy of the same task (dropped, not restored):',
            binRestore.superseded.map(s => `${s.id} "${s.title}"`));
        }
      }

      // Update tasks/inbox — same merge-not-replace + honor-tombstones rule; RETAIN
      // prior Obsidian tasks this scan didn't produce (another device's vault),
      // drop only those with a deletion tombstone. See mergeObsidianTasks.
      // Revival evidence without the dates the late-observation gate dropped.
      const scannedNoteMtimes = scanGate.noteMtimes;
      // FIRST-IMPORT ASSIGNMENT (utils/obsidianUserScope.js): on direct
      // access the vault is on this device, so the viewer is this device's
      // user. Known tasks keep the app's own assignment.
      const directViewer = vaultViewerFor({ authoritative: false, multiUserEnabled, meUserSyncId });
      const directKnown = knownTaskIds(currentTasks, currentInbox, recycleBinRef.current);
      const scheduledIn = assignVaultViewer(binRestore.scheduledTasks, { viewer: directViewer, knownIds: directKnown });
      const inboxIn = assignVaultViewer(binRestore.inboxTasks, { viewer: directViewer, knownIds: directKnown });
      // The other list as it stands now, read after the scan and copied
      // before either merge runs: see the stream path above.
      const otherInbox = [...(obsidianInboxRef.current || [])];
      const otherTasks = [...(obsidianTasksRef.current || [])];
      setTasks(prev => mergeObsidianTasks(prev, scheduledIn, mergeScannedIds, preserveObsidianAppFields, tombstones, scannedNoteMtimes, otherInbox));
      setUnscheduledTasks(prev => mergeObsidianTasks(prev, inboxIn, mergeScannedIds, preserveObsidianAppFields, tombstones, scannedNoteMtimes, otherTasks));

      // Snapshot the fresh task state so the writeback effect doesn't re-trigger
      const snapshot = {};
      for (const t of [...binRestore.scheduledTasks, ...binRestore.inboxTasks]) {
        // A line whose time differs from DG's is recorded with the LINE's
        // time, so the writeback enforces DG's (owned-schedule enforcement).
        snapshot[t.id] = writebackSnapshotEntry(t, result.lineSchedule);
      }
      obsidianPrevTaskStateRef.current = snapshot;

      await finishObsidianCycle(syncStart, titleConflicts, binRestores);
    } catch (err) {
      console.error('Obsidian sync error:', err);
      setObsidianSyncError(err.message);
      setObsidianSyncStatus('error');
      // The scan error owns the channel now — release the task-write latch so
      // a later write failure can re-report rather than being swallowed.
      taskWriteErrorRef.current = null;
      // Access-loss errors (revoked SAF grant, dead iOS bookmark — the #1461
      // read contract throws these with the fix in the message) PERSIST: they
      // are the user's only signal and don't heal on their own. Everything
      // else keeps the longstanding transient flash.
      if (!isVaultAccessLossError(err.message)) {
        setTimeout(() => setObsidianSyncStatus(s => s === 'error' ? 'idle' : s), 5000);
      }
    } finally {
      obsidianSyncInProgressRef.current = false;
      // Identity-only poke: re-runs the writeback effect now that the guard
      // is down. Two reasons to fire (audit fix M1 added the second): the
      // plugin-mode stamp nudge (stamp-on-sight acts this cycle instead of
      // riding the next unrelated task change), and a writeback pass the
      // in-progress guard SKIPPED mid-cycle — that pass may carry a user
      // change made during the cycle's ≥2s window, which otherwise stayed
      // unwritten (vault silently stale) until the task list next changed.
      // Content is untouched; a pass with nothing to diff is a no-op, so
      // this cannot loop.
      if (nudgeWriteback || writebackPendingRef.current) {
        // Consume the marker at poke time (the poked pass would clear it
        // anyway; consuming here keeps one skip = one poke even if the
        // effect never runs, e.g. the hook unmounted mid-cycle).
        writebackPendingRef.current = false;
        setTasks(prev => (prev || []).slice());
      }
      notifyNativeReady();
    }
  };

  // ── SSE → OBSIDIAN CYCLE (Phase 7 groundwork) ───────────────────────────
  // Bridge-row writes advance the account seq and already reach this app as
  // /events nudges (useVaultEventStream); this is the missing route from
  // those nudges to the observation-consuming cycle, replacing "wait for
  // the 5-minute poll or a visibility flip" with seconds. PACING, because
  // trigger-speed loops have burned this project twice (#1455 ×2):
  //  • the shared coalescer already debounces micro-bursts (400ms) and
  //    suppresses this device's own write echoes by exact ack identity —
  //    our stamps/intents/config publishes never wake a cycle; the PLUGIN's
  //    writes are peer writes whose nudges we want (its observations);
  //  • the APP TAG on activity frames (2026-09-05) keeps this cycle asleep
  //    for DB-tier and intents nudges outright (useVaultEventStream's
  //    kindFilter) — they no longer reach this function; an untagged frame
  //    from an older server still does, and takes the path below unchanged;
  //  • a cheap PROBE (pendingBridgeObservations: one list page, prefix
  //    check, no crypto) gates the wake — bridge-namespace writes that are
  //    not observations (a peer device's intents, the plugin's intent-row
  //    soft-deletes, meta rows) cost one GET and run no cycle, no merges,
  //    no status flash;
  //  • a hard MIN GAP between nudged cycles, trailing-coalesced: nudges
  //    inside the gap collapse into one run at gap end;
  //  • a nudge landing while a cycle is in flight retries after the gap
  //    (performObsidianSync's in-progress guard DROPS overlapping calls, so
  //    without the retry a burst's tail would wait for the poll);
  //  • loop safety by construction: a nudged cycle that finds nothing
  //    performs reads only — no seq advance, no self-nudge; one that emits
  //    writes records its own acks, which the coalescer suppresses.
  // Gated on plugin authority (observations are only consumed while
  // paired-and-fresh; a direct-mode device's inbound is its own scan) and
  // on the enabled flag. The 5-minute poll and visibility flips stay
  // untouched as the correctness floor — SSE here is additive, exactly as
  // it is for the DB drains.
  // 20 s, up from 5 s (2026-10-04): on a household fleet behind one address
  // the probe-per-nudge was a measurable share of the server's per-IP
  // budget. The first nudge after quiet still runs at once; only the
  // trailing runs of a burst space out, and the poll floor stands beneath.
  const OBSIDIAN_NUDGE_MIN_GAP_MS = 20_000;
  const obsidianNudgeRef = useRef({ timer: null, lastRunAt: 0 });
  const runNudgedObservationCycle = async () => {
    const st = obsidianNudgeRef.current;
    if (obsidianSyncInProgressRef.current) {
      // A cycle (poll, visibility, manual, or a prior nudge) is mid-flight —
      // it may not consume rows that land after its fetch. Retry after the
      // gap; each retry is one cheap probe until it lands.
      if (!st.timer) {
        st.timer = setTimeout(() => { st.timer = null; void runNudgedObservationCycle(); }, OBSIDIAN_NUDGE_MIN_GAP_MS);
      }
      return;
    }
    st.lastRunAt = Date.now();
    let pending = false;
    try { pending = await pendingBridgeObservations(); } catch { pending = false; }
    if (!pending) return;
    await performObsidianSync();
  };
  const nudgeObsidianObservations = () => {
    if (isTrayMode || !obsidianConfig?.enabled) return;
    if (!isStreamPosture(bridgeHeartbeatRef.current)) return;
    const st = obsidianNudgeRef.current;
    if (st.timer) return; // a run is already scheduled — coalesce into it
    const wait = Math.max(0, st.lastRunAt + OBSIDIAN_NUDGE_MIN_GAP_MS - Date.now());
    st.timer = setTimeout(() => { st.timer = null; void runNudgedObservationCycle(); }, wait);
  };

  // Wikilink suggestions and the unportable-name check from the native vault
  // listing. One run at a time: a resume during a slow walk joins it.
  const nativeNoteListRef = useRef(null);
  const applyNativeNoteList = () => {
    if (nativeNoteListRef.current) return;
    nativeNoteListRef.current = nativeListNotesAsync('').then((notes) => {
      if (!notes) return;
      setWikilinkCandidates(notes.map(p => p.split('/').pop().replace(/\.md$/i, '')).sort((a, b) => a.localeCompare(b)));
      setUnportableVaultFiles?.(classifyVaultPaths(notes));
    }).catch(() => {}).finally(() => { nativeNoteListRef.current = null; });
  };

  // Obsidian sync: restore vault handle on mount and do initial sync
  useEffect(() => {
    if (isTrayMode || !dataLoaded) return;
    if (isNativeApp()) {
      // Native app: vault is configured natively — detect and auto-enable
      try {
        const cfg = nativeGetVaultConfig();
        if (cfg?.configured) {
          obsidianVaultHandleRef.current = 'native';
          if (!obsidianConfig?.enabled) {
            setObsidianConfig({ enabled: true, dailyNotesPath: cfg.folder || '', newNotesFolder: cfg.newNotesFolder || 'dayGLANCE', dailyNotePattern: cfg.pattern || 'yyyy-MM-dd' });
          }
          // notifyNativeReady() is called in performObsidianSync's finally block
          performObsidianSync();
          // Populate wikilink autocomplete candidates from the vault index,
          // off the JS thread (a whole-vault walk; see nativeListNotesAsync).
          applyNativeNoteList();
        } else {
          // No Obsidian configured — release the splash immediately
          notifyNativeReady();
        }
      } catch (err) {
        console.error('Obsidian: failed to read native vault config', err);
        notifyNativeReady();
      }
      return;
    }
    if (!obsidianConfig?.enabled) return;
    (async () => {
      try {
        const handle = await tryRestoreVaultAccess();
        if (!handle) {
          // Configured but not restorable (an expired browser permission, a
          // desktop vault never re-picked): lost until a sync re-acquires it.
          // Unless a handle arrived meanwhile (the folder was just picked).
          if (!obsidianVaultHandleRef.current) {
            noteVaultAccess('lost');
            sayVaultLost();
          }
        } else {
          obsidianVaultHandleRef.current = handle;
          performObsidianSync();
          scanVaultNotes(handle).then(({ names, unportable }) => { setWikilinkCandidates(names); setUnportableVaultFiles?.(unportable); }).catch(() => {});
        }
      } catch (err) {
        console.error('Obsidian: failed to restore vault access', err);
      }
    })();
    // Keyed on dataLoaded + enabled. performObsidianSync/notifyNativeReady are
    // recreated per render and read at call time; vault refs are read via
    // .current, so they are intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataLoaded, obsidianConfig?.enabled]);

  // Obsidian sync: on visibility change (user switches back from Obsidian / native settings)
  useEffect(() => {
    if (isTrayMode) return;
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (isNativeApp()) {
        // Re-check in case user just configured the vault in native settings
        try {
          const cfg = nativeGetVaultConfig();
          if (cfg?.configured) {
            obsidianVaultHandleRef.current = 'native';
            if (!obsidianConfig?.enabled) {
              setObsidianConfig({ enabled: true, dailyNotesPath: cfg.folder || '', newNotesFolder: cfg.newNotesFolder || 'dayGLANCE', dailyNotePattern: cfg.pattern || 'yyyy-MM-dd' });
            }
            performObsidianSync();
            // The vault listing for wikilink suggestions, on every return to
            // the app: off the JS thread on Android, after the next paint
            // elsewhere (a blocking walk mid-render blanked the screen on
            // resume, and on a large vault held every tap that followed).
            applyNativeNoteList();
          }
        } catch {}
        return;
      }
      // Gated on Obsidian being turned on, as the poll is: an unconfigured
      // device has no vault to sync or to report lost.
      if (!obsidianConfig?.enabled) return;
      // Deliberately NOT gated on a connected handle: performObsidianSync
      // re-acquires a lost one itself (see its null-handle branch), so a vault
      // that failed restore at startup reconnects when the user comes back.
      performObsidianSync();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
    // performObsidianSync/setObsidianConfig are read at call time; keyed on
    // enabled. Vault state is read via refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obsidianConfig?.enabled]);

  // Obsidian sync: poll every 5 minutes while open
  useEffect(() => {
    if (isTrayMode || !obsidianConfig?.enabled) return;
    // Deliberately NOT gated on a connected handle — same reason as the
    // visibility handler above: the poll is also the retry path for a vault
    // on a slow-mounting drive or network share. A still-missing vault costs
    // one silent restore attempt per tick and produces no error state.
    const timer = setInterval(() => {
      performObsidianSync();
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
    // performObsidianSync is read at call time; the poll is keyed on enabled,
    // and the vault handle is read via its ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obsidianConfig?.enabled]);

  // Keep always-fresh refs so the interval-triggered performObsidianSync never reads stale state.
  useEffect(() => { obsidianTasksRef.current = tasks; }, [tasks, obsidianTasksRef]);
  useEffect(() => { obsidianInboxRef.current = unscheduledTasks; }, [unscheduledTasks, obsidianInboxRef]);

  // Obsidian writeback: detect completion/scheduling/title changes and write back to vault
  useEffect(() => timeSync('obsidian writeback pass', () => {
    if (isTrayMode || !obsidianConfig?.enabled || !obsidianVaultHandleRef.current) return;
    // Skip writeback while a sync is replacing the task arrays — but leave a
    // marker so the cycle's finally re-runs this pass (audit fix M1): the
    // skipped run may carry a USER change, and without the re-poke it sat
    // unwritten until the next unrelated task change.
    if (obsidianSyncInProgressRef.current) { writebackPendingRef.current = true; return; }
    writebackPendingRef.current = false;

    // USER SCOPE (utils/obsidianUserScope.js): only tasks visible to the
    // vault's viewer are written, so another member's tasks never land in
    // this person's notes. The viewer is this device's user on direct access
    // and the pairing meta's user when the plugin is authoritative.
    const writeViewer = vaultViewerFor({
      authoritative: isStreamPosture(bridgeHeartbeatRef.current),
      meta: cachedBridgePairingMeta(), multiUserEnabled, meUserSyncId,
    });
    // NON-DAILY TASKS (companion §6, ruling F) are plugin-only: their writes
    // are intents, so they enter the writeback only while the plugin is
    // authoritative. In direct mode they are left out of the pass — and out
    // of its snapshot — rather than handed to a date-addressed writer that
    // cannot locate them.
    const noteTasksWritable = isStreamPosture(bridgeHeartbeatRef.current);
    const allObsidian = [...tasks, ...unscheduledTasks]
      .filter(t => t.importSource === 'obsidian' && t.obsidianRawTitle && visibleToViewer(t, writeViewer)
        && (noteTasksWritable || !t.obsidianNotePath));
    const prev = obsidianPrevTaskStateRef.current;
    const isNative = obsidianVaultHandleRef.current === 'native';
    // ── ARBITRATION (§3.2, Phase 6 PR 3) — gate (a): emit-in-same-tick ────
    // When the plugin is authoritative, the intent emission below IS the
    // write: the same tick that detects a change hands it to the transport
    // instead of the direct writer, so there is no "skipped write" state
    // for the snapshot to advance past — every advance is backed by exactly
    // one action. The authority answer is at most one sync cycle old
    // (refreshed per cycle); a write that lands through the WRONG side
    // during that window is harmless by construction — both writers
    // produce byte-identical output (the PR 2 convergence pins).
    // Launch-on-write debounce across the flip: nothing to cancel here —
    // suppression is evaluated at FIRE time against a fresh heartbeat read
    // (electron/obsidianLaunch.ts, Android arm chokepoint), and a fresh
    // AND paired heartbeat is by definition fresh, so any debounce armed
    // just before the flip suppresses itself when it fires.
    // Android SafeReplace note: with direct writes stopped, a stray .tmp
    // from a write that crashed just before the flip stays in the vault
    // until the next direct-mode write touches that note (the retry rides
    // vault touches). Benign leftover, invisible to Obsidian, cleaned on
    // the next direct cycle — accepted.
    // Posture, not raw authority (the 2026-09-06 ruling): a paired vault
    // with Obsidian closed here HOLDS, and its writes are intents.
    const authoritative = isStreamPosture(bridgeHeartbeatRef.current);

    // Write-success commits from synchronous native writes, run after the
    // snapshot rebuild below. (Desktop commits run in each write's own .then,
    // which also lands after that point.)
    const nativeCommits = [];

    // ── Write-success bookkeeping ─────────────────────────────────────────
    // ALL id / obsidianRawTitle bookkeeping is gated on the vault write
    // reporting success — a failed write must leave the task exactly as it
    // was. obsidianRawTitle in particular means "what the vault line says we
    // last wrote"; advancing it optimistically made the field claim a write
    // that never landed, and the next scan then misclassified the FAILED
    // WRITE as an Obsidian-side edit (vault raw ≠ "last written") and
    // discarded the user's rename via the vault-title-wins rule.

    // Map oldId → { id, obsidianRawTitle } across both lists, moving the
    // change-detection snapshot entry along with the id.
    const applyTitleUpdate = ({ oldId, newId, newRawTitle, oldRawTitle }) => {
      const apply = t => (t.id === oldId ? { ...t, id: newId, obsidianRawTitle: newRawTitle } : t);
      setTasks(prevTasks => prevTasks.map(apply));
      setUnscheduledTasks(prevTasks => prevTasks.map(apply));
      const snap = obsidianPrevTaskStateRef.current;
      if (oldId !== newId && snap[oldId]) { snap[newId] = snap[oldId]; delete snap[oldId]; }
      // The line's text is ours to change from here, and reports of it as it
      // read before are not vault edits until the write is seen back
      // (utils/obsidianOwnWrites.js).
      ownWritesRef.current.note(newId, oldRawTitle, newRawTitle);
    };

    // Commit a fresh block-id assignment to app state once the vault write
    // that stamped it reported success: the task's id switches to the durable
    // block-derived form and the id is persisted as obsidianBlockId. The
    // snapshot entry moves with it so change detection stays keyed correctly.
    // Gated on write success deliberately — a failed stamp must leave the task
    // untouched, or the app would hold an id no vault line carries (a ghost no
    // scan could ever match or tombstone).
    const applyBlockIdAssignment = (fromId, blockId) => {
      const newId = appIdForBlockId(blockId);
      ownWritesRef.current.rekey(fromId, newId);
      const apply = t => (t.id === fromId ? { ...t, id: newId, obsidianBlockId: blockId } : t);
      setTasks(prevTasks => prevTasks.map(apply));
      setUnscheduledTasks(prevTasks => prevTasks.map(apply));
      const snap = obsidianPrevTaskStateRef.current;
      if (snap[fromId]) { snap[newId] = snap[fromId]; delete snap[fromId]; }
    };

    // PROVENANCE (see utils/retiredTaskIds.js — three channels, three actors,
    // no write site ever has two valid choices): THIS site is the
    // commit-that-renames. It KNOWS the successor at write time — it did the
    // renaming — so retirements are recorded in `retiredTaskIds` as
    // { oldId → { retiredAt, successor } }, which the guard, the apply path,
    // and the file-tier merge treat as an identity move: superseded regardless
    // of timestamps, with a newer edit on the retired id redirected onto the
    // successor. (User-pressed deletes belong to deletedTaskIds — useTaskActions
    // / useRecycleBin; detector-observed vanishes to deletedObsidianKeys — the
    // scan block above. Neither knows a successor; this site never writes
    // theirs except the shim below.) The deletion DETECTOR still never infers
    // a deletion from a rename (the scanned-keys hints see to that): this is
    // the commit asserting a fact it holds. Entries prune at the shared 60-day
    // retention (packages/dayglance-vault/src/tombstoneRetention.js).
    //
    // RETIRED_ID_DUAL_WRITE (legacy-fleet shim — sunset condition documented
    // at the flag in utils/retiredTaskIds.js): the v4.7.x fleet's file-tier
    // merge consults ONLY deletedTaskIds, so retired ids are ALSO written
    // there as plain tombstones; without it, stale legacy rows resurrect on
    // un-upgraded devices. New clients act on the record and merely tolerate
    // the tombstone.
    const recordRetirements = (ids, successorId) => {
      if (!ids.length) return;
      const nowIso = new Date().toISOString();
      try {
        const record = recordRetirementEntries(readRetiredTaskIds(), ids, successorId, nowIso);
        localStorage.setItem(RETIRED_TASK_IDS_STORAGE_KEY, JSON.stringify(record));
      } catch { /* storage unavailable — scanned-keys hints still keep local state coherent */ }
      if (RETIRED_ID_DUAL_WRITE) {
        try {
          const tombstones = JSON.parse(localStorage.getItem('day-planner-deleted-task-ids') || '{}');
          for (const id of ids) tombstones[String(id)] = nowIso;
          localStorage.setItem('day-planner-deleted-task-ids', JSON.stringify(tombstones));
        } catch { /* ditto */ }
      }
    };

    // RE-MINT REFUSAL inputs (utils/retiredTaskIds.js isTombstonedRemint —
    // the 2026-08-31 db-tier war's fix at the MINTING site). Read once per
    // pass: the record, every bundle that can tombstone a dg successor, and
    // the live-id set the refusal's live-successor exemption needs.
    const remintRecord = readRetiredTaskIds();
    let remintTombstoneBundles = [];
    try {
      remintTombstoneBundles = [
        JSON.parse(localStorage.getItem('day-planner-deleted-task-ids') || '{}'),
        JSON.parse(localStorage.getItem('day-planner-deleted-obsidian-keys') || '{}'),
      ];
    } catch { remintTombstoneBundles = []; }
    const writebackLiveIds = new Set(allObsidian.map(t => String(t.id)));
    // Log-once (audit low): a refused task is re-evaluated every pass — the
    // stamp nudge fires each cycle, which is how the refusal clears itself
    // once the contradiction is gone — but the refusal is news exactly
    // once per (task, token). The evaluation stays; only the log dedupes,
    // and a later stamp of the same pair forgets it so a recurrence logs.
    const logRemintRefusalOnce = (taskId, token, message) => {
      const key = `${taskId}>${token}`;
      if (remintRefusalLoggedRef.current.has(key)) return;
      remintRefusalLoggedRef.current.add(key);
      console.error(message);
    };

    // ── PLACEMENT (companion §4.3, project routing; owner 2026-09-05) ────
    // A task assigned to a project with a linked note LIVES IN THAT NOTE:
    // its line is created there, moved there on reassignment, removed on
    // unassignment. The project card and the note's task list are one
    // list. Reconciled here, every pass, from what the task says about its
    // home (obsidianNotePath) against what its assignment implies — so
    // every assignment site in the app is covered without knowing this
    // step exists. Plugin-authoritative only (ruling F: non-daily notes
    // are plugin-only until the direct tier's own PR). Open tasks only:
    // a completed task's record is the completion log. Paced, see
    // PLACEMENT_PER_PASS. Identity: a token is for life — a task without
    // one gets it here, in the new note's namespace (ruling A), through
    // the same re-mint refusal as every minting site, and the id switch
    // commits on enqueue like every identity move (gate (a)).
    const placed = new Set();
    if (authoritative && blockIdWritesEnabled()) {
      const projectsNow = projectsRef.current || [];
      const noteOf = (pr) => (pr && pr.obsidianNotePath && !pr.obsidianNoteMissingAt ? normalizeNotePath(pr.obsidianNotePath) : null);
      // An ARCHIVED project's note routes nothing out: an open line there is
      // a standalone task (utils/obsidianProjectNotes.js attachesOnImport,
      // and the archive cascade's detach), and moving it out of the note the
      // user keeps it in would be a vault write nobody asked for. A task
      // still assigned to the archived project is routed home as before.
      const linkedProjectPaths = new Set(projectsNow.filter(pr => pr && pr.status !== 'archived').map(noteOf).filter(Boolean));
      const homeFor = (t) => noteOf(t.projectId ? projectsNow.find(pr => pr && String(pr.id) === String(t.projectId)) : null);
      const schedFmt = tasksPluginRef.current ? 'tasks' : 'dataview';
      // THE RE-APPEND (owner ruling 2026-09-16; utils/obsidianLineReappend.js).
      // A task at home whose line was confirmed removed (its tombstone, at
      // the note's mtime) but whose record is newer survives the existence
      // rule; the vault then reflects it: the line is appended again under
      // its own token. Once per tombstone stamp, remembered per device.
      const obsidianTombstones = remintTombstoneBundles[1] || {};
      const reappended = readLineReappends();
      let reappendedDirty = false;
      let budget = PLACEMENT_PER_PASS;
      const mintedNow = new Set();
      for (const task of [...tasks, ...unscheduledTasks]) {
        if (budget <= 0) break;
        if (!task || task.archived || task.recurrence || task.recurringTemplateId) continue;
        if (!visibleToViewer(task, writeViewer)) continue;
        const isVault = task.importSource === 'obsidian' && !!task.obsidianRawTitle;
        const here = isVault && task.obsidianNotePath ? normalizeNotePath(task.obsidianNotePath) : null;
        const home = homeFor(task);
        // Into (or between) linked notes: the task is open and not already home.
        const wantsMove = !!home && !task.completed && here !== home;
        // Out of a linked note with nowhere to go: unassigned, reassigned to
        // an unlinked project, or completed while being reassigned.
        const leaves = isVault && !!here && linkedProjectPaths.has(here) && here !== home && !wantsMove;
        // Home, line gone, record newer: back into the note (the re-append).
        const reappendStamp = !wantsMove && !leaves && isVault && !!home && here === home ? lineReappendStamp(task, obsidianTombstones) : null;
        const reappend = !!reappendStamp && reappended[String(task.id)] !== reappendStamp;
        if (!wantsMove && !leaves && !reappend) continue;
        budget--;

        // The line as it will read in its new home: no project field (the
        // note is the project, ruling H), the schedule as metadata (B).
        const baseRaw = isVault ? task.obsidianRawTitle : String(task.title || '').replace(/\s*#obsidian\b/gi, '').trim();
        const rawTitle = wantsMove || reappend ? withScheduledMetadata(withProjectMetadata(baseRaw, null), task.date || null, schedFmt) : null;

        const undatedTitle = withScheduledMetadata(withProjectMetadata(baseRaw, null), null, schedFmt);
        let blockId = task.obsidianBlockId || null;
        let minted = null;
        if (wantsMove && !blockId) {
          // From the title WITHOUT its schedule. Two devices can place one
          // task, one before it was scheduled and one after, or in different
          // date formats (⏳ where the Tasks plugin is seen, else a Dataview
          // field); hashed with the date, each made a token of its own and the
          // note got the task twice.
          minted = deriveBlockId(home, undatedTitle);
          if (isTombstonedRemint(remintRecord, task.id, appIdForBlockId(minted), remintTombstoneBundles, writebackLiveIds)) {
            logRemintRefusalOnce(task.id, minted, `Obsidian: REFUSING to re-mint ^dg-${minted} for ${task.id} while placing it in ${home} (retire/tombstone oscillation guard).`);
            continue;
          }
          // LIVE COLLISION (spec 2.8, the app half): a second app task with
          // the same title entering the same note derives the first task's
          // token (placementTokenOwner tells the two apart from one task
          // another device has already placed, which waits). Two distinct tasks get two tokens: the second derives
          // from the title AND its own app id, deterministic on every
          // device, written onto the line with the append so it never
          // exists untagged. The alternative, the identity move onto the
          // live task, merged the two silently.
          const owner = placementTokenOwner(remintRecord, task.id, appIdForBlockId(minted), writebackLiveIds, mintedNow);
          if (owner === 'wait') {
            const since = placementHoldRef.current.get(String(task.id)) ?? Date.now();
            placementHoldRef.current.set(String(task.id), since);
            if (Date.now() - since < PLACEMENT_COLLISION_HOLD_MS) {
              budget++;
              writebackPendingRef.current = true; // the next cycle runs this pass again
              continue;
            }
          }
          placementHoldRef.current.delete(String(task.id));
          if (owner !== 'free') minted = deriveBlockId(home, `${undatedTitle}\u0000${task.id}`);
          mintedNow.add(appIdForBlockId(minted));
          remintRefusalLoggedRef.current.delete(`${task.id}>${minted}`);
          blockId = minted;
        }

        // The old line goes, then the new one lands. The two notes'
        // observations may arrive in either order — the cross-note case
        // the wall-clock confirmation hold exists for.
        let ok = true;
        if (isVault && !reappend) {
          const from = writebackTargetFor(task, obsidianConfig, defaultTaskHeading);
          if (from) ok = !!emitBridgeIntent('task_remove', { path: from.path, blockId: task.obsidianBlockId || null, obsidianRawTitle: task.obsidianRawTitle });
        }
        if ((wantsMove || reappend) && ok) {
          ok = !!emitBridgeIntent('task_append', {
            path: home, date: null, noteTask: true, heading: '## Tasks',
            task: {
              title: rawTitle,
              startTime: task.isAllDay ? null : (task.startTime || null),
              duration: task.isAllDay ? null : (task.duration || null),
              isAllDay: !!task.isAllDay,
              blockId,
            },
          });
        }
        // The append does nothing when another device's line for this task is
        // there already, perhaps without the time this copy has: say the time
        // on the line itself too. The same text again is no write.
        if (ok && minted && task.date) {
          ok = !!emitBridgeIntent('task_retitle', {
            path: home, date: null, obsidianRawTitle: undatedTitle, newRawTitle: rawTitle, completed: false,
            startTime: task.isAllDay ? null : (task.startTime || null),
            duration: task.isAllDay ? null : (task.duration || null),
            taskHeading: null, blockId, completedAt: null, completionFormat: null,
          });
        }
        if (!ok) { reportTaskWriteFailure(); continue; }
        placed.add(String(task.id));
        if (reappend) {
          // Nothing moves: the task was home all along. Remember the stamp
          // so this pass's append is the only one for this wipe.
          reappended[String(task.id)] = reappendStamp;
          reappendedDirty = true;
          console.warn(`Obsidian: re-appending the line of ${task.id} to ${home}: it was confirmed removed at ${reappendStamp} but the record is newer, so existence follows the record (ruling 6, the re-append).`);
          continue;
        }

        // Commit on enqueue (gate (a), the general rule): the outbox is
        // durable, so the enqueue is the write and the bookkeeping rides it.
        // Deferred via nativeCommits so the snapshot moves operate on the
        // fresh snapshot, like every confirmed write.
        const oldId = task.id;
        const newId = minted ? appIdForBlockId(minted) : task.id;
        const displayTitle = /#obsidian\b/i.test(String(task.title || '')) ? task.title : `${String(task.title || '').trim()} #obsidian`;
        const fields = wantsMove
          ? { id: newId, importSource: 'obsidian', obsidianRawTitle: rawTitle, obsidianNotePath: home, obsidianFileDate: undefined, obsidianBlockId: blockId, title: displayTitle }
          // Leaving the vault: app-only again, the token kept for life.
          : { importSource: null, obsidianRawTitle: null, obsidianNotePath: null, obsidianFileDate: undefined };
        nativeCommits.push(() => {
          const apply = t => (t.id === oldId ? { ...t, ...fields } : t);
          setTasks(prevTasks => prevTasks.map(apply));
          setUnscheduledTasks(prevTasks => prevTasks.map(apply));
          const snap = obsidianPrevTaskStateRef.current;
          delete snap[oldId];
          if (wantsMove) {
            snap[newId] = { completed: task.completed, startTime: task.startTime || null, duration: task.duration || null, title: displayTitle, date: task.date || null, projectId: task.projectId || null };
            if (minted) recordRetirements([oldId], newId);
          }
        });
      }
      if (reappendedDirty) writeLineReappends(reappended, obsidianTombstones);
    }

    // TASK NOTES INTO THE VAULT (companion §4.3, owner 2026-09-14; the
    // plan is utils/taskNoteName.js). Notes typed in dayGLANCE on a placed
    // project task become a note of their own in the project's folder,
    // linked from the line: the migration is a retitle (the wikilink joins
    // the title) plus one wiki_note_write, riding this loop's retitle path
    // so the line write, the enqueue discipline and the commit are the
    // ones every retitle uses. Plugin-authoritative only, like placement.
    // Notes typed where nothing can write wait here for the pass that can.
    const migrateNotes = authoritative && blockIdWritesEnabled();
    const projectsForNotes = migrateNotes ? (projectsRef.current || []) : [];
    // A project or goal linked before its notes box moved into the note
    // (owner ruling 2026-10-03), or whose box was filled while the vault
    // could not be written: merged into the description section on the
    // first pass that can write, journaled, the record emptied on enqueue.
    if (migrateNotes) {
      for (const [kind, list, update] of [['project', projectsForNotes, updateProject], ['goal', goalsRef.current || [], updateGoal]]) {
        for (const entity of list) {
          const link = noteLinkOf(entity);
          if (!link || link.missing || !update) continue;
          // A link the record took alone (a wikilink in the title, or the
          // note row, with no stream to carry the key): the plugin is asked
          // for the key now; the mark clears on enqueue, and the plugin's
          // own report settles the rest (a note that is not there comes
          // back as missing, ruling F).
          if (link.pending) {
            if (!emitBridgeIntent('project_note_link', { path: link.path, targetId: String(entity.id) })) continue;
            update(entity.id, { obsidianNoteLinkPending: null });
          }
          const body = typeof entity?.description === 'string' ? entity.description.trim() : '';
          if (!body) continue;
          if (!emitBridgeIntent('project_note_description', { path: link.path, targetId: String(entity.id), content: body, mode: 'merge' })) continue;
          recordSentNotes({ id: `${kind}:${entity.id}`, target: link.path, body });
          update(entity.id, { description: '' });
        }
      }
    }
    const reservedNotePaths = migrateNotes
      ? [...projectsForNotes, ...(goalsRef.current || [])].map((e) => e?.obsidianNotePath).filter(Boolean)
      : [];
    const tasksForNotes = migrateNotes ? [...tasks, ...unscheduledTasks] : [];

    for (const taskRow of allObsidian) {
      if (placed.has(String(taskRow.id))) continue;
      const p = prev[taskRow.id];
      if (!p) continue;

      // Three shapes (utils/taskNoteName.js, 2026-09-17): 'create' (no link
      // yet: the note is created, the link joins the title), 'append' (the
      // task's own note is linked: the notes go to it, the title stays) and
      // 'reassert' (the record names its note, the title lost the link before
      // any observation showed it: the link goes back, no note write).
      const projectOfRow = migrateNotes && taskRow.projectId
        ? projectsForNotes.find((pr) => pr && String(pr.id) === String(taskRow.projectId))
        : null;
      // Order: a lost link goes back first (the notes then append on the
      // next pass, to the note the record already names), then the fresh
      // migration, then the append to an own linked note.
      const migration = projectOfRow
        ? (planNoteLinkReassert(taskRow, projectOfRow)
          ?? planTaskNoteMigration(taskRow, projectOfRow, { tasks: tasksForNotes, reservedNotePaths })
          ?? planLinkedNoteAppend(taskRow, projectOfRow))
        : null;
      // The task as this pass writes it: with the link in its title and the
      // notes on their way to the vault. Committed below, on enqueue.
      const task = migration
        ? { ...taskRow, ...(migration.title !== undefined ? { title: migration.title } : {}), ...(migration.content !== undefined ? { notes: '' } : {}) }
        : taskRow;

      if (migration?.kind === 'append') {
        // Notes onto the task's own linked note: one wiki_note_write, the
        // field cleared on enqueue, the body journaled; no line write is
        // needed, so this rides ahead of the change detection below.
        const noteQueued = emitBridgeIntent('wiki_note_write', {
          noteName: migration.target, content: migration.content,
          newNotesFolder: obsidianConfig?.newNotesFolder ?? 'dayGLANCE', mode: 'create_or_append',
        });
        if (!noteQueued) { reportTaskWriteFailure(); continue; }
        const id = taskRow.id;
        const fields = { notes: '', lastModified: new Date().toISOString() };
        nativeCommits.push(() => {
          const apply = (t) => (t.id === id ? { ...t, ...fields } : t);
          setTasks((prevTasks) => prevTasks.map(apply));
          setUnscheduledTasks((prevTasks) => prevTasks.map(apply));
          recordSentNotes({ id, target: migration.target, body: migration.content });
        });
      }

      const titleChanged = p.title !== undefined && p.title !== task.title;
      if (titleChanged && taskRow.obsidianNoteTarget && migration?.kind !== 'reassert'
        && titleLinksTarget(p.title, taskRow.obsidianNoteTarget) && !titleLinksTarget(task.title, taskRow.obsidianNoteTarget)) {
        // The link left the title in dayGLANCE: the record forgets its note,
        // so nothing re-asserts a link the user removed here.
        const id = taskRow.id;
        nativeCommits.push(() => {
          const apply = (t) => (t.id === id ? { ...t, obsidianNoteTarget: null, obsidianNoteLinkSeen: null } : t);
          setTasks((prevTasks) => prevTasks.map(apply));
          setUnscheduledTasks((prevTasks) => prevTasks.map(apply));
        });
      }
      const stateChanged = p.completed !== task.completed || p.startTime !== (task.startTime || null) || p.duration !== (task.duration || null);

      // Detect rescheduling to a different day by comparing against the prev
      // snapshot so this is a one-shot trigger per reschedule — and, when the
      // snapshot has NO date (the task was in the inbox), against the note's
      // own date: the 2026-09-06 field incident — six inbox tasks scheduled
      // onto tomorrow got a time and no date prefix, so every parser read
      // them as today, and the missing prefix fed the cross-device flip.
      // A move back onto the note's day still fires (the snapshot date
      // differs) and the writer clears the prefix (noteDate).
      const dateChanged = !!(task.date && task.date !== (p.date ?? task.obsidianFileDate ?? null));
      // A non-daily task moved to the inbox (date cleared) or given a date
      // it did not have: its ⏳ metadata must follow (ruling B), a change
      // the daily-note flags above cannot express.
      const scheduleChanged = !!task.obsidianNotePath && (!!p.date !== !!task.date);
      // PROJECT AS METADATA (companion §4.3, ruling G as amended): a
      // reassignment in the app writes the line's [project:: …] field. Only
      // a snapshot that RECORDED the project can say it changed (an older
      // snapshot has no opinion), so an upgrade never fires a burst; and
      // only a block-tagged task carries the field, because on a legacy id
      // the raw title IS the identity and the segment would move it.
      const projectChanged = !!task.obsidianBlockId && p.projectId !== undefined && (p.projectId ?? null) !== (task.projectId || null);

      // STAMP ON SIGHT (spec §3.10, identity-versus-content) — a NAMED new
      // write-trigger class: the IDENTITY-ASSIGNMENT WRITE FIRED BY IMPORT.
      // Obsidian owns task CONTENT; identity is a different question — an
      // untagged line's only identity is its own text, so any inbound edit
      // to it is structurally delete+create, and the task fractures on the
      // first rename. Stamping is how dayGLANCE keeps track of a line whose
      // content Obsidian owns; assigning it on FIRST IMPORT (not on the
      // task's next edit, as the Phase 2 opportunistic rule alone did)
      // closes that window. This is deliberately a write triggered by
      // merely READING the vault — not slipped into the change detection
      // above but its own condition, so the class stays visible. Scope:
      //  • PLUGIN MODE ONLY (authoritative): the direct writers arm the
      //    launch-on-write debounce at fire time, so a machine-initiated
      //    stamp in direct mode could pop Obsidian open with no user action
      //    behind it; direct mode also already janitors untagged renames
      //    via the vault-wide deletion detector. Direct-mode stamp-on-sight
      //    waits for a machine-write flag through the launch chokepoints
      //    (named follow-up in the spec).
      //  • Gated on the SAME block-id write release as every stamp
      //    (blockIdWritesEnabled) — this is Phase 2's opportunistic stamp
      //    with a widened trigger, not a second minting policy.
      // The emit below is the normal task_state intent carrying the
      // line's current state plus the derived block id; commit-on-enqueue
      // (gate (a)'s general rule) books the identity move exactly as for
      // any other stamping write.
      const stampNeeded = authoritative
        && !titleChanged && !stateChanged && !dateChanged
        && !task.obsidianBlockId && blockIdWritesEnabled();

      if (!titleChanged && !stateChanged && !dateChanged && !scheduleChanged && !projectChanged && !stampNeeded) continue;

      // Always write back to the original file the task was parsed from:
      // the daily note for obsidianFileDate, or the note at obsidianNotePath
      // (companion §6: the locator is the path, the note key the minting
      // namespace — utils/obsidianWritebackTarget.js). Set at parse time,
      // never changed here.
      const target = writebackTargetFor(task, obsidianConfig, defaultTaskHeading);
      if (!target) continue;
      const sourceDate = target.date;

      // Derive the new raw title: strip the #obsidian display tag, then
      // RE-ATTACH the line's verbatim Tasks-metadata segment (Step 2's
      // retitle-carry — a deliberate write-path change inside read support):
      // display titles no longer contain the metadata run, so deriving the
      // written line from the display alone would strip the user's 📅/⏳/🔁
      // text off the vault line on every dayGLANCE rename. Same helper as
      // the scan-time resolver's `ours` comparison, so what we compare and
      // what we write can never diverge.
      let newRawTitle = titleChanged
        ? reattachTasksMetadata(task.title.replace(/\s*#obsidian\b/gi, '').trim(), task.obsidianRawTitle)
        : undefined;
      // SCHEDULE AS METADATA (companion §6, ruling B): a non-daily task's
      // date is written onto its line as ⏳ / [scheduled::] — never as an
      // inline date prefix, never by moving the line — in the vault's
      // detected format. It rides the retitle path: the raw title (display
      // text plus metadata run) changes, the display title does not.
      if (target.isNoteTask && (dateChanged || scheduleChanged || titleChanged)) {
        const withSchedule = withScheduledMetadata(
          newRawTitle ?? task.obsidianRawTitle, task.date || null, tasksPluginRef.current ? 'tasks' : 'dataview');
        newRawTitle = withSchedule !== task.obsidianRawTitle ? withSchedule : newRawTitle;
      }
      // The project field rides EVERY write of a block-tagged task (adoption
      // is piecemeal by ruling: a line picks the field up on its next write,
      // never by a sweep), except inside the project's own note, where the
      // note is the project (ruling H) and the field would be noise.
      if (task.obsidianBlockId && (titleChanged || stateChanged || dateChanged || scheduleChanged || projectChanged)) {
        const project = task.projectId ? (projectsRef.current || []).find(pr => pr && String(pr.id) === String(task.projectId)) : null;
        const ownNote = !!project?.obsidianNotePath && project.obsidianNotePath === task.obsidianNotePath;
        const ref = ownNote ? null : projectRefFor(project);
        const withProject = withProjectMetadata(newRawTitle ?? task.obsidianRawTitle, ref);
        if (withProject !== (newRawTitle ?? task.obsidianRawTitle)) newRawTitle = withProject;
      }
      const rawTitleChanged = newRawTitle !== undefined && newRawTitle !== task.obsidianRawTitle;

      // When the task has been rescheduled to a different day, pass the new date
      // so the write adds/updates an inline date prefix in the original file
      // (e.g. "- [ ] 2026-03-20 10:00 Task").  No new file is created.
      // A non-daily line's schedule is written as metadata, not an inline
      // date prefix (ruling B) — that write lands with the import step; until
      // then a reschedule of a note task rewrites the line's state only.
      const targetDate = dateChanged && !target.isNoteTask ? task.date : undefined;

      // All-day tasks have startTime: '00:00' in state but must write back with no
      // time prefix so the line stays as "YYYY-MM-DD Task" (not "YYYY-MM-DD 00:00-00:30 Task").
      const writeStartTime = task.isAllDay ? null : (task.startTime || null);
      const writeDuration = task.isAllDay ? null : (task.duration || null);
      // No section sort inside a non-daily note: it is the user's document.
      const taskHeading = target.taskHeading;

      // Phase 2 opportunistic migration: a changed task with no block id gets
      // one assigned at THIS write — updateTaskLines stamps it onto the
      // matched line, and the assignment is committed to app state only when
      // the write reports success. Existing untagged tasks acquire ids
      // naturally as they get edited; there is no sweep.
      //
      // GATED by the read/write release split (utils/obsidianWritePolicy.js):
      // on the READ release no NEW id is ever minted — this is one of the two
      // emit sites the gate covers. A task that ALREADY carries a block id
      // (adopted from a vault another release stamped) keeps writing it —
      // writeBlockId preserves existing tokens unconditionally, because
      // stripping one would destroy identity other devices rely on.
      //
      // The id is DERIVED from (sourceDate, the title as it will exist on the
      // line) — see deriveBlockId. Every device stamping "the same" line
      // derives the same token, so the echo-stamp race (an edit syncing under
      // the legacy id making N vault devices mint N different ids) mints one
      // token unanimously instead. Deriving from newRawTitle on a retitle
      // matters: the line will CARRY newRawTitle, and a later device deriving
      // from the parsed line must reach the same input.
      let assignBlockId = (!task.obsidianBlockId && blockIdWritesEnabled())
        ? deriveBlockId(target.noteKey, newRawTitle !== undefined ? newRawTitle : task.obsidianRawTitle)
        : null;

      // THE RE-MINT REFUSAL (2026-08-31 db-tier war — see isTombstonedRemint
      // for the full argument). deriveBlockId's determinism is the unanimity
      // feature everywhere else, and exactly what armed the war here: every
      // resurrection of this row derives the SAME successor, whose retirement
      // is already on the record and whose row is already tombstoned. Minting
      // again is not assigning identity — it is re-running a completed
      // identity move whose outcome is known. Refuse at the minting site,
      // loudly: the row keeps its legacy id (identity-neutral writes still
      // work), and a stamp-only pass skips the write entirely. The refusal
      // clears by itself the moment the state stops being contradictory — the
      // successor revives (live → exemption) or its tombstone/retirement
      // prunes at retention.
      if (assignBlockId
        && isTombstonedRemint(remintRecord, task.id, appIdForBlockId(assignBlockId), remintTombstoneBundles, writebackLiveIds)) {
        logRemintRefusalOnce(task.id, assignBlockId,
          `Obsidian: REFUSING to re-mint ^dg-${assignBlockId} for ${task.id} — the retirement record already names this exact successor and that successor is tombstoned (retire/tombstone oscillation guard). Delete or edit the vault line to resolve.`);
        assignBlockId = null;
        // A stamp was this write's only reason → nothing left to write.
        if (!titleChanged && !stateChanged && !dateChanged) continue;
      } else if (assignBlockId && isLiveCollisionMint(task.id, appIdForBlockId(assignBlockId), writebackLiveIds)) {
        // THE LIVE-COLLISION REFUSAL (spec 2.8, the app half; see
        // isLiveCollisionMint). The derived token already names a live
        // task: this line is a duplicate of that task's line (the incident:
        // a merge doubled two lines), or a copy still syncing in. Minting
        // would retire this row onto the live task and redirect its content
        // over it. The row keeps its legacy id and the line stays untagged.
        logRemintRefusalOnce(task.id, assignBlockId,
          `Obsidian: REFUSING to mint ^dg-${assignBlockId} for ${task.id}: a live task already holds that token (a second line with the same title in the same note). Remove the duplicate line to resolve; a copy syncing from another device resolves on its own.`);
        assignBlockId = null;
        if (!titleChanged && !stateChanged && !dateChanged) continue;
      } else if (assignBlockId) {
        remintRefusalLoggedRef.current.delete(`${task.id}>${assignBlockId}`);
      }
      const writeBlockId = task.obsidianBlockId || assignBlockId;

      // Title bookkeeping is COMPUTED here but applied only on write success:
      //  - tagged task: the block id owns identity — a retitle never changes
      //    the id, only obsidianRawTitle is refreshed;
      //  - untagged task: the legacy content-derived id is recomputed
      //    (then superseded by the block assignment from the same write).
      //
      // TWO-SIDED RETITLE GUARD: when updateTaskLines reports that the vault
      // line moved off obsidianRawTitle while we were retitling, the write
      // keeps the LINE's title and this flag makes commit() skip the
      // titleUpdate — obsidianRawTitle stays truthful as the merge base, the
      // DG rename stays in app state (title + snapshot untouched), and the
      // next scan resolves it through the single scan-time policy
      // (utils/obsidianTitleConflict.js). A delay of one scan cycle, never a
      // loss. Only tagged lines can conflict (untagged lines match by title
      // equality), so no block-id assignment or retirement is ever involved.
      // Completion marker (docs/obsidian-buildout-spec.md — completion
      // timestamps): regenerated from task state at every rewrite. Format
      // chosen by the per-cycle Tasks-plugin detection; the whole meta is
      // null when the synced setting is off — updateTaskLines then still
      // STRIPS an existing marker on the lines it rewrites (OFF converges
      // clean per-touch, never via a sweep) but regenerates nothing.
      // Gated twice: the §3.9 build-time write gate (correctness — may this
      // build emit the format) AND the synced user setting (aesthetics).
      const completionMeta = (completionMarkerWritesEnabled() && obsidianCompletionDates)
        ? { completedAt: task.completedAt ?? null, format: tasksPluginRef.current ? 'tasks' : 'dataview' }
        : null;

      let titleConflicted = false;
      const noteTitleConflict = () => { titleConflicted = true; };
      let titleUpdate = null;
      let postTitleId = task.id;
      if (rawTitleChanged) {
        // Mirrors parseTasksFromMarkdown's content-derived id for untagged tasks.
        const newId = task.obsidianBlockId ? task.id
          : target.isNoteTask ? noteTaskId(target.noteKey, newRawTitle)
          : `obsidian-${sourceDate}-${obsidianSimpleHash(newRawTitle)}`;
        titleUpdate = { oldId: task.id, newId, newRawTitle, oldRawTitle: task.obsidianRawTitle };
        postTitleId = newId;
      }

      // Everything the CONFIRMED write establishes, in order: the title /
      // rawTitle bookkeeping, the block-id assignment, then tombstones for
      // every id the rename chain retired (task.id → postTitleId → dg id).
      const commit = () => {
        if (titleUpdate && !titleConflicted) applyTitleUpdate(titleUpdate);
        if (assignBlockId) applyBlockIdAssignment(postTitleId, assignBlockId);
        const finalId = assignBlockId ? appIdForBlockId(assignBlockId) : postTitleId;
        // Every retired id in the rename chain maps DIRECTLY to the final id —
        // chains are collapsed at write time, so the record never needs a
        // stale L→M hop resolved later (resolveRetirement handles one anyway).
        recordRetirements([...new Set([task.id, postTitleId])].filter(id => id !== finalId), finalId);
      };

      // Bridge stream (Phase 6): the same write as a semantic intent — a
      // retitling write is task_retitle (it carries the state too: one
      // write, one intent), any other state/schedule change is task_state.
      // The path mirrors the direct write's file resolution exactly
      // (writeTaskStateToFile, PATTERN-AWARE since audit fix H1 — both
      // sides used to hardcode `${dateStr}.md`, so on a custom-pattern
      // vault the intent targeted a nonexistent file that applyBridgeIntent
      // could never change while commit-on-enqueue had already booked the
      // identity move), and applyBridgeIntent mirrors its line rewrite, so
      // a paired vault copy converges byte-for-byte whichever side lands
      // first. Fail-silent; a stream problem never touches the direct write.
      if (migration?.kind === 'create') {
        // The note first, the line's link after it, in stream order. An
        // existing note under the derived name is appended to, never
        // replaced (create_or_append); a refused enqueue leaves the notes
        // in the app for the next pass.
        const noteQueued = emitBridgeIntent('wiki_note_write', {
          noteName: migration.target, content: migration.content,
          newNotesFolder: obsidianConfig?.newNotesFolder ?? 'dayGLANCE', mode: 'create_or_append',
        });
        if (!noteQueued) { reportTaskWriteFailure(); continue; }
      }
      const queued = emitBridgeIntent(rawTitleChanged ? 'task_retitle' : 'task_state', {
        path: target.path,
        date: sourceDate,
        obsidianRawTitle: task.obsidianRawTitle,
        completed: task.completed,
        startTime: writeStartTime,
        duration: writeDuration,
        ...(rawTitleChanged ? { newRawTitle } : {}),
        ...(targetDate ? { targetDate } : {}),
        taskHeading,
        blockId: writeBlockId,
        completedAt: completionMeta?.completedAt ?? null,
        completionFormat: completionMeta?.format ?? null,
      });

      if (authoritative) {
        // Plugin mode: the emitted intent above is this change's one write
        // (gate a). A failed ENQUEUE reuses the direct writer's latch
        // discipline: user-visible error, retried when the task next
        // changes — the same surface a failed direct write has always had.
        if (!queued) { reportTaskWriteFailure(); continue; }
        // GATE (a), THE GENERAL RULE (third and final form — twice-corrected;
        // the full record is in the spec's Phase 6 build notes):
        //
        //   EVERY IDENTITY MOVE COMMITS ITS BOOKKEEPING ON THE SAME ACTION
        //   THAT EMITS THE WRITE, REGARDLESS OF WHAT TRIGGERED THE WRITE.
        //
        // Two identity moves exist on this path — a retitle (legacy id
        // recomputed from the new title) and the OPPORTUNISTIC BLOCK-ID
        // STAMP (assignBlockId: legacy → ^dg-, fired by ANY write to an
        // untagged task: a schedule, a completion, anything — and, since
        // stamp-on-sight, by the import itself: the identity-assignment
        // write class rides the SAME assignBlockId and the same condition,
        // exactly as a trigger-agnostic rule demands). Both ride the
        // condition below. Enumerating triggers is what failed twice:
        //   • Shape 1 ran no commit() at all, claiming the observation
        //     round-trip absorbs identity "like another device's write" —
        //     false for a retitled legacy task (the rename-while-paired
        //     war of 2026-08-30, fixed in #1482).
        //   • Shape 2 (#1482) committed for retitles only, claiming the
        //     unchanged-title legacy hint bridges everything else. That
        //     claim is true for the MERGE — the hint really does collapse
        //     the copies there — and false ONE LAYER DOWN: the DB tier's
        //     snapshot-delete guard sees the legacy id vanish with no
        //     retirement on record, classifies the drop as a glitch, and
        //     HEALS THE OLD COPY BACK FROM THE VAULT. The guard is doing
        //     its job faithfully against missing bookkeeping — which is
        //     what turned a missing record into a PERMANENT duplicate
        //     (the schedule-while-paired duplicate of 2026-08-30).
        //
        // So commit() runs on SUCCESSFUL ENQUEUE for any write that moves
        // identity. Gate (a)'s principle is that every snapshot advance is
        // backed by exactly one action, and the id bookkeeping rides that
        // same action: the outbox is durable, so enqueue is the write in
        // every sense the snapshot already trusts. THE TRADE, weighed not
        // missed: if an enqueued intent is later lost (revoked pairing,
        // outbox overflow), the app briefly holds an id no vault line
        // carries — bounded by the same latch-and-surface discipline. The
        // alternative — teaching the observation side to bridge old ids —
        // stays rejected: it means carrying rename semantics in
        // observations, which §3.6 deliberately forbids. Identity-neutral
        // writes (tagged task, no stamp) still settle through the
        // round-trip: the ^dg- token IS their identity, nothing moves.
        // Deferred via nativeCommits so the entry moves operate on the
        // fresh snapshot, exactly like a confirmed native write.
        if (titleUpdate || assignBlockId) nativeCommits.push(commit);
        if (migration && migration.kind !== 'append') {
          // Commit on enqueue, like every write on this path: the title
          // takes the link, the notes leave the record (create) and the
          // record learns its note's target; the snapshot moves with them
          // so the next pass sees no further change. A re-assert moves the
          // title alone.
          const id = task.id;
          const now = new Date().toISOString();
          const fields = migration.kind === 'create'
            ? { title: migration.title, notes: '', obsidianNoteTarget: migration.target, obsidianNoteLinkSeen: null, lastModified: now }
            : { title: migration.title, lastModified: now };
          nativeCommits.push(() => {
            const apply = (t) => (t.id === id ? { ...t, ...fields } : t);
            setTasks((prevTasks) => prevTasks.map(apply));
            setUnscheduledTasks((prevTasks) => prevTasks.map(apply));
            const snap = obsidianPrevTaskStateRef.current;
            if (snap[id]) snap[id] = { ...snap[id], title: migration.title };
            if (migration.kind === 'create') recordSentNotes({ id, target: migration.target, body: migration.content });
          });
        }
        continue;
      }

      if (isNative) {
        // onWriteFailure fires only on a GENUINE failure (unreadable note,
        // refused write, exception) — never on the benign no-matching-line
        // case, where the vault simply no longer has the line and the next
        // scan reconciles. `updated` false alone can't tell the two apart.
        const updated = writeTaskStateNative(
          sourceDate,
          task.obsidianRawTitle,
          task.completed,
          writeStartTime,
          newRawTitle,
          writeDuration,
          targetDate,
          taskHeading,
          writeBlockId,
          reportTaskWriteFailure,
          noteTitleConflict,
          completionMeta,
        );
        if (updated) nativeCommits.push(commit);
      } else {
        writeTaskStateToFile(
          obsidianVaultHandleRef.current,
          obsidianConfig.dailyNotesPath || '',
          sourceDate,
          task.obsidianRawTitle,
          task.completed,
          writeStartTime,
          newRawTitle,
          writeDuration,
          targetDate,
          taskHeading,
          writeBlockId,
          noteTitleConflict,
          completionMeta,
          obsidianConfig?.dailyNotePattern || 'yyyy-MM-dd', // audit fix H1: pattern-aware
        ).then(updated => {
          // `updated` false here is the benign NotFound case (file gone —
          // the scan reconciles); a real write failure REJECTS instead.
          if (updated) { commit(); reportTaskWriteSuccess(); }
        }).catch(err => {
          console.error('Obsidian: failed to write task state back', err);
          reportTaskWriteFailure();
        });
      }
    }

    // Update previous-state snapshot, keyed by the tasks' CURRENT ids — all
    // id / rawTitle bookkeeping is write-success-gated and moves its own
    // snapshot entry when it commits. After a FAILED write the entry keeps
    // the task's new display state under the old id, so the failed write is
    // not re-attempted until the task changes again (unchanged from the old
    // behavior — minus the misclassification the optimistic advance caused).
    // Include date so we can detect future rescheduling to a different day.
    const next = {};
    for (const task of allObsidian) {
      next[task.id] = { completed: task.completed, startTime: task.startTime || null, duration: task.duration || null, title: task.title, date: task.date || null, projectId: task.projectId || null };
    }
    obsidianPrevTaskStateRef.current = next;

    // Native writes are synchronous, so their confirmed commits run here —
    // after the snapshot rebuild, so the entry moves inside the commit operate
    // on the fresh snapshot. (Desktop commits run in each write's own .then,
    // which also lands after this point.)
    for (const commit of nativeCommits) commit();
    // Any confirmed native write proves the vault is writable again —
    // clearing path 1 for a latched task-write error.
    if (nativeCommits.length) reportTaskWriteSuccess();
    // Keyed on task changes — writeback fires when tasks change and reads the
    // current obsidianConfig paths + dedup refs at that moment. Adding the config
    // paths would re-run a writeback on a mere settings change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [tasks, unscheduledTasks, obsidianConfig?.enabled]);

  // Push the effective launch-on-write value to the platform layer that owns
  // the post-write debounce: Electron main (obsidian:set-launch-on-write) or
  // the Android bridge. Runs on mount and on every tri-state change; both
  // schedulers start disabled, so nothing can fire before the first push.
  // Plain browser has no launch mechanism (a window.open from a debounce timer
  // is popup-blocked without a user gesture) — deliberately a no-op there.
  useEffect(() => {
    if (isTrayMode) return;
    const api = typeof window !== 'undefined' ? window.electronAPI : null;
    if (api?.obsidian?.setLaunchOnWrite) {
      api.obsidian.setLaunchOnWrite(effectiveLaunchOnWrite(obsidianLaunchOnWrite, api.platform));
    } else if (isNativeAndroid()) {
      nativeSetLaunchOnWrite(effectiveLaunchOnWrite(obsidianLaunchOnWrite, 'android'));
    }
  }, [obsidianLaunchOnWrite, isTrayMode]);

  // On iOS, persist Obsidian folder/pattern/newNotesFolder to UserDefaults so
  // getDailyNote/writeDailyNote use the correct path (iOS has no SettingsActivity).
  useEffect(() => {
    if (!isNativeApp() || isNativeAndroid() || !obsidianConfig?.enabled) return;
    nativeSetVaultSettings(
      obsidianConfig.dailyNotesPath ?? '',
      obsidianConfig.dailyNotePattern ?? 'yyyy-MM-dd',
      obsidianConfig.newNotesFolder ?? 'dayGLANCE',
    );
  }, [obsidianConfig?.dailyNotesPath, obsidianConfig?.dailyNotePattern, obsidianConfig?.newNotesFolder, obsidianConfig?.enabled]);

  // ── Project and goal notes: link and unlink from dayGLANCE (companion §4.3) ──
  // The intent is the write (the plugin puts the id key into the note's
  // frontmatter, or removes it); the record updates only once the intent is
  // durably queued, so an unpaired vault never shows a link the vault does
  // not carry. Returns whether the link was queued.
  //
  // WITHOUT A STREAM (owner, 2026-10-03: the wikilink in the title, and
  // this row, on direct access): the record takes the link on its own,
  // marked `obsidianNoteLinkPending`. Every reader treats it as linked (the
  // section editor, the badge, Open in Obsidian, the project field); the
  // first authoritative pass with a stream asks the plugin for the key,
  // and a note that is not there comes back as missing (ruling F).
  // `description` travels with the call for an entity created a moment ago,
  // not yet in the lists.
  const linkProjectNote = useCallback((kind, id, rawPath, { description } = {}) => {
    const path = normalizeNotePath(rawPath);
    const update = kind === 'goal' ? updateGoal : updateProject;
    if (!path || !update) return false;
    const list = kind === 'goal' ? goalsRef.current : projectsRef.current;
    const entity = (list || []).find((e) => e && String(e.id) === String(id));
    const body = String(entity?.description ?? description ?? '').trim();
    if (!emitBridgeIntent('project_note_link', { path, targetId: String(id) })) {
      if (!obsidianConfig?.enabled) return false;
      update(id, { obsidianNotePath: path, obsidianNoteMissingAt: null, obsidianNoteLinkPending: new Date().toISOString() });
      // The notes box goes into the section here too, where this device can
      // read and write the note; otherwise it waits on the record for the
      // first pass that can (the writeback's migration).
      if (body) void mergeNoteDescriptionDirect(kind, id, path, body);
      return true;
    }
    update(id, { obsidianNotePath: path, obsidianNoteMissingAt: null, obsidianNoteLinkPending: null });
    // The notes box moves into the note's description section (owner ruling
    // 2026-10-03): merged below whatever the note already says, journaled,
    // and the record empties on enqueue, as task notes do.
    if (body && emitBridgeIntent('project_note_description', { path, targetId: String(id), content: body, mode: 'merge' })) {
      recordSentNotes({ id: `${kind}:${id}`, target: path, body });
      update(id, { description: '' });
    }
    return true;
  }, [updateProject, updateGoal, obsidianConfig?.enabled, mergeNoteDescriptionDirect]);
  const unlinkProjectNote = useCallback((kind, id) => {
    const list = kind === 'goal' ? goalsRef.current : projectsRef.current;
    const update = kind === 'goal' ? updateGoal : updateProject;
    const entity = (list || []).find((e) => e && String(e.id) === String(id));
    if (!update) return false;
    const path = entity?.obsidianNotePath; // read before the update (the record may be mutated in place)
    const pending = !!entity?.obsidianNoteLinkPending;
    update(id, { obsidianNotePath: null, obsidianNoteMissingAt: null, obsidianNoteLinkPending: null });
    // A link the vault never carried has no key to remove.
    if (path && !pending) emitBridgeIntent('project_note_unlink', { path, targetId: String(id) });
    return true;
  }, [updateProject, updateGoal]);

  // Workspace creation (companion §4.3, rulings D and E): ask the plugin to
  // create the entity's note where its layout setting says and link it. The
  // fields travel with the intent because a just-created entity is not in
  // the lists yet; the link lands through the observation stream. Returns
  // whether the request was durably queued.
  const createProjectNote = useCallback((kind, id, { title, goalId = null, description = '' } = {}) => {
    const name = String(title ?? '').trim();
    if (!name) return false;
    const goal = goalId ? (goalsRef.current || []).find((g) => g && String(g.id) === String(goalId)) : null;
    // The notes box rides the creation into the note's description slot
    // (owner ruling 2026-10-03); the record empties on enqueue.
    const body = String(description ?? '').trim();
    const queued = emitBridgeIntent('project_note_create', {
      targetId: String(id), kind: kind === 'goal' ? 'goal' : 'project', title: name,
      ...(goal ? { goalId: String(goal.id), goalTitle: String(goal.title ?? '') } : {}),
      ...(body ? { description: body } : {}),
    });
    if (queued && body) {
      recordSentNotes({ id: `${kind}:${id}`, target: name, body });
      (kind === 'goal' ? updateGoal : updateProject)?.(id, { description: '' });
    }
    return queued;
  }, [updateProject, updateGoal]);

  return { performObsidianSync, nudgeObsidianObservations, loadWikiNote: loadWikiNoteFor, saveWikiNote: saveWikiNoteFor, loadTaskNote, saveTaskNote, loadNoteDescription, saveNoteDescription, openInObsidian, notifyNativeReady, bridgeHeartbeatRef, linkProjectNote, unlinkProjectNote, createProjectNote };
}
