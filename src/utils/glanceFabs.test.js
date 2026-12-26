import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  GLANCE_FABS_KEY,
  readGlanceFabsCollapsed,
  writeGlanceFabsCollapsed,
  glanceFabVisibilityClass,
  glanceFabStagger,
  glanceFabColumns,
  glanceFabClearance,
  glanceFabStackHeight,
  GLANCE_FAB_PX,
  GLANCE_FAB_GAP_PX,
  GLANCE_HANDLE_PX,
  GLANCE_PILL_PX,
} from './glanceFabs.js';

describe('glanceFabs persistence', () => {
  let store;

  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('has no choice to report when nothing is stored', () => {
    expect(readGlanceFabsCollapsed()).toBe(null);
  });

  it('round-trips both states', () => {
    writeGlanceFabsCollapsed(true);
    expect(store[GLANCE_FABS_KEY]).toBe('1');
    expect(readGlanceFabsCollapsed()).toBe(true);

    writeGlanceFabsCollapsed(false);
    expect(store[GLANCE_FABS_KEY]).toBe('0');
    expect(readGlanceFabsCollapsed()).toBe(false);
  });

  it('treats any other stored value as expanded', () => {
    // Only '1' collapses — a stale or corrupt value must not hide the buttons.
    for (const v of ['0', 'true', '', 'yes']) {
      store[GLANCE_FABS_KEY] = v;
      expect(readGlanceFabsCollapsed()).toBe(false);
    }
  });

  it('survives storage that throws (private mode)', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
    });
    expect(readGlanceFabsCollapsed()).toBe(null);
    expect(() => writeGlanceFabsCollapsed(true)).not.toThrow();
  });
});

describe('glanceFabVisibilityClass', () => {
  it('makes hidden buttons click-through, not just invisible', () => {
    expect(glanceFabVisibilityClass(true)).toContain('pointer-events-none');
    expect(glanceFabVisibilityClass(true)).toContain('opacity-0');
    expect(glanceFabVisibilityClass(false)).toContain('pointer-events-auto');
    expect(glanceFabVisibilityClass(false)).toContain('opacity-100');
  });
});

describe('glanceFabStagger', () => {
  it('leads with the button nearest the handle when expanding', () => {
    expect(glanceFabStagger(false, 0, 3)).toBe(0);
    expect(glanceFabStagger(false, 1, 3)).toBe(50);
    expect(glanceFabStagger(false, 2, 3)).toBe(100);
  });

  it('reverses when collapsing, so the far end leaves first', () => {
    expect(glanceFabStagger(true, 2, 3)).toBe(0);
    expect(glanceFabStagger(true, 1, 3)).toBe(50);
    expect(glanceFabStagger(true, 0, 3)).toBe(100);
  });

  it('adapts to a column that lost a button', () => {
    // Recycle bin emptied: the same two survivors re-index against count 2, so
    // collapsing still ends on the button beside the handle.
    expect(glanceFabStagger(true, 1, 2)).toBe(0);
    expect(glanceFabStagger(true, 0, 2)).toBe(50);
  });

  it('never delays a lone button', () => {
    expect(glanceFabStagger(false, 0, 1)).toBe(0);
    expect(glanceFabStagger(true, 0, 1)).toBe(0);
  });

  it('clamps an index outside the column', () => {
    expect(glanceFabStagger(false, 9, 3)).toBe(100);
    expect(glanceFabStagger(false, -1, 3)).toBe(0);
    expect(glanceFabStagger(true, 0, 0)).toBe(0);
  });
});

describe('glanceFabColumns and the room under them', () => {
  it('lists the buttons each column holds, the bin only while it holds something', () => {
    expect(glanceFabColumns({ binCount: 0 })).toEqual({ left: ['dailyNote'], right: ['dailySummary', 'weeklyReview'] });
    expect(glanceFabColumns({ binCount: 2, brainDump: true })).toEqual({
      left: ['brainDump', 'dailyNote'],
      right: ['recycleBin', 'dailySummary', 'weeklyReview'],
    });
  });

  // The figures the findings measured on a 440px phone: the right-hand column
  // rises 188px above the list's bottom edge, 252px with the bin, and the
  // handle alone 60px. The list reserved 16px for all three.
  it('clears the phone column in every state, a gap above its top', () => {
    const mobile = (state, collapsed) => glanceFabClearance(glanceFabColumns(state), { collapsed, layout: 'mobile' });
    expect(mobile({ binCount: 0 }, false)).toBe(188 + GLANCE_FAB_GAP_PX);
    expect(mobile({ binCount: 1 }, false)).toBe(252 + GLANCE_FAB_GAP_PX);
    expect(mobile({ binCount: 1 }, true)).toBe(60 + GLANCE_FAB_GAP_PX);
  });

  // pb-44 (176px) was worked out for 44px buttons. With 56px ones the panel's
  // column stands 196px tall, 260px with the bin.
  it('clears the desktop and tablet panel column, which pb-44 did not', () => {
    const panel = (state, collapsed) => glanceFabClearance(glanceFabColumns(state), { collapsed, layout: 'panel' });
    expect(panel({ binCount: 0 }, false)).toBe(196 + GLANCE_FAB_GAP_PX);
    expect(panel({ binCount: 3 }, false)).toBe(260 + GLANCE_FAB_GAP_PX);
    expect(panel({ binCount: 3 }, false)).toBeGreaterThan(176);
    expect(panel({ binCount: 3 }, true)).toBe(68 + GLANCE_FAB_GAP_PX);
  });

  it('is the taller column: two left-hand pills stay under the right-hand stack', () => {
    const columns = glanceFabColumns({ binCount: 0, brainDump: true });
    expect(glanceFabStackHeight(columns, { collapsed: false, item: GLANCE_PILL_PX })).toBe(2 * GLANCE_FAB_PX + 2 * GLANCE_FAB_GAP_PX + GLANCE_HANDLE_PX);
    // A left column taller than the right one sets the height.
    expect(glanceFabStackHeight({ left: ['a', 'b', 'c', 'd'], right: [] }, { collapsed: false, item: GLANCE_FAB_PX }))
      .toBe(4 * GLANCE_FAB_PX + 3 * GLANCE_FAB_GAP_PX);
  });
});
