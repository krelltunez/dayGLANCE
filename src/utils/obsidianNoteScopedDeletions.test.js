import { describe, it, expect } from 'vitest';
import {
  inferNoteScopedDeletionCandidates,
  reconcileNoteScopedDeletions,
  NOTE_DELETION_HOLD_MS,
  applyPendingContinuityGuard,
  readPendingNoteDeletions,
  writePendingNoteDeletions,
  PENDING_CONTINUITY_GAP_MS,
  PENDING_NOTE_DELETIONS_KEY,
} from './obsidianNoteScopedDeletions.js';
import { legacyObsidianId, deriveBlockId, appIdForBlockId } from '@glance-apps/obsidian-format';

const DATE = '2026-08-30';
const MTIME = '2026-08-30T17:00:00.000Z';
const NOTE = { [DATE]: { lastModified: MTIME } };

const ORPHAN_RAW = 'Another test of dayGLANCE bridge';
const ORPHAN_ID = legacyObsidianId(DATE, ORPHAN_RAW);
const orphan = (over = {}) => ({
  id: ORPHAN_ID, importSource: 'obsidian', obsidianRawTitle: ORPHAN_RAW,
  obsidianFileDate: DATE, date: DATE, title: `${ORPHAN_RAW} #obsidian`,
  lastModified: '2026-08-30T12:00:00.000Z',
  ...over,
});

const BLOCK = deriveBlockId(DATE, ORPHAN_RAW);
const DG_ID = appIdForBlockId(BLOCK);

describe('inferNoteScopedDeletionCandidates', () => {
  it('flags a task whose observed home note no longer carries its id, stamped at the note mtime', () => {
    const out = inferNoteScopedDeletionCandidates({
      observedNotes: NOTE, scannedIds: new Set(), tasks: [orphan()], inbox: [],
    });
    expect(out).toEqual([{ id: ORPHAN_ID, noteDate: DATE, deletedAt: MTIME }]);
  });

  it('AUDIT FIX H4 (flipped pin): a legacy id WITHOUT obsidianFileDate is never judged — the id-embedded date is the TASK date, not the file date', () => {
    // The old fallback judged such a task by the parse of the note its
    // legacy id names — but legacyObsidianId mints from the TASK date, and
    // a line with an inline date prefix (a dayGLANCE reschedule) lives in a
    // DIFFERENT note. A task synced from a pre-obsidianFileDate build was
    // then pended against a note that never contained its line, and the
    // hold committed a false deletion of a live task. A task whose home
    // note we cannot honestly name is conservatively unjudgeable; the
    // vault-wide detector covers it on the next direct scan, and any
    // observation re-import re-establishes obsidianFileDate.
    const out = inferNoteScopedDeletionCandidates({
      observedNotes: NOTE, scannedIds: new Set(),
      tasks: [orphan({ obsidianFileDate: undefined })], inbox: [],
    });
    expect(out).toEqual([]);
  });

  it('never flags: id present, hint advertising the id, own hint present, unobserved note, non-obsidian task, undatable dg id', () => {
    const base = { observedNotes: NOTE, tasks: [], inbox: [] };
    // id itself parsed from the note
    expect(inferNoteScopedDeletionCandidates({ ...base, scannedIds: new Set([ORPHAN_ID]), tasks: [orphan()] })).toEqual([]);
    // a tagged line advertises the legacy id as its obsidianLegacyId hint —
    // scannedIds carries hints, so the check is the same membership test
    expect(inferNoteScopedDeletionCandidates({ ...base, scannedIds: new Set([ORPHAN_ID]), tasks: [orphan()] })).toEqual([]);
    // the task's own hint is present (its line was stamped: id moved on)
    expect(inferNoteScopedDeletionCandidates({
      ...base, scannedIds: new Set([ORPHAN_ID]),
      tasks: [orphan({ id: DG_ID, obsidianBlockId: BLOCK, obsidianLegacyId: ORPHAN_ID })],
    })).toEqual([]);
    // home note not in this batch — no evidence either way
    expect(inferNoteScopedDeletionCandidates({
      ...base, observedNotes: { '2026-08-29': { lastModified: MTIME } },
      scannedIds: new Set(), tasks: [orphan()],
    })).toEqual([]);
    // not an obsidian task
    expect(inferNoteScopedDeletionCandidates({
      ...base, scannedIds: new Set(), tasks: [orphan({ importSource: undefined })],
    })).toEqual([]);
    // a dg id carries no date of its own; without obsidianFileDate it is
    // conservatively unjudgeable
    expect(inferNoteScopedDeletionCandidates({
      ...base, scannedIds: new Set(),
      tasks: [orphan({ id: DG_ID, obsidianBlockId: BLOCK, obsidianFileDate: undefined })],
    })).toEqual([]);
  });

  it('covers inbox tasks and tagged tasks with a matching obsidianFileDate', () => {
    const tagged = orphan({ id: DG_ID, obsidianBlockId: BLOCK });
    const out = inferNoteScopedDeletionCandidates({
      observedNotes: NOTE, scannedIds: new Set(), tasks: [], inbox: [tagged],
    });
    expect(out.map(c => c.id)).toEqual([DG_ID]);
  });
});

