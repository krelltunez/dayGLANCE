import { describe, expect, it, vi } from 'vitest';
import { addAgainDraft, missedBinEntry, missedOffers, missedRemovalStep, rescheduleDraft } from './missedActions.js';

const task = (over = {}) => ({ missed: true, missedKind: 'task', taskId: '7', title: 'Call Anna #home', duration: 45, startTime: '09:00', isAllDay: false, color: 'bg-green-500', projectId: 'p1', ...over });

describe('what a missed task offers', () => {
  it('Restore while the bin holds it, whatever type its id is', () => {
    expect(missedOffers(task(), { recycleBin: [{ id: 7 }] })).toEqual({ restore: true, addAgain: false, remove: true });
    expect(missedBinEntry(task(), [{ id: 7 }])).toEqual({ id: 7 });
  });
  it('Add again once the bin has let go of it', () => {
    expect(missedOffers(task(), { recycleBin: [{ id: 8 }] })).toEqual({ restore: false, addAgain: true, remove: true });
  });
  it('an occurrence is restored, never removed: its record is the skip', () => {
    expect(missedOffers(task({ missedKind: 'occurrence' }))).toEqual({ restore: true, addAgain: false, remove: false });
  });
  it('a row that is not a miss offers nothing', () => {
    expect(missedOffers({ taskId: '7' }, { recycleBin: [{ id: 7 }] })).toEqual({ restore: false, addAgain: false, remove: false });
  });
});

describe('Add again fills in the form', () => {
  const on = { date: '2026-07-05', startTime: '14:15' };
  it('on the day and time given, with what the record kept', () => {
    expect(addAgainDraft(task({ assignedUserSyncIds: ['u1'] }), { ...on, projects: [{ id: 'p1', status: 'active' }] })).toEqual({
      title: 'Call Anna #home', date: '2026-07-05', startTime: '14:15', duration: 45, isAllDay: false, recurrence: null,
      color: 'bg-green-500', projectId: 'p1', assignedUserSyncIds: ['u1'],
    });
  });
  it.each([[[]], [[{ id: 'p1', status: 'archived' }]], [[{ id: 'p1', status: 'completed' }]]])('leaves out a project that is not open (%j)', (projects) => {
    expect(addAgainDraft(task(), { ...on, projects })).not.toHaveProperty('projectId');
  });
  it('an all-day task stays all-day, and one with no duration takes the default', () => {
    expect(addAgainDraft(task({ isAllDay: true, startTime: null, duration: 0 }), { ...on, defaultDuration: 25 })).toMatchObject({ isAllDay: true, duration: 25 });
  });
});

describe('Remove from the timeline is one undo step', () => {
  const setup = (held) => {
    const map = { k: held };
    const recordMiss = vi.fn((row) => { map.k = row; });
    const removeMiss = vi.fn((key) => { map[key] = { deleted: true }; });
    const row = { taskId: '7', title: 'Call', updatedAt: '2026-07-02T00:00:00.000Z' };
    const step = missedRemovalStep({ key: 'k', row, readMap: () => map, recordMiss, removeMiss, title: 'Call', t: (key, o) => `${key}:${o.title}`, now: () => new Date('2026-07-03T00:00:00.000Z') });
    return { map, step, recordMiss, removeMiss, row };
  };
  it('undo puts the record back under a newer stamp, redo removes it again', async () => {
    const { map, step } = setup({ deleted: true });
    expect(await step.action.undo()).toMatchObject({ ok: true });
    expect(map.k).toEqual({ taskId: '7', title: 'Call', updatedAt: '2026-07-03T00:00:00.000Z' });
    expect(await step.action.redo()).toMatchObject({ ok: true });
    expect(map.k.deleted).toBe(true);
  });
  it('does not replace a miss recorded again meanwhile', async () => {
    const { step, recordMiss } = setup({ taskId: '7', title: 'Newer' });
    expect(await step.action.undo()).toEqual({ ok: false });
    expect(recordMiss).not.toHaveBeenCalled();
  });
  it('redo does nothing where there is nothing to remove', async () => {
    const { step, removeMiss } = setup({ deleted: true });
    expect(await step.action.redo()).toEqual({ ok: false });
    expect(removeMiss).not.toHaveBeenCalled();
  });
});

describe('Log and reschedule: the new task (#2667)', () => {
  let n = 0;
  const opts = { today: '2026-07-31', startTime: '14:15', note: 'link', newId: () => `new-${++n}`, projects: [{ id: 'p', status: 'active' }, { id: 'done', status: 'completed' }] };
  const task = {
    id: 't', title: 'Study #school', date: '2026-07-29', startTime: '15:00', duration: 60, color: 'bg-green-500', projectId: 'p', energy: 'restore',
    deadline: '2026-08-10', notes: 'Chapter 3\n', subtasks: [{ id: 's1', title: 'Read', completed: true }, { id: 's2', title: 'Summary', completed: false }],
    assignedUserSyncIds: ['u'], planTrail: [{}], deferrals: 2, obsidianBlockId: 'x', importSource: 'obsidian',
  };

  it('is the same work on the day after today, at the time it had, with its notes and subtasks', () => {
    n = 0;
    expect(rescheduleDraft(task, opts)).toEqual({
      title: 'Study #school', date: '2026-08-01', startTime: '15:00', duration: 60, isAllDay: false, recurrence: null,
      openInInbox: false, followUp: true, priority: 0, deadline: '2026-08-10', keepsDeadline: true,
      notes: 'Chapter 3\n\nlink', color: 'bg-green-500', projectId: 'p', energy: 'restore', assignedUserSyncIds: ['u'],
      subtasks: [{ id: 'new-1', title: 'Read', completed: true }, { id: 'new-2', title: 'Summary', completed: false }],
    });
  });
  it('an Inbox task stays in the Inbox, and the deadline it missed moves', () => {
    const draft = rescheduleDraft({ id: 'i', title: 'Call', deadline: '2026-07-29', priority: 2 }, opts);
    expect(draft).toMatchObject({ openInInbox: true, deadline: '2026-08-01', priority: 2, startTime: '14:15', duration: 30, notes: 'link', subtasks: [] });
    expect(draft).not.toHaveProperty('keepsDeadline');
  });
  it('an all-day task stays all-day, and a closed project is left behind', () => {
    const draft = rescheduleDraft({ ...task, isAllDay: true, startTime: '00:00', projectId: 'done' }, opts);
    expect(draft).toMatchObject({ isAllDay: true, startTime: '14:15' });
    expect(draft).not.toHaveProperty('projectId');
  });
});
