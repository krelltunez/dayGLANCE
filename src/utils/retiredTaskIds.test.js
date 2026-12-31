import { describe, it, expect } from 'vitest';
import {
  recordRetirements,
  mergeRetiredTaskIds,
  pruneRetiredTaskIds,
  resolveRetirement,
  applyTaskRetirements,
  applyRetirementsToTaskLists,
  isTombstonedRemint,
  isLiveCollisionMint,
} from './retiredTaskIds.js';

const T1 = '2026-07-08T10:00:00.000Z';
const T2 = '2026-07-08T11:00:00.000Z';
const T3 = '2026-07-08T12:00:00.000Z';
const entry = (retiredAt, successor) => ({ retiredAt, successor });
const task = (id, lastModified, extra = {}) => ({
  id, title: `task ${id}`, completed: false, notes: '', subtasks: [], lastModified, ...extra,
});

describe('recordRetirements', () => {
  it('adds entries for every retired id against one successor', () => {
    const rec = recordRetirements({}, ['L', 'M'], 'N', T1);
    expect(rec).toEqual({ L: entry(T1, 'N'), M: entry(T1, 'N') });
  });
  it('a newer retirement overwrites; an older one does not', () => {
    const rec = recordRetirements({ L: entry(T2, 'B') }, ['L'], 'C', T1);
    expect(rec.L).toEqual(entry(T2, 'B')); // T1 < T2 → kept
    const rec2 = recordRetirements({ L: entry(T1, 'B') }, ['L'], 'C', T2);
    expect(rec2.L).toEqual(entry(T2, 'C'));
  });
});

describe('mergeRetiredTaskIds — divergent successors (the (a) case)', () => {
  it('per-key LWW on retiredAt: the newer retirement wins', () => {
    const a = { L: entry(T1, 'obsidian-dg-aaa') };
    const b = { L: entry(T2, 'obsidian-dg-bbb') };
    expect(mergeRetiredTaskIds(a, b).L).toEqual(entry(T2, 'obsidian-dg-bbb'));
    expect(mergeRetiredTaskIds(b, a).L).toEqual(entry(T2, 'obsidian-dg-bbb')); // symmetric
  });
  it('exact-tie breaks deterministically on the successor string, both merge orders', () => {
    const a = { L: entry(T1, 'obsidian-dg-aaa') };
    const b = { L: entry(T1, 'obsidian-dg-bbb') };
    expect(mergeRetiredTaskIds(a, b).L.successor).toBe('obsidian-dg-bbb');
    expect(mergeRetiredTaskIds(b, a).L.successor).toBe('obsidian-dg-bbb');
  });
  it('a malformed entry never beats a well-formed one; two malformed entries drop', () => {
    const good = { L: entry(T1, 'S') };
    expect(mergeRetiredTaskIds(good, { L: { bogus: true } }).L).toEqual(entry(T1, 'S'));
    expect(mergeRetiredTaskIds({ L: 'junk' }, good).L).toEqual(entry(T1, 'S'));
    expect(mergeRetiredTaskIds({ L: 'junk' }, { L: null })).toEqual({});
  });
  it('union: disjoint keys both survive', () => {
    const m = mergeRetiredTaskIds({ L: entry(T1, 'S1') }, { M: entry(T2, 'S2') });
    expect(Object.keys(m).sort()).toEqual(['L', 'M']);
  });
});

describe('pruneRetiredTaskIds — the (c) retention rule', () => {
  const cutoff = new Date(T2);
  it('drops entries strictly older than the cutoff, keeps the rest', () => {
    const pruned = pruneRetiredTaskIds({ old: entry(T1, 'S'), fresh: entry(T3, 'S') }, cutoff);
    expect(pruned).toEqual({ fresh: entry(T3, 'S') });
  });
  it('drops unparseable entries (a retirement we cannot date cannot be honored predictably)', () => {
    const pruned = pruneRetiredTaskIds({ bad: entry('not-a-date', 'S'), junk: 'x', ok: entry(T3, 'S') }, cutoff);
    expect(pruned).toEqual({ ok: entry(T3, 'S') });
  });
  it('returns the SAME map when nothing changed (no spurious diff churn)', () => {
    const rec = { ok: entry(T3, 'S') };
    expect(pruneRetiredTaskIds(rec, cutoff)).toBe(rec);
  });
});

