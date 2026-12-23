import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRoadmapGroup, roadmapGroups, shownRoadmapGroup } from './roadmapGroups.js';

const row = (id, extra) => ({ goal: { id, ...extra } });
const ids = (groups) => groups.map((g) => [g.key, g.rows.map((r) => r.goal.id)]);

describe('roadmapGroups', () => {
  const areas = [{ id: 'b', order: 2 }, { id: 'a', order: 1 }];
  const wishes = [{ id: 'w2', text: 'Second' }, { id: 'w1', text: 'First' }];
  const rows = [
    row('g1', { areaId: 'b', wishId: 'w1' }),
    row('g2', { areaId: 'a', wishId: 'w2' }),
    row('g3', { wishId: 'gone' }),
    row('g4', { areaId: 'a', wishId: 'w1' }),
  ];

  it('groups by Area in the Areas\' order, the rest last', () => {
    const groups = roadmapGroups({ rows, by: 'area', areas, wishes });
    expect(ids(groups)).toEqual([['a', ['g2', 'g4']], ['b', ['g1']], ['__none__', ['g3']]]);
    expect(groups.map((g) => g.kind)).toEqual(['area', 'area', 'none']);
    expect(groups[0].area).toBe(areas[1]);
  });

  it('groups by wish in notebook order, keeping the rows\' order', () => {
    const groups = roadmapGroups({ rows, by: 'wish', areas, wishes });
    expect(ids(groups)).toEqual([['w2', ['g2']], ['w1', ['g1', 'g4']], ['__none__', ['g3']]]);
    expect(groups[1].wish).toBe(wishes[1]);
    expect(groups[1].kind).toBe('wish');
  });

  it('a goal whose wish this user does not hold is under no wish, not dropped', () => {
    const groups = roadmapGroups({ rows: [row('g3', { wishId: 'gone' })], by: 'wish', wishes });
    expect(ids(groups)).toEqual([['__none__', ['g3']]]);
  });

  it('returns no group without rows', () => {
    expect(roadmapGroups({ rows: [row('g', { wishId: 'w1' })], by: 'wish', wishes }).map((g) => g.key)).toEqual(['w1']);
    expect(roadmapGroups({ rows: [], by: 'wish', wishes })).toEqual([]);
  });
});

describe('the stored choice', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is by wish only with Aspire on, and Area otherwise', () => {
    expect(shownRoadmapGroup('wish', true)).toBe('wish');
    expect(shownRoadmapGroup('wish', false)).toBe('area');
    expect(shownRoadmapGroup('area', true)).toBe('area');
    expect(shownRoadmapGroup(undefined, true)).toBe('area');
  });

  it('reads the kept choice, and the default from storage that is missing or broken', () => {
    vi.stubGlobal('localStorage', { getItem: () => 'wish' });
    expect(readRoadmapGroup()).toBe('wish');
    vi.stubGlobal('localStorage', { getItem: () => 'nonsense' });
    expect(readRoadmapGroup()).toBe('area');
    vi.stubGlobal('localStorage', {});
    expect(readRoadmapGroup()).toBe('area');
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); } });
    expect(readRoadmapGroup()).toBe('area');
  });
});
