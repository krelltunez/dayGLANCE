import { describe, expect, it } from 'vitest';
import {
  applyRemoteDelete, applyRemoteEntity, claimEnergyScores, energyScoreFor, energyScoreId, energyScoresEqual, mergeEnergyScores,
  normalizeEnergyScores, pickEnergyScore, setEnergyScore,
} from '../src/index.js';

const T1 = '2026-12-20T08:00:00.000Z';
const T2 = '2026-12-20T09:00:00.000Z';
const DAY = '2026-12-20';
const row = (value, extra = {}) => {
  const r = { date: DAY, owner: null, value, source: 'manual', setAt: T1, ...extra };
  return { id: energyScoreId(r.date, r.owner), ...r };
};

describe('a value is a whole number from 0 to 100, or none', () => {
  it('takes 0 and 100, and keeps a day that was set to 0 apart from one that was not set', () => {
    const list = setEnergyScore(setEnergyScore([], { date: DAY, value: 0, at: T1 }), { date: '2026-12-21', value: 100, at: T1 });
    expect(energyScoreFor(list, DAY)).toMatchObject({ value: 0 });
    expect(energyScoreFor(list, '2026-12-21')).toMatchObject({ value: 100 });
    expect(energyScoreFor(list, '2026-12-22')).toBeNull();
  });

  it.each([101, -1, 7.5, '70', true, NaN])('refuses %s: nothing is written, and a pulled row with it is no row', (value) => {
    const held = [row(50)];
    expect(setEnergyScore(held, { date: DAY, value, at: T2 })).toBe(held);
    expect(normalizeEnergyScores([row(value)])).toEqual([]);
  });
});

describe('setting a day', () => {
  it('replaces the day rather than adding to it, whoever wrote it', () => {
    const list = setEnergyScore(setEnergyScore([], { date: DAY, value: 40, at: T1 }), { date: DAY, value: 74, source: 'mcp', at: T2 });
    expect(list).toEqual([row(74, { source: 'mcp', setAt: T2 })]);
  });

  it('the same value again is no write', () => {
    const list = [row(40)];
    expect(setEnergyScore(list, { date: DAY, value: 40, source: 'mcp', at: T2 })).toBe(list);
    expect(setEnergyScore(list, { date: '2026-12-21', value: null, at: T2 })).toBe(list);
  });

  it('outranks the row it replaces on a clock that is behind', () => {
    const ahead = [row(40, { setAt: T2 })];
    const next = setEnergyScore(ahead, { date: DAY, value: 60, at: T1 });
    expect(pickEnergyScore(next[0], ahead[0]).value).toBe(60);
  });

  it('a cleared day is a row, so the clear reaches the other device', () => {
    const cleared = setEnergyScore([row(40)], { date: DAY, value: null, at: T2 });
    expect(energyScoreFor(cleared, DAY)).toBeNull();
    expect(energyScoreFor(mergeEnergyScores([row(40)], cleared).merged, DAY)).toBeNull();
  });
});

describe('one member, never another', () => {
  const list = [row(20, { owner: 'ann' }), row(90, { owner: 'bob' }), row(55)];
  it("reads the member asked for, and nobody's row for nobody", () => {
    expect(energyScoreFor(list, DAY, 'ann').value).toBe(20);
    expect(energyScoreFor(list, DAY, 'bob').value).toBe(90);
    expect(energyScoreFor(list, DAY, 'cat')).toBeNull();
    expect(energyScoreFor(list, DAY).value).toBe(55);
  });
  it("a write touches only the writer's row", () => {
    const next = setEnergyScore(list, { date: DAY, owner: 'ann', value: 30, at: T2 });
    expect(energyScoreFor(next, DAY, 'bob')).toEqual(list[1]);
    expect(energyScoreFor(next, DAY)).toEqual(list[2]);
  });
});

describe('merging', () => {
  it('the newer copy of a day wins, in either order and applied again', () => {
    const a = [row(40), row(10, { date: '2026-12-18' })];
    const b = [row(70, { setAt: T2 }), row(20, { date: '2026-12-19' })];
    const ab = mergeEnergyScores(a, b).merged;
    expect(ab.map((r) => [r.date, r.value])).toEqual([['2026-12-18', 10], ['2026-12-19', 20], [DAY, 70]]);
    expect(mergeEnergyScores(b, a).merged).toEqual(ab);
    expect(mergeEnergyScores(ab, a).merged).toEqual(ab);
  });

  it('two copies with one stamp converge', () => {
    const a = [row(40)];
    const b = [row(70)];
    expect(mergeEnergyScores(a, b).merged).toEqual(mergeEnergyScores(b, a).merged);
  });

  it('a side without the list said nothing: the other passes through and nothing is flagged', () => {
    const rows = [row(40)];
    expect(mergeEnergyScores(undefined, rows)).toEqual({ merged: rows, localChanged: false, remoteChanged: false });
    expect(mergeEnergyScores(undefined, undefined).merged).toBeUndefined();
    // A remote without it is healed by a device that does sync.
    expect(mergeEnergyScores(rows, undefined)).toMatchObject({ merged: rows, localChanged: false, remoteChanged: true });
  });

  it('an empty list from a device that syncs takes the other side in', () => {
    expect(mergeEnergyScores([], [row(40)])).toEqual({ merged: [row(40)], localChanged: true, remoteChanged: false });
  });

  it('compares by content, not order', () => {
    expect(energyScoresEqual([row(1), row(2, { owner: 'a' })], [row(2, { owner: 'a' }), row(1)])).toBe(true);
    expect(energyScoresEqual([row(1)], [row(2)])).toBe(false);
  });
});

describe('values from before the household had members', () => {
  it('become the named user\'s, with their stamps and sources', () => {
    const next = claimEnergyScores([row(40, { source: 'mcp' })], 'ann');
    expect(energyScoreFor(next, DAY, 'ann')).toMatchObject({ value: 40, source: 'mcp', setAt: T1 });
  });

  it('stay readable on a device of theirs that has not been told who they are', () => {
    expect(energyScoreFor(claimEnergyScores([row(40)], 'ann'), DAY)).toMatchObject({ value: 40 });
  });

  it("do not replace what the user has set under their own name since", () => {
    const next = claimEnergyScores([row(40), row(80, { owner: 'ann', setAt: T2 })], 'ann');
    expect(energyScoreFor(next, DAY, 'ann').value).toBe(80);
  });

  it('are not taken by a second member once the first has them', () => {
    const list = claimEnergyScores([row(40)], 'ann');
    expect(claimEnergyScores(list, 'bob')).toBe(list);
    expect(energyScoreFor(list, DAY, 'bob')).toBeNull();
  });

  it('nobody named: nothing to do', () => {
    const list = [row(40)];
    expect(claimEnergyScores(list, null)).toBe(list);
  });
});

describe('a pulled row', () => {
  const entity = (r) => ({ _kind: 'energyScores', value: r });
  it('is merged by its stamp, not written over what is here', () => {
    const data = { energyScores: [row(70, { setAt: T2 })] };
    applyRemoteEntity(data, entity(row(40)));
    expect(energyScoreFor(data.energyScores, DAY).value).toBe(70);
    applyRemoteEntity(data, entity(row(90, { setAt: '2026-12-20T10:00:00.000Z' })));
    expect(energyScoreFor(data.energyScores, DAY).value).toBe(90);
  });

  it('is not removed by a pulled deletion: a cleared day is a row, so nothing here deletes one', () => {
    const data = { energyScores: [row(70)] };
    applyRemoteDelete(data, `energyScores:${DAY}`);
    expect(data.energyScores).toEqual([row(70)]);
  });
});