describe('resolveRetirement — the (b) chain semantics', () => {
  it('resolves a direct entry', () => {
    expect(resolveRetirement({ L: entry(T1, 'N') }, 'L')).toBe('N');
  });
  it('collapses a stale L→M hop through M→N', () => {
    const rec = { L: entry(T1, 'M'), M: entry(T2, 'N') };
    expect(resolveRetirement(rec, 'L')).toBe('N');
    expect(resolveRetirement(rec, 'M')).toBe('N');
  });
  it('null for an unretired id; cycle-guarded (stops at the last sound step)', () => {
    expect(resolveRetirement({ L: entry(T1, 'N') }, 'X')).toBeNull();
    const cyclic = { A: entry(T1, 'B'), B: entry(T1, 'A') };
    expect(resolveRetirement(cyclic, 'A')).toBe('B');
  });
});

describe('applyTaskRetirements — the (d) supersede-regardless-of-timestamps rule', () => {
  const REC = { L: entry(T2, 'S') };

  it('drops a retired row OLDER than its live successor (plain supersede)', () => {
    const list = [task('S', T2), task('L', T1)];
    const out = applyTaskRetirements(list, REC, new Set(['S', 'L']));
    expect(out.map((t) => t.id)).toEqual(['S']);
    expect(out[0].lastModified).toBe(T2); // successor untouched
  });

  it('redirects a retired row NEWER than its successor: content moves onto the successor, identity stays', () => {
    const succ = task('S', T1, { obsidianBlockId: 'k3x9q2mf', obsidianRawTitle: 'Buy milk', importSource: 'obsidian' });
    const retired = task('L', T3, { title: 'edited offline #obsidian', completed: true, importSource: 'obsidian', obsidianRawTitle: 'stale raw' });
    const out = applyTaskRetirements([succ, retired], REC, new Set(['S', 'L']));
    expect(out).toHaveLength(1);
    const s = out[0];
    expect(s.id).toBe('S');                        // identity: successor's
    expect(s.obsidianBlockId).toBe('k3x9q2mf');    // identity: successor's
    expect(s.obsidianRawTitle).toBe('Buy milk');   // "what the vault line says" stays the successor's
    expect(s.title).toBe('edited offline #obsidian'); // content: the newer retired copy's
    expect(s.completed).toBe(true);
    expect(s.lastModified).toBe(T3);               // the edit keeps its recency for LWW onward
  });

  it('keeps a retired row whose successor is NOT live anywhere (conservative fallback)', () => {
    const list = [task('L', T3)];
    const out = applyTaskRetirements(list, REC, new Set(['L']));
    expect(out.map((t) => t.id)).toEqual(['L']);
  });

  it('cross-list: a retired row is dropped when its successor lives in the OTHER list', () => {
    const { tasks, unscheduledTasks } = applyRetirementsToTaskLists(
      { tasks: [task('S', T2)], unscheduledTasks: [task('L', T1)] }, REC,
    );
    expect(tasks.map((t) => t.id)).toEqual(['S']);
    expect(unscheduledTasks).toEqual([]);
  });

  it('a successor in the RECYCLE BIN counts as live: the retired copy is superseded, the bin is untouched (audit M8)', () => {
    const bin = [task('S', T2)];
    const { tasks, unscheduledTasks } = applyRetirementsToTaskLists(
      { tasks: [task('L', T3)], unscheduledTasks: [], recycleBin: bin }, REC,
    );
    expect(tasks).toEqual([]);
    expect(unscheduledTasks).toEqual([]);
    expect(bin.map((t) => t.id)).toEqual(['S']);
  });

  it('returns the same array when the record touches nothing', () => {
    const list = [task('X', T1)];
    expect(applyTaskRetirements(list, REC, new Set(['X']))).toBe(list);
  });
});

