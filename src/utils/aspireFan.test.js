import { describe, it, expect } from 'vitest';
import { buildFan, fanFocusSet, goalBand, ribbonPath, NO_WISH } from './aspireFan.js';

const TODAY = '2026-12-23';
const goal = (id, extra = {}) => ({ id, title: id, status: 'active', ...extra });

describe('goalBand', () => {
  it('reads the target date against today, the edge days inside', () => {
    expect(goalBand(goal('a', { targetDate: '2027-06-01' }), TODAY)).toBe('year');
    expect(goalBand(goal('a', { targetDate: '2027-12-23' }), TODAY)).toBe('year');
    expect(goalBand(goal('a', { targetDate: '2027-12-24' }), TODAY)).toBe('fiveYears');
    expect(goalBand(goal('a', { targetDate: '2031-12-23' }), TODAY)).toBe('fiveYears');
    expect(goalBand(goal('a', { targetDate: '2031-12-24' }), TODAY)).toBe('beyond');
  });

  it('a date already passed is within a year, and no date is undated', () => {
    expect(goalBand(goal('a', { targetDate: '2025-01-01' }), TODAY)).toBe('year');
    expect(goalBand(goal('a'), TODAY)).toBe('undated');
    expect(goalBand(goal('a', { targetDate: 'soon' }), TODAY)).toBe('undated');
  });

  it('counts a year from Feb 29 to Feb 28', () => {
    expect(goalBand(goal('a', { targetDate: '2029-02-28' }), '2028-02-29')).toBe('year');
    expect(goalBand(goal('a', { targetDate: '2029-03-01' }), '2028-02-29')).toBe('fiveYears');
  });
});

describe('buildFan', () => {
  const wishes = [{ id: 'w1', text: 'Write' }, { id: 'w2', text: 'Walk' }];
  const goals = [
    goal('far', { wishId: 'w1', targetDate: '2040-01-01' }),
    goal('walk', { wishId: 'w2', targetDate: '2027-03-01' }),
    goal('book', { wishId: 'w1', targetDate: '2027-09-01' }),
    goal('draft', { wishId: 'w1', targetDate: '2027-02-01' }),
    goal('loose', { targetDate: '2027-01-15' }),
    goal('lost', { wishId: 'removed', targetDate: '2029-01-01' }),
    goal('old', { wishId: 'w1', status: 'archived', targetDate: '2027-01-01' }),
  ];
  const projects = [
    { id: 'p2', goalId: 'book', status: 'active', sortOrder: 10 },
    { id: 'p1', goalId: 'book', status: 'completed', sortOrder: 0 },
    { id: 'p3', goalId: 'book', status: 'archived' },
    { id: 'p4', status: 'active' },
  ];
  const fan = buildFan({ wishes, goals, projects, todayStr: TODAY });
  const ids = (key) => fan.bands.find((b) => b.key === key)?.goals.map((r) => r.goal.id);

  it('groups goals by band, in their wishes\' order and then by date, goals with no wish last', () => {
    expect(fan.bands.map((b) => b.key)).toEqual(['year', 'fiveYears', 'beyond']);
    expect(ids('year')).toEqual(['draft', 'book', 'walk', 'loose']);
    expect(ids('fiveYears')).toEqual(['lost']);
    expect(ids('beyond')).toEqual(['far']);
  });

  it('keeps the three dated bands when empty, and draws the undated one only when it holds a goal', () => {
    expect(buildFan({ wishes, goals: [], projects, todayStr: TODAY }).bands.map((b) => b.key)).toEqual(['year', 'fiveYears', 'beyond']);
    expect(buildFan({ wishes, goals: [goal('x')], projects, todayStr: TODAY }).bands.map((b) => b.key)).toEqual(['year', 'fiveYears', 'beyond', 'undated']);
  });

  it('leaves out archived goals and projects, and orders a goal\'s projects', () => {
    expect(fan.bands.flatMap((b) => b.goals).some((r) => r.goal.id === 'old')).toBe(false);
    expect(fan.bands[0].goals.find((r) => r.goal.id === 'book').projects.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('hangs a goal with no wish, or with a wish this user does not hold, from "no wish"', () => {
    expect(fan.unlinkedGoalIds).toEqual(['loose', 'lost']);
    expect(fan.wishes).toEqual([
      { id: 'w1', text: 'Write', goalIds: ['draft', 'book', 'far'] },
      { id: 'w2', text: 'Walk', goalIds: ['walk'] },
    ]);
  });

  it('has one thread per goal from its wish, and one per project from its goal', () => {
    expect(fan.links.filter((l) => l.kind === 'wish')).toHaveLength(6);
    expect(fan.links).toContainEqual({ from: NO_WISH, to: 'loose', kind: 'wish', goalId: 'loose' });
    expect(fan.links.filter((l) => l.kind === 'project')).toEqual([
      { from: 'book', to: 'p1', kind: 'project', goalId: 'book' },
      { from: 'book', to: 'p2', kind: 'project', goalId: 'book' },
    ]);
  });

  describe('fanFocusSet', () => {
    it('lights nothing in particular with no focus', () => {
      expect(fanFocusSet(fan, null)).toBeNull();
    });

    it('a wish lights its goals and their projects', () => {
      const lit = fanFocusSet(fan, { kind: 'wish', id: 'w1' });
      expect([...lit.wishes]).toEqual(['w1']);
      expect([...lit.goals].sort()).toEqual(['book', 'draft', 'far']);
      expect([...lit.projects]).toEqual(['p1', 'p2']);
    });

    it('a goal lights its wish and its own projects, and "no wish" lights the goals with none', () => {
      const lit = fanFocusSet(fan, { kind: 'goal', id: 'book' });
      expect([...lit.wishes]).toEqual(['w1']);
      expect([...lit.goals]).toEqual(['book']);
      expect([...fanFocusSet(fan, { kind: 'wish', id: NO_WISH }).goals]).toEqual(['loose', 'lost']);
    });

    it('a focus on a goal that is not drawn lights everything', () => {
      expect(fanFocusSet(fan, { kind: 'goal', id: 'old' })).toBeNull();
    });
  });
});

describe('ribbonPath', () => {
  it('runs from the middle of the source\'s right edge to the middle of the target\'s left, level at both ends', () => {
    expect(ribbonPath({ left: 0, right: 100, top: 10, bottom: 30 }, { left: 200, right: 300, top: 50, bottom: 90 }))
      .toBe('M100,20 C150,20 150,70 200,70');
  });
});