describe('inferNoteScopedDeletionCandidates — lines the reporting copy held (2026-12-31)', () => {
  const tagged = orphan({ id: DG_ID, obsidianBlockId: BLOCK });
  const infer = (lines, over = {}) => inferNoteScopedDeletionCandidates({
    observedNotes: NOTE, scannedIds: new Set(), tasks: [tagged], inbox: [],
    goneLines: lines ? { [DATE]: lines } : {}, ...over,
  });
  it('a line that copy never had is no deletion', () => {
    expect(infer({ gone: {}, text: '- [ ] Another ^dg-zzzzzzzz' })).toEqual([]);
  });
  it('a line it had and lost is one, stamped when it first saw it gone, never after the note', () => {
    expect(infer({ gone: { [BLOCK]: '2026-08-29T10:00:00.000Z' }, text: '' })[0].deletedAt).toBe('2026-08-29T10:00:00.000Z');
    expect(infer({ gone: { [BLOCK]: '2099-01-01T00:00:00.000Z' }, text: '' })[0].deletedAt).toBe(MTIME);
  });
  it('a line still in the text that is no task any more counts as before', () => {
    expect(infer({ gone: {}, text: `- [-] ${ORPHAN_RAW} ^dg-${BLOCK}` })[0].deletedAt).toBe(MTIME);
  });
  it('no list (an older plugin, a first report), an untagged task, a deleted note: judged by absence', () => {
    expect(infer(null)).toHaveLength(1);
    expect(infer({ gone: {}, text: '' }, { tasks: [orphan()] })).toHaveLength(1);
    expect(infer({ gone: {}, text: '' }, { observedNotes: { [DATE]: { lastModified: MTIME, deleted: true } } })).toHaveLength(1);
  });
});