describe('isLiveCollisionMint — the live-collision refusal (2026-09-13 duplicate lines)', () => {
  it('REFUSES when the derived id is live as a different task (a second line with the same title in the same note)', () => {
    expect(isLiveCollisionMint('obsidian-2026-09-13-legacy', 'obsidian-dg-s1mdh1zu', new Set(['obsidian-dg-s1mdh1zu']))).toBe(true);
  });
  it('does NOT refuse a derived id nobody holds (an ordinary first stamp), nor the task deriving its own id', () => {
    expect(isLiveCollisionMint('obsidian-2026-09-13-legacy', 'obsidian-dg-s1mdh1zu', new Set(['obsidian-dg-other']))).toBe(false);
    expect(isLiveCollisionMint('obsidian-dg-s1mdh1zu', 'obsidian-dg-s1mdh1zu', new Set(['obsidian-dg-s1mdh1zu']))).toBe(false);
  });
  it('never refuses without a live-id set', () => {
    expect(isLiveCollisionMint('x', 'obsidian-dg-s1mdh1zu', null)).toBe(false);
  });
});

describe('isTombstonedRemint — the re-mint refusal (2026-08-31 db-tier retire/tombstone war)', () => {
  // The war's exact shape: the legacy row resurrects each cycle, stamp-on-
  // sight re-derives the SAME dg successor, whose retirement is already on
  // the record and whose row is already tombstoned. All three legs must hold.
  const LEGACY = 'obsidian-2026-08-30-j1wnjt';
  const DG = 'obsidian-dg-l9691i4b';
  const REC = { [LEGACY]: entry(T1, DG) };

  it('REFUSES the war shape: record names this exact successor, successor tombstoned in ANY bundle, not live', () => {
    expect(isTombstonedRemint(REC, LEGACY, DG, [{ [DG]: T2 }], new Set([LEGACY]))).toBe(true);
    // Second bundle position works too (deletedTaskIds vs deletedObsidianKeys).
    expect(isTombstonedRemint(REC, LEGACY, DG, [{}, { [DG]: T2 }], new Set([LEGACY]))).toBe(true);
    // Tombstone value shape is irrelevant — membership is the fact.
    expect(isTombstonedRemint(REC, LEGACY, DG, [{ [DG]: null }], new Set())).toBe(true);
  });

  it('resolves TRANSITIVELY: a chain ending at the tombstoned successor still refuses', () => {
    const chained = { [LEGACY]: entry(T1, 'mid'), mid: entry(T2, DG) };
    expect(isTombstonedRemint(chained, LEGACY, DG, [{ [DG]: T3 }], new Set())).toBe(true);
  });

  it('does NOT refuse a genuinely new identity: no record entry, or a record naming a DIFFERENT successor', () => {
    expect(isTombstonedRemint({}, LEGACY, DG, [{ [DG]: T2 }], new Set())).toBe(false);
    expect(isTombstonedRemint({ [LEGACY]: entry(T1, 'obsidian-dg-other') }, LEGACY, DG, [{ [DG]: T2 }], new Set())).toBe(false);
  });

  it('does NOT refuse when the successor is merely ABSENT without a tombstone — an ordinary first stamp mid-flight', () => {
    expect(isTombstonedRemint(REC, LEGACY, DG, [{}, {}], new Set([LEGACY]))).toBe(false);
    expect(isTombstonedRemint(REC, LEGACY, DG, [], new Set([LEGACY]))).toBe(false);
  });

  it('does NOT refuse a LIVE successor (even with a lingering tombstone) — the retirement apply path owns that case', () => {
    expect(isTombstonedRemint(REC, LEGACY, DG, [{ [DG]: T2 }], new Set([LEGACY, DG]))).toBe(false);
  });

  it('malformed record entries never refuse (validEntry gates resolution)', () => {
    expect(isTombstonedRemint({ [LEGACY]: { successor: DG } }, LEGACY, DG, [{ [DG]: T2 }], new Set())).toBe(false);
    expect(isTombstonedRemint({ [LEGACY]: { retiredAt: T1 } }, LEGACY, DG, [{ [DG]: T2 }], new Set())).toBe(false);
  });
});

