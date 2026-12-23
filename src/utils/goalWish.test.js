import { describe, it, expect } from 'vitest';
import { shredState, applyRemoteEntity, reassembleState } from '@glance-apps/dayglance-vault';
import { mergeSyncData } from '../mergeSync.js';
import { applyUpdateGoal } from './goalProjectMutations.js';
import { wishForGoal, goalCountsByWish, wishFieldForSave } from './goalWish.js';

const wishes = [{ id: 'w1', kind: 'wish', text: 'Become a published author' }, { id: 'w2', kind: 'wish', text: 'Hike at 60' }];

describe('wishForGoal', () => {
  it('is the wish the goal names', () => {
    expect(wishForGoal({ id: 'g', wishId: 'w2' }, wishes)).toBe(wishes[1]);
  });

  it('is null for no link, and for a link to a wish this user does not hold', () => {
    expect(wishForGoal({ id: 'g' }, wishes)).toBeNull();
    expect(wishForGoal({ id: 'g', wishId: 'removed' }, wishes)).toBeNull();
    expect(wishForGoal({ id: 'g', wishId: 'w1' }, undefined)).toBeNull();
    expect(wishForGoal(null, wishes)).toBeNull();
  });
});

describe('goalCountsByWish', () => {
  it('counts the goals of each wish, leaving out archived goals and goals with no wish', () => {
    const goals = [
      { id: 'a', wishId: 'w1', status: 'active' },
      { id: 'b', wishId: 'w1', status: 'completed' },
      { id: 'c', wishId: 'w1', status: 'archived' },
      { id: 'd', wishId: 'w2', status: 'active' },
      { id: 'e', status: 'active' },
    ];
    expect(goalCountsByWish(goals)).toEqual({ w1: 2, w2: 1 });
    expect(goalCountsByWish(undefined)).toEqual({});
  });
});

describe('wishFieldForSave', () => {
  it('a new goal carries the wish it was given, or no field', () => {
    expect(wishFieldForSave({ isNew: true, touched: false, wishId: 'w1' })).toEqual({ wishId: 'w1' });
    expect(wishFieldForSave({ isNew: true, touched: false, wishId: '' })).toEqual({});
  });

  it('an edit that did not touch the choice says nothing about the link', () => {
    expect(wishFieldForSave({ isNew: false, touched: false, wishId: 'hidden' })).toEqual({});
  });

  it('an edit that chose a wish sets it, and one that chose none clears it', () => {
    expect(wishFieldForSave({ isNew: false, touched: true, wishId: 'w2' })).toEqual({ wishId: 'w2' });
    const cleared = wishFieldForSave({ isNew: false, touched: true, wishId: '' });
    expect('wishId' in cleared).toBe(true);
    expect(cleared.wishId).toBeUndefined();
  });
});

// The link is a field on the goal row. A goal row travels whole on its
// updatedAt on both tiers, and these hold that: the field is not dropped by
// the shred, the reassembly, a merge, or the MCP planner's edit.
describe('goal.wishId through the sync tiers and the planners', () => {
  const T1 = '2026-12-20T10:00:00.000Z';
  const T2 = '2026-12-21T10:00:00.000Z';
  const goal = (extra = {}) => ({ id: 'g1', title: 'Publish my first book', status: 'active', createdAt: T1, updatedAt: T1, ...extra });
  const base = () => ({
    tasks: [], unscheduledTasks: [], recycleBin: [], recurringTasks: [],
    completedTaskUids: [], deletedTaskIds: {}, syncUrl: null, taskCalendarUrl: null,
    routineDefinitions: {}, todayRoutines: [], routinesDate: '',
    minimizedSections: {}, use24HourClock: false, projects: [], areas: [],
  });

  it('survives the vault shred and reassembly', () => {
    const rows = shredState({ ...base(), goals: [goal({ wishId: 'w1' })] });
    const back = reassembleState(rows);
    expect(back.goals).toEqual([goal({ wishId: 'w1' })]);
  });

  it('a newer pulled copy sets the link, and a newer one without it clears it', () => {
    const data = { ...base(), goals: [goal()] };
    const [row] = shredState({ ...base(), goals: [goal({ wishId: 'w1', updatedAt: T2 })] }).filter((r) => r.kind === 'goals');
    applyRemoteEntity(data, row.entity);
    expect(data.goals[0].wishId).toBe('w1');
    const [cleared] = shredState({ ...base(), goals: [goal({ updatedAt: '2026-12-22T10:00:00.000Z' })] }).filter((r) => r.kind === 'goals');
    applyRemoteEntity(data, cleared.entity);
    expect(data.goals[0].wishId).toBeUndefined();
  });

  it('survives the file-tier merge, from either side', () => {
    const linked = { ...base(), goals: [goal({ wishId: 'w1', updatedAt: T2 })] };
    const plain = { ...base(), goals: [goal()] };
    expect(mergeSyncData(linked, plain).data.goals[0].wishId).toBe('w1');
    expect(mergeSyncData(plain, linked).data.goals[0].wishId).toBe('w1');
  });

  it("is kept by the planner's edit of another field", () => {
    const state = { goals: [goal({ wishId: 'w1' })], projects: [], areas: [] };
    const result = applyUpdateGoal(state, { goalId: 'g1', set: { title: 'Publish my first novel' }, nowIso: T2 });
    const next = (result.state ?? result.next ?? result).goals?.find((g) => g.id === 'g1') ?? result.goal;
    expect(next.wishId).toBe('w1');
    expect(next.title).toBe('Publish my first novel');
  });
});
