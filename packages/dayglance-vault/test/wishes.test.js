// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  normalizeWishes, mergeWishes, wishesEqual, listWishes, addWish, editWish, removeWish, restoreWish, WISH_TEXT_MAX, moveWish,
} from '../src/wishes.js';

const T1 = '2026-12-20T10:00:00.000Z';
const T2 = '2026-12-21T10:00:00.000Z';
const T3 = '2026-12-22T10:00:00.000Z';
const row = (id, extra = {}) => ({ id, kind: 'wish', text: `text ${id}`, order: 1, createdAt: T1, updatedAt: T1, ...extra });

describe('normalizeWishes', () => {
  it('keeps well-formed rows and drops what is not one', () => {
    const out = normalizeWishes({ a: row('a'), b: { kind: 'vision', text: 'x' }, c: null, d: 'text' });
    expect(Object.keys(out)).toEqual(['a']);
  });

  it('is an empty map for anything that is not a map', () => {
    for (const raw of [null, undefined, [], 'x', 3]) expect(normalizeWishes(raw)).toEqual({});
  });

  it('takes the id from the key and drops the text of a removed row', () => {
    const out = normalizeWishes({ a: { ...row('zzz'), deleted: true } });
    expect(out.a).toMatchObject({ id: 'a', text: '', deleted: true });
  });
});

describe('addWish, editWish, removeWish', () => {
  it('adds a row at the end of its kind, trimmed and stamped', () => {
    let map = addWish({}, { id: 'a', kind: 'wish', text: '  Become an author ', at: T1 });
    map = addWish(map, { id: 'm', kind: 'motto', text: 'Slow is smooth', at: T1 });
    map = addWish(map, { id: 'b', kind: 'wish', text: 'Hike at 60', at: T2 });
    expect(map.a).toEqual({ id: 'a', kind: 'wish', text: 'Become an author', order: 1, createdAt: T1, updatedAt: T1 });
    expect(map.b.order).toBe(2);
    expect(map.m.order).toBe(1);
  });

  it('adds nothing for blank text, an unknown kind or an id already there', () => {
    const map = addWish({}, { id: 'a', kind: 'wish', text: 'One', at: T1 });
    expect(addWish(map, { id: 'b', kind: 'wish', text: '   ', at: T2 })).toBe(map);
    expect(addWish(map, { id: 'b', kind: 'vision', text: 'x', at: T2 })).toBe(map);
    expect(addWish(map, { id: 'a', kind: 'wish', text: 'Two', at: T2 })).toBe(map);
  });

  it('orders a new row after a removed one, so it never lands between rows another device holds', () => {
    let map = addWish({}, { id: 'a', kind: 'wish', text: 'One', at: T1 });
    map = removeWish(map, 'a', T2);
    map = addWish(map, { id: 'b', kind: 'wish', text: 'Two', at: T3 });
    expect(map.b.order).toBe(2);
  });

  it('records the member under multi-user', () => {
    expect(addWish({}, { id: 'a', kind: 'wish', text: 'One', owner: 'u1', at: T1 }).a.owner).toBe('u1');
  });

  it('cuts text at the line limit', () => {
    const map = addWish({}, { id: 'a', kind: 'wish', text: 'x'.repeat(WISH_TEXT_MAX + 50), at: T1 });
    expect(map.a.text).toHaveLength(WISH_TEXT_MAX);
  });

  it('edits the text and stamps the row; the same text changes nothing', () => {
    const map = addWish({}, { id: 'a', kind: 'wish', text: 'One', at: T1 });
    expect(editWish(map, 'a', ' One ', T2)).toBe(map);
    const next = editWish(map, 'a', 'Two', T2);
    expect(next.a).toMatchObject({ text: 'Two', createdAt: T1, updatedAt: T2 });
  });

  it('removes a row emptied by an edit, as a tombstone with no text', () => {
    const map = addWish({}, { id: 'a', kind: 'wish', text: 'One', at: T1 });
    const next = editWish(map, 'a', '   ', T2);
    expect(next.a).toMatchObject({ deleted: true, text: '', updatedAt: T2 });
    expect(Object.keys(next)).toEqual(['a']);
  });

  it('does not edit or remove a row that is gone', () => {
    const map = removeWish(addWish({}, { id: 'a', kind: 'wish', text: 'One', at: T1 }), 'a', T2);
    expect(editWish(map, 'a', 'Back', T3)).toBe(map);
    expect(removeWish(map, 'a', T3)).toBe(map);
    expect(removeWish(map, 'nope', T3)).toBe(map);
  });
});