describe('AUDIT FIX M9 — the fuse extension: an aged retirement outlives the cutoff while its successor is still tombstoned', () => {
  const T0 = '2026-06-01T00:00:00.000Z'; // retirement, aged out
  const T1 = '2026-07-01T00:00:00.000Z'; // successor's tombstone, younger
  const cutoff = new Date('2026-06-15T00:00:00.000Z');

  it('kept: the retirement is past the cutoff but a surviving tombstone names its direct successor (both legs of the refusal stay on the record)', () => {
    const rec = { L: entry(T0, 'S') };
    const kept = pruneRetiredTaskIds(rec, cutoff, [{}, { S: T1 }]);
    expect(kept).toBe(rec);
    // ...and the refusal it keeps armed still fires.
    expect(isTombstonedRemint(kept, 'L', 'S', [{ S: T1 }], new Set())).toBe(true);
  });

  it('pruned: the tombstone is itself past the cutoff — the two legs go together, at the tombstone\'s age', () => {
    const rec = { L: entry(T0, 'S') };
    expect(pruneRetiredTaskIds(rec, cutoff, [{ S: '2026-06-02T00:00:00.000Z' }])).toEqual({});
  });

  it('pruned: no bundle names the successor (a tombstone on some OTHER id extends nothing)', () => {
    const rec = { L: entry(T0, 'S') };
    expect(pruneRetiredTaskIds(rec, cutoff, [{ other: T1 }])).toEqual({});
    expect(pruneRetiredTaskIds(rec, cutoff)).toEqual({});
  });

  it('unaffected: an entry inside the window is kept regardless of bundles; unparseable entries still drop', () => {
    const rec = { fresh: entry(T1, 'S'), bad: entry('nope', 'S') };
    expect(pruneRetiredTaskIds(rec, cutoff, [{ S: T1 }])).toEqual({ fresh: entry(T1, 'S') });
  });
});

describe('placementTokenOwner: whose token a task on its way into a note derives', async () => {
  const { placementTokenOwner } = await import('./retiredTaskIds.js');
  const T = 'obsidian-dg-aaaa1111';
  const at = '2026-12-31T10:00:00.000Z';

  it('is free when nobody holds it, and when the retirement is this task\'s own', () => {
    expect(placementTokenOwner({}, 'u1', T, new Set())).toBe('free');
    expect(placementTokenOwner({ u1: { retiredAt: at, successor: T } }, 'u1', T, new Set())).toBe('free');
  });
  it('waits when it is live and nothing says whose it is', () => {
    expect(placementTokenOwner({}, 'u1', T, new Set([T]))).toBe('wait');
  });
  it('is taken when another task was given it, live or gone, or this pass gave it away', () => {
    const record = { u2: { retiredAt: at, successor: T } };
    expect(placementTokenOwner(record, 'u1', T, new Set([T]))).toBe('taken');
    expect(placementTokenOwner(record, 'u1', T, new Set())).toBe('taken');
    expect(placementTokenOwner({}, 'u1', T, new Set(), new Set([T]))).toBe('taken');
  });
});

describe('a move made under the retired id', async () => {
  const { applyRetirementsToTaskLists } = await import('./retiredTaskIds.js');
  const T = 'obsidian-dg-aaaa1111';
  const record = { u1: { retiredAt: '2026-12-31T10:00:00.000Z', successor: T } };
  const placed = { id: T, title: 'Oil the lock #obsidian', importSource: 'obsidian', obsidianBlockId: 'aaaa1111', obsidianNotePath: 'Projects/House.md', lastModified: '2026-12-31T10:00:00.000Z' };
  const dragged = (lastModified) => ({ id: 'u1', title: 'Oil the lock', date: '2026-12-31', startTime: '11:00', lastModified });

  it('takes the successor along to the timeline, still in its note', () => {
    const out = applyRetirementsToTaskLists({ tasks: [dragged('2026-12-31T10:01:00.000Z')], unscheduledTasks: [placed] }, record);
    expect(out.unscheduledTasks).toEqual([]);
    expect(out.tasks).toHaveLength(1);
    expect(out.tasks[0]).toMatchObject({ id: T, startTime: '11:00', obsidianNotePath: 'Projects/House.md', importSource: 'obsidian' });
  });
  it('leaves the successor where it is when the old copy is not newer', () => {
    const out = applyRetirementsToTaskLists({ tasks: [dragged('2026-12-31T09:00:00.000Z')], unscheduledTasks: [placed] }, record);
    expect(out).toEqual({ tasks: [], unscheduledTasks: [placed] });
  });
});
