import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WISHES_STORAGE_KEY } from '@glance-apps/dayglance-vault';

// Single-useState harness (the same as useSkippedEvents.test.js): the hook
// keeps its state in one useState, so a box that applies functional updates
// lets each call see the current state without a renderer.
let box;
let initialized;
vi.mock('react', () => ({
  useState: (init) => {
    if (!initialized) {
      box = typeof init === 'function' ? init() : init;
      initialized = true;
    }
    return [box, (up) => { box = typeof up === 'function' ? up(box) : up; }];
  },
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useRef: (init) => ({ current: init }),
}));

const schedulePush = vi.fn();
vi.mock('../sync/dirtyTracker.js', () => ({
  schedulePush: (...args) => schedulePush(...args),
}));

const { default: useWishes } = await import('./useWishes.js');

const stored = (store) => JSON.parse(store.get(WISHES_STORAGE_KEY));

describe('useWishes', () => {
  let store;

  beforeEach(() => {
    initialized = false;
    box = undefined;
    store = new Map();
    schedulePush.mockClear();
    globalThis.localStorage = {
      getItem: vi.fn((k) => (store.has(k) ? store.get(k) : null)),
      setItem: vi.fn((k, v) => store.set(k, v)),
      removeItem: vi.fn((k) => store.delete(k)),
    };
  });

  afterEach(() => {
    delete globalThis.localStorage;
  });

  it('writes nothing on mount', () => {
    useWishes();
    expect(globalThis.localStorage.setItem).not.toHaveBeenCalled();
    expect(schedulePush).not.toHaveBeenCalled();
  });

  it('adds a wish to state and storage, in the order written, and pushes it to the vault', () => {
    useWishes().addWish('wish', 'Become a published author');
    useWishes().addWish('wish', 'Hike with my kids at 60');
    useWishes().addWish('motto', 'Place the next stone well');
    const { wishes, mottos, wishesRef } = useWishes();
    expect(wishes.map((w) => w.text)).toEqual(['Become a published author', 'Hike with my kids at 60']);
    expect(mottos.map((m) => m.text)).toEqual(['Place the next stone well']);
    // What the payload reads is what was stored.
    expect(wishesRef.current).toEqual(stored(store));
    expect(Object.keys(stored(store))).toHaveLength(3);
    expect(schedulePush).toHaveBeenCalledTimes(3);
  });

  it('stores nothing for a blank line', () => {
    useWishes().addWish('wish', '   ');
    expect(store.has(WISHES_STORAGE_KEY)).toBe(false);
    expect(useWishes().wishes).toEqual([]);
  });

  it('edits a wish in place, and removes one that is emptied', () => {
    useWishes().addWish('wish', 'One');
    useWishes().addWish('wish', 'Two');
    const [one, two] = useWishes().wishes;
    useWishes().editWish(one.id, 'One, rewritten');
    useWishes().editWish(two.id, '  ');
    expect(useWishes().wishes.map((w) => w.text)).toEqual(['One, rewritten']);
    // The removed row stays in storage as a tombstone, so the removal travels.
    expect(stored(store)[two.id]).toMatchObject({ deleted: true, text: '' });
  });

  it('removes a wish as a tombstone', () => {
    useWishes().addWish('wish', 'One');
    const [one] = useWishes().wishes;
    useWishes().removeWish(one.id);
    expect(useWishes().wishes).toEqual([]);
    expect(useWishes().wishMap[one.id].deleted).toBe(true);
  });

  it('hands the row as it was to onRemovedRef, for a removal and for a line emptied, and puts it back', () => {
    const onRemovedRef = { current: vi.fn() };
    useWishes({ onRemovedRef }).addWish('wish', 'One');
    useWishes({ onRemovedRef }).addWish('wish', 'Two');
    const [one, two] = useWishes({ onRemovedRef }).wishes;
    useWishes({ onRemovedRef }).removeWish(one.id);
    useWishes({ onRemovedRef }).editWish(two.id, '   ');
    expect(onRemovedRef.current.mock.calls.map(([row]) => row.text)).toEqual(['One', 'Two']);
    expect(useWishes({ onRemovedRef }).wishes).toEqual([]);
    // An edit that keeps text, and a removal of a row already gone, record nothing.
    useWishes({ onRemovedRef }).removeWish(one.id);
    expect(onRemovedRef.current).toHaveBeenCalledTimes(2);

    useWishes({ onRemovedRef }).restoreWish(one);
    expect(useWishes({ onRemovedRef }).wishes.map((w) => [w.id, w.text])).toEqual([[one.id, 'One']]);
    expect(stored(store)[one.id].deleted).toBeUndefined();
    // The step's own redo removes it again without recording a second step.
    useWishes({ onRemovedRef }).removeWish(one.id, { quiet: true });
    expect(useWishes({ onRemovedRef }).wishes).toEqual([]);
    expect(onRemovedRef.current).toHaveBeenCalledTimes(2);
  });

  it('moves a row among the ones this user sees, saved and pushed', () => {
    useWishes().addWish('wish', 'One');
    useWishes().addWish('wish', 'Two');
    useWishes().addWish('wish', 'Three');
    const [, , three] = useWishes().wishes;
    schedulePush.mockClear();
    useWishes().moveWish(three.id, 0);
    expect(useWishes().wishes.map((w) => w.text)).toEqual(['Three', 'One', 'Two']);
    expect(Object.values(stored(store)).sort((x, y) => x.order - y.order).map((w) => w.text)).toEqual(['Three', 'One', 'Two']);
    expect(schedulePush).toHaveBeenCalled();
  });

  it("is a member's own under multi-user", () => {
    useWishes({ scopeId: 'me' }).addWish('wish', 'Mine');
    expect(useWishes({ scopeId: 'me' }).wishes.map((w) => w.text)).toEqual(['Mine']);
    expect(useWishes({ scopeId: 'partner' }).wishes).toEqual([]);
  });

  it('merges a pulled map into state and storage without pushing', () => {
    useWishes().addWish('wish', 'Local');
    const [local] = useWishes().wishes;
    schedulePush.mockClear();
    const later = new Date(Date.now() + 60000).toISOString();
    useWishes().applyRemoteWishes({
      [local.id]: { ...local, text: 'Edited elsewhere', updatedAt: later },
      'wish-remote': { id: 'wish-remote', kind: 'wish', text: 'Remote', order: 2, createdAt: later, updatedAt: later },
    });
    expect(useWishes().wishes.map((w) => w.text)).toEqual(['Edited elsewhere', 'Remote']);
    expect(Object.keys(stored(store)).sort()).toEqual([local.id, 'wish-remote'].sort());
    expect(schedulePush).not.toHaveBeenCalled();
  });

  it('a pulled copy older than the local edit changes nothing and writes nothing', () => {
    useWishes().addWish('wish', 'Local');
    const [local] = useWishes().wishes;
    globalThis.localStorage.setItem.mockClear();
    useWishes().applyRemoteWishes({ [local.id]: { ...local, text: 'Stale', updatedAt: '2020-01-01T00:00:00.000Z' } });
    expect(useWishes().wishes[0].text).toBe('Local');
    expect(globalThis.localStorage.setItem).not.toHaveBeenCalled();
  });

  it('reads the stored notebook at start, and an unreadable one as empty', () => {
    store.set(WISHES_STORAGE_KEY, JSON.stringify({
      a: { id: 'a', kind: 'wish', text: 'Stored', order: 1, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
    }));
    expect(useWishes().wishes.map((w) => w.text)).toEqual(['Stored']);
    initialized = false;
    store.set(WISHES_STORAGE_KEY, '{not json');
    expect(useWishes().wishes).toEqual([]);
  });
});
