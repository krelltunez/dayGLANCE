import { describe, expect, it, vi } from 'vitest';
import { addWish, removeWish, restoreWish } from '@glance-apps/dayglance-vault';
import { wishRemovalStep, wishToastTitle } from './wishUndo.js';

const T1 = '2026-12-01T00:00:00.000Z';
const t = (key, params) => `${key}:${params?.title ?? ''}`;

function notebook() {
  let map = addWish({}, { id: 'a', kind: 'wish', text: 'Become a published author', at: T1 });
  const row = map.a;
  map = removeWish(map, 'a');
  const ops = {
    readMap: () => map,
    restoreWish: vi.fn((r) => { map = restoreWish(map, r); }),
    removeWish: vi.fn((id) => { map = removeWish(map, id); }),
  };
  return { row, ops, map: () => map, set: (next) => { map = next; } };
}

describe('wishRemovalStep', () => {
  it('says what was removed, puts it back, and removes it again', async () => {
    const n = notebook();
    const step = wishRemovalStep({ row: n.row, ...n.ops, t });
    expect(step.said).toBe('undo.action.deleted:Become a published author');

    expect(await step.action.undo()).toEqual({ ok: true });
    expect(n.map().a).toMatchObject({ text: 'Become a published author' });
    expect(n.map().a.deleted).toBeUndefined();

    expect(await step.action.redo()).toEqual({ ok: true });
    expect(n.ops.removeWish).toHaveBeenCalledWith('a', { quiet: true });
    expect(n.map().a.deleted).toBe(true);
  });

  it('does not undo over a line that is live, or redo one that is gone', async () => {
    const n = notebook();
    const step = wishRemovalStep({ row: n.row, ...n.ops, t });
    expect(await step.action.redo()).toEqual({ ok: false });
    expect(n.ops.removeWish).not.toHaveBeenCalled();
    await step.action.undo();
    expect(await step.action.undo()).toEqual({ ok: false });
    expect(n.ops.restoreWish).toHaveBeenCalledTimes(1);
  });
});

describe('wishToastTitle', () => {
  it('keeps a short line whole and cuts a long one', () => {
    expect(wishToastTitle('Speak Italian')).toBe('Speak Italian');
    const cut = wishToastTitle('Be strong enough to hike hut to hut through the Dolomites when I am sixty');
    expect(cut.length).toBeLessThanOrEqual(40);
    expect(cut.endsWith('…')).toBe(true);
    expect(wishToastTitle('  two\n lines ')).toBe('two lines');
  });
});