describe('reconcileNoteScopedDeletions (wall-clock confirmation hold)', () => {
  const live = new Set([ORPHAN_ID]);
  const cand = { id: ORPHAN_ID, noteDate: DATE, deletedAt: MTIME };
  const T0 = Date.parse('2026-08-31T09:00:00.000Z');
  const HOLD = NOTE_DELETION_HOLD_MS;

  it('THE TIMESCALE PIN (2026-08-31 war): a commit requires ≥90s of wall-clock absence — any number of faster fetches never concludes it sooner', () => {
    // Pend at T0.
    const first = reconcileNoteScopedDeletions({
      pending: {}, candidates: [cand], scannedIds: new Set(), liveIds: live, nowMs: T0,
    });
    expect(first.commits).toEqual([]);
    expect(first.nextPending).toEqual({ [ORPHAN_ID]: { noteDate: DATE, deletedAt: MTIME, pendedAt: T0 } });

    // The war's shape: SSE-speed fetches every ~2s. Each is a subsequent
    // complete fetch with the id absent — the OLD (cycle-counted) hold
    // committed on the very first of these. The wall clock refuses them all.
    let pending = first.nextPending;
    for (let t = T0 + 2_000; t < T0 + HOLD; t += 2_000 * 15) {
      const r = reconcileNoteScopedDeletions({
        pending, candidates: [], scannedIds: new Set(), liveIds: live, nowMs: t,
      });
      expect(r.commits).toEqual([]);
      // Carried forward with the ORIGINAL pendedAt — the clock never resets.
      expect(r.nextPending[ORPHAN_ID].pendedAt).toBe(T0);
      pending = r.nextPending;
    }

    // At T0+90s, a subsequent fetch with the id still absent commits.
    const done = reconcileNoteScopedDeletions({
      pending, candidates: [], scannedIds: new Set(), liveIds: live, nowMs: T0 + HOLD,
    });
    expect(done.commits).toEqual([{ id: ORPHAN_ID, noteDate: DATE, deletedAt: MTIME }]);
    expect(done.nextPending).toEqual({});
  });

  it('the evidencing batch itself never commits, even when 90s have somehow already passed — a SUBSEQUENT fetch is still required', () => {
    const r = reconcileNoteScopedDeletions({
      pending: {}, candidates: [cand], scannedIds: new Set(), liveIds: live, nowMs: T0 + 10 * HOLD,
    });
    expect(r.commits).toEqual([]);
    expect(r.nextPending[ORPHAN_ID]).toBeTruthy();
  });

  it('rescues a pended id that reappears (the other half of a cross-note move) — age is irrelevant to a rescue', () => {
    const { commits, nextPending } = reconcileNoteScopedDeletions({
      pending: { [ORPHAN_ID]: { noteDate: DATE, deletedAt: MTIME, pendedAt: T0 - 10 * HOLD } },
      candidates: [], scannedIds: new Set([ORPHAN_ID]), liveIds: live, nowMs: T0,
    });
    expect(commits).toEqual([]);
    expect(nextPending).toEqual({});
  });

  it('drops a pended id whose task is no longer live (someone else recorded its removal)', () => {
    const { commits, nextPending } = reconcileNoteScopedDeletions({
      pending: { [ORPHAN_ID]: { noteDate: DATE, deletedAt: MTIME, pendedAt: T0 - 10 * HOLD } },
      candidates: [], scannedIds: new Set(), liveIds: new Set(), nowMs: T0,
    });
    expect(commits).toEqual([]);
    expect(nextPending).toEqual({});
  });

  it('an aged-out entry re-evidenced this batch commits with the NEWEST evidence stamp and does not re-pend', () => {
    const newer = { id: ORPHAN_ID, noteDate: DATE, deletedAt: '2026-08-30T18:00:00.000Z' };
    const { commits, nextPending } = reconcileNoteScopedDeletions({
      pending: { [ORPHAN_ID]: { noteDate: DATE, deletedAt: MTIME, pendedAt: T0 - HOLD } },
      candidates: [newer], scannedIds: new Set(), liveIds: live, nowMs: T0,
    });
    expect(commits).toEqual([newer]);
    expect(nextPending).toEqual({});
  });

  it('a still-young entry re-evidenced this batch keeps its ORIGINAL pendedAt but takes the newest evidence stamp', () => {
    const newer = { id: ORPHAN_ID, noteDate: DATE, deletedAt: '2026-08-30T18:00:00.000Z' };
    const { commits, nextPending } = reconcileNoteScopedDeletions({
      pending: { [ORPHAN_ID]: { noteDate: DATE, deletedAt: MTIME, pendedAt: T0 - 60_000 } },
      candidates: [newer], scannedIds: new Set(), liveIds: live, nowMs: T0,
    });
    expect(commits).toEqual([]);
    expect(nextPending).toEqual({
      [ORPHAN_ID]: { noteDate: DATE, deletedAt: newer.deletedAt, pendedAt: T0 - 60_000 },
    });
  });

  it('MIGRATION: a persisted entry without pendedAt starts its clock NOW — never "assume it has already waited"', () => {
    const first = reconcileNoteScopedDeletions({
      pending: { [ORPHAN_ID]: { noteDate: DATE, deletedAt: MTIME } },
      candidates: [], scannedIds: new Set(), liveIds: live, nowMs: T0,
    });
    expect(first.commits).toEqual([]);
    expect(first.nextPending[ORPHAN_ID].pendedAt).toBe(T0);
    const later = reconcileNoteScopedDeletions({
      pending: first.nextPending, candidates: [], scannedIds: new Set(), liveIds: live, nowMs: T0 + HOLD,
    });
    expect(later.commits).toHaveLength(1);
  });
});