describe('restoreWish', () => {
  const live = addWish({}, { id: 'a', kind: 'wish', text: 'One', owner: 'me', at: T1 });
  const row = live.a;
  const gone = removeWish(live, 'a', T2);

  it('puts a removed row back as it was, under its id, with a new stamp', () => {
    const back = restoreWish(gone, row, T3);
    expect(back.a).toEqual({ ...row, updatedAt: T3 });
    expect(back.a.deleted).toBeUndefined();
    expect(listWishes(back, 'wish').map((w) => w.text)).toEqual(['One']);
  });

  it('outranks the tombstone on a device that still holds it, in either order', () => {
    const back = restoreWish(gone, row, T3);
    expect(mergeWishes(gone, back).a.text).toBe('One');
    expect(mergeWishes(back, gone).a.text).toBe('One');
  });

  it('leaves a row that is not a tombstone here, and restores nothing from a tombstone or a blank', () => {
    expect(restoreWish(live, row, T3)).toBe(live);
    expect(restoreWish(gone, gone.a, T3)).toBe(gone);
    expect(restoreWish(gone, { ...row, text: '  ' }, T3)).toBe(gone);
    expect(restoreWish(gone, null, T3)).toBe(gone);
  });
});

describe('listWishes', () => {
  const map = {
    b: row('b', { order: 2 }),
    a: row('a', { order: 1 }),
    gone: row('gone', { order: 3, deleted: true }),
    m: row('m', { kind: 'motto' }),
    theirs: row('theirs', { order: 4, owner: 'u2' }),
    mine: row('mine', { order: 5, owner: 'u1' }),
  };

  it('lists one kind in order, without removed rows', () => {
    expect(listWishes(map, 'wish').map((r) => r.id)).toEqual(['a', 'b', 'theirs', 'mine']);
    expect(listWishes(map, 'motto').map((r) => r.id)).toEqual(['m']);
  });

  it('shows a member their own rows and the ones no member owns', () => {
    expect(listWishes(map, 'wish', 'u1').map((r) => r.id)).toEqual(['a', 'b', 'mine']);
  });

  it('orders rows two devices added at the same position by when they were written', () => {
    const tie = { late: row('late', { order: 1, createdAt: T2 }), early: row('early', { order: 1, createdAt: T1 }) };
    expect(listWishes(tie, 'wish').map((r) => r.id)).toEqual(['early', 'late']);
  });
});

describe('mergeWishes', () => {
  it('keeps the rows each device wrote', () => {
    const merged = mergeWishes({ a: row('a') }, { b: row('b') });
    expect(Object.keys(merged).sort()).toEqual(['a', 'b']);
  });

  it('keeps the newer copy of a row, whichever side holds it', () => {
    const older = { a: row('a', { text: 'old', updatedAt: T1 }) };
    const newer = { a: row('a', { text: 'new', updatedAt: T2 }) };
    expect(mergeWishes(older, newer).a.text).toBe('new');
    expect(mergeWishes(newer, older).a.text).toBe('new');
  });

  it('a removal travels: the tombstone beats the older row it removed', () => {
    const live = { a: row('a', { updatedAt: T1 }) };
    const gone = { a: row('a', { text: '', deleted: true, updatedAt: T2 }) };
    expect(mergeWishes(live, gone).a.deleted).toBe(true);
    expect(mergeWishes(gone, live).a.deleted).toBe(true);
    expect(listWishes(mergeWishes(live, gone), 'wish')).toEqual([]);
  });

  it('an edit made after a removal elsewhere does not bring the row back', () => {
    // editWish refuses a removed row, so a later stamp on a live copy can only
    // come from a device that had not seen the removal: the later write wins.
    const gone = { a: row('a', { text: '', deleted: true, updatedAt: T2 }) };
    const editedLater = { a: row('a', { text: 'kept after all', updatedAt: T3 }) };
    expect(mergeWishes(gone, editedLater).a).toMatchObject({ text: 'kept after all' });
    expect(mergeWishes(editedLater, gone).a).toMatchObject({ text: 'kept after all' });
  });

  it('on equal stamps a removal wins, in either order', () => {
    const live = { a: row('a', { updatedAt: T2 }) };
    const gone = { a: row('a', { text: '', deleted: true, updatedAt: T2 }) };
    expect(mergeWishes(live, gone).a.deleted).toBe(true);
    expect(mergeWishes(gone, live).a.deleted).toBe(true);
  });

  it('on equal stamps two different texts give one answer, in either order', () => {
    const x = { a: row('a', { text: 'alpha', updatedAt: T2 }) };
    const y = { a: row('a', { text: 'beta', updatedAt: T2 }) };
    expect(mergeWishes(x, y)).toEqual(mergeWishes(y, x));
  });

  it('is idempotent and returns the local reference when nothing changes', () => {
    const local = { a: row('a', { updatedAt: T2 }), b: row('b') };
    const remote = { a: row('a', { updatedAt: T1 }), b: row('b') };
    expect(mergeWishes(local, remote)).toBe(local);
    const merged = mergeWishes(local, { c: row('c') });
    expect(mergeWishes(merged, { c: row('c') })).toBe(merged);
  });

  it('never prunes a tombstone, however old', () => {
    const gone = { a: row('a', { text: '', deleted: true, updatedAt: '2019-01-01T00:00:00.000Z' }) };
    expect(mergeWishes(gone, {}).a.deleted).toBe(true);
    expect(mergeWishes({}, gone).a.deleted).toBe(true);
  });

  it('survives a side that is missing or malformed', () => {
    const local = { a: row('a') };
    expect(mergeWishes(local, null)).toBe(local);
    expect(mergeWishes(null, local)).toEqual(local);
    expect(mergeWishes(local, { junk: 'x', a: { kind: 'nope' } })).toBe(local);
  });
});