describe('the continuity guard + pending store (audit fix C1)', () => {
  const T0 = Date.parse('2026-08-31T09:00:00.000Z');
  const entry = (pendedAt) => ({ noteDate: '2026-08-30', deletedAt: '2026-08-30T20:00:00.000Z', pendedAt });
  const memStorage = (seed = {}) => {
    const m = new Map(Object.entries(seed));
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
      _dump: (k) => m.get(k),
    };
  };

  it('THE C1 PIN: a stale pending entry across a reconcile gap does NOT commit — its clock restarts, because absence was not being watched', () => {
    // The audit's event sequence: entry pended in plugin mode; Obsidian
    // closes; days of direct mode (or the app closed entirely); plugin mode
    // resumes and the FIRST fetch (even empty) used to find an ancient
    // pendedAt and tombstone a LIVE task. Now the gap restarts the clock.
    const staleEntries = { 'obsidian-dg-abc12345': entry(T0 - 3 * 86_400_000) }; // pended 3 days ago
    const lastTouch = T0 - 3 * 86_400_000 + 60_000; // reconcile last ran just after, then nothing
    const guarded = applyPendingContinuityGuard(staleEntries, lastTouch, T0);
    expect(guarded['obsidian-dg-abc12345'].pendedAt).toBe(T0); // clock restarted
    // Fed into the reconcile that used to commit: it now pends, not commits.
    const { commits, nextPending } = reconcileNoteScopedDeletions({
      pending: guarded, candidates: [], scannedIds: new Set(),
      liveIds: new Set(['obsidian-dg-abc12345']), nowMs: T0,
    });
    expect(commits).toEqual([]);
    expect(nextPending['obsidian-dg-abc12345'].pendedAt).toBe(T0);
    // And with CONTINUOUS watching (recent touch), the guard changes nothing
    // and a genuinely held-and-confirmed entry still commits — the hold's
    // normal operation is untouched.
    const watched = { 'obsidian-dg-abc12345': entry(T0 - NOTE_DELETION_HOLD_MS - 1000) };
    const passthrough = applyPendingContinuityGuard(watched, T0 - 30_000, T0);
    expect(passthrough).toBe(watched); // same object — no rewrite
    const confirmed = reconcileNoteScopedDeletions({
      pending: passthrough, candidates: [], scannedIds: new Set(),
      liveIds: new Set(['obsidian-dg-abc12345']), nowMs: T0,
    });
    expect(confirmed.commits).toHaveLength(1);
  });

  it('gap semantics: within the bound passes through; beyond it, unknown (null), and future-skewed touches all restart clocks', () => {
    const entries = { id1: entry(T0 - 200_000) };
    expect(applyPendingContinuityGuard(entries, T0 - PENDING_CONTINUITY_GAP_MS, T0)).toBe(entries); // exactly at bound = continuous
    expect(applyPendingContinuityGuard(entries, T0 - PENDING_CONTINUITY_GAP_MS - 1, T0).id1.pendedAt).toBe(T0);
    expect(applyPendingContinuityGuard(entries, null, T0).id1.pendedAt).toBe(T0); // v1 migration / fresh store
    expect(applyPendingContinuityGuard(entries, T0 + 60_000, T0).id1.pendedAt).toBe(T0); // clock skew backward
    expect(applyPendingContinuityGuard({}, null, T0)).toEqual({}); // empty stays empty
  });

  it('the store round-trips the v2 envelope and migrates a legacy v1 flat map with unknown continuity', () => {
    const storage = memStorage();
    // v2 round trip.
    writePendingNoteDeletions({ a: entry(T0) }, T0, storage);
    const back = readPendingNoteDeletions(storage);
    expect(back.entries.a.pendedAt).toBe(T0);
    expect(back.touchedAt).toBe(T0);
    // Legacy v1 (bare entries map, the pre-fix shape) → entries kept,
    // touchedAt null → the guard restarts clocks (conservative migration).
    const legacy = memStorage({ [PENDING_NOTE_DELETIONS_KEY]: JSON.stringify({ b: entry(T0 - 86_400_000) }) });
    const migrated = readPendingNoteDeletions(legacy);
    expect(migrated.entries.b).toBeTruthy();
    expect(migrated.touchedAt).toBe(null);
    expect(applyPendingContinuityGuard(migrated.entries, migrated.touchedAt, T0).b.pendedAt).toBe(T0);
    // Corruption reads empty.
    const corrupt = memStorage({ [PENDING_NOTE_DELETIONS_KEY]: 'not json' });
    expect(readPendingNoteDeletions(corrupt)).toEqual({ entries: {}, touchedAt: null });
  });
});

describe('inferNoteScopedDeletionCandidates — path-keyed notes (companion §6)', () => {
  it('a task claiming a scoped note by path is judged by that path\'s observation; a daily task never by a path', () => {
    const tasks = [
      { id: 'obsidian-dg-a', importSource: 'obsidian', obsidianNotePath: 'Projects/House.md' },
      { id: 'obsidian-dg-b', importSource: 'obsidian', obsidianNotePath: 'Projects/House.md' },
      { id: 'obsidian-dg-c', importSource: 'obsidian', obsidianNotePath: 'Projects/Other.md' },
      { id: 'obsidian-dg-d', importSource: 'obsidian', obsidianFileDate: '2026-09-02' },
    ];
    const out = inferNoteScopedDeletionCandidates({
      observedNotes: {},
      observedPaths: { 'Projects/House.md': { lastModified: '2026-09-02T10:00:00Z' } },
      scannedIds: new Set(['obsidian-dg-a']),
      tasks, inbox: [],
    });
    expect(out).toEqual([{ id: 'obsidian-dg-b', noteDate: 'Projects/House.md', deletedAt: '2026-09-02T10:00:00Z' }]);
  });
});