describe('wishesEqual', () => {
  it('compares rows, not references', () => {
    expect(wishesEqual({ a: row('a') }, { a: row('a') })).toBe(true);
    expect(wishesEqual({ a: row('a') }, { a: row('a', { text: 'other' }) })).toBe(false);
    expect(wishesEqual({ a: row('a') }, { a: row('a', { deleted: true }) })).toBe(false);
    expect(wishesEqual({ a: row('a') }, {})).toBe(false);
    expect(wishesEqual(null, {})).toBe(true);
  });
});

describe('moveWish', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  const T1 = '2026-02-01T00:00:00.000Z';
  const T2 = '2026-03-01T00:00:00.000Z';
  const r = (id, order, extra = {}) => ({ id, kind: 'wish', text: id, order, createdAt: T0, updatedAt: T0, ...extra });
  const base = () => ({ a: r('a', 1), b: r('b', 2), c: r('c', 3), d: r('d', 4), m: r('m', 1, { kind: 'motto' }) });
  const ids = (map, scope = null) => listWishes(map, 'wish', scope).map((x) => x.id);
  const stamped = (map, at) => Object.values(map).filter((x) => x.updatedAt === at).map((x) => x.id).sort();

  it('moves a row between two others and writes that row alone', () => {
    const out = moveWish(base(), 'd', 1, { at: T1 });
    expect(ids(out)).toEqual(['a', 'd', 'b', 'c']);
    expect(stamped(out, T1)).toEqual(['d']);
    expect(out.d.order).toBe(1.5);
  });

  it('moves to the first and the last place', () => {
    expect(ids(moveWish(base(), 'c', 0, { at: T1 }))).toEqual(['c', 'a', 'b', 'd']);
    expect(ids(moveWish(base(), 'a', 3, { at: T1 }))).toEqual(['b', 'c', 'd', 'a']);
    expect(ids(moveWish(base(), 'a', 99, { at: T1 }))).toEqual(['b', 'c', 'd', 'a']);
    expect(ids(moveWish(base(), 'd', -5, { at: T1 }))).toEqual(['d', 'a', 'b', 'c']);
  });

  it('down by one lands after the next row', () => {
    expect(ids(moveWish(base(), 'a', 1, { at: T1 }))).toEqual(['b', 'a', 'c', 'd']);
  });

  it('changes nothing for the place it stands in, an unknown row or a removed one', () => {
    const map = base();
    expect(moveWish(map, 'b', 1)).toBe(map);
    expect(moveWish(map, 'nope', 0)).toBe(map);
    expect(moveWish(map, 'b', NaN)).toBe(map);
    const gone = { ...map, b: { ...map.b, deleted: true, text: '' } };
    expect(moveWish(gone, 'b', 0)).toBe(gone);
  });

  it('leaves the other kind alone', () => {
    const out = moveWish(base(), 'd', 0, { at: T1 });
    expect(out.m).toEqual(base().m);
  });

  it('numbers the list again where the neighbours leave no room between them', () => {
    const map = { a: r('a', 1), b: r('b', 2), c: r('c', 2), d: r('d', 3) };
    const out = moveWish(map, 'd', 2, { at: T1 });
    expect(ids(out)).toEqual(['a', 'b', 'd', 'c']);
    expect(Object.values(out).map((x) => x.order).sort()).toEqual([1, 2, 3, 4]);
    expect(stamped(out, T1)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('moves among the rows the member sees, past another member\'s', () => {
    const map = { a: r('a', 1, { owner: 'me' }), x: r('x', 2, { owner: 'you' }), b: r('b', 3, { owner: 'me' }), c: r('c', 4) };
    const out = moveWish(map, 'c', 0, { scopeId: 'me', at: T1 });
    expect(ids(out, 'me')).toEqual(['c', 'a', 'b']);
    expect(stamped(out, T1)).toEqual(['c']);
    expect(out.x).toEqual(map.x);
  });

  it('two devices that each moved a different row keep both moves, in either order', () => {
    const one = moveWish(base(), 'd', 0, { at: T1 });
    const two = moveWish(base(), 'a', 2, { at: T2 });
    const ab = mergeWishes(one, two);
    const ba = mergeWishes(two, one);
    expect(ids(ab)).toEqual(ids(ba));
    expect(ids(ab)).toEqual(['d', 'b', 'c', 'a']);
    expect(ids(mergeWishes(ab, one))).toEqual(ids(ab));
  });

  it('a row moved many times between the same two still lands between them', () => {
    let map = { a: r('a', 1), b: r('b', 2), c: r('c', 3) };
    for (let i = 0; i < 200; i += 1) {
      map = moveWish(map, 'c', 1, { at: T1 });
      expect(ids(map)).toEqual(['a', 'c', 'b']);
      map = moveWish(map, 'b', 1, { at: T1 });
      expect(ids(map)).toEqual(['a', 'b', 'c']);
    }
  });
});
