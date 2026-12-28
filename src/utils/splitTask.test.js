import { describe, expect, it } from 'vitest';
import { applySplit, canSplitTask, editorHasEdits, partOf, partTitle, redoSplit, splitMinutes, splitTask, undoSplit } from './splitTask.js';
import { taskLink } from './followUp.js';
import { buildLinkIndex, taskThread } from './taskLinks.js';
import { cleanTitle } from './suggestionParser.js';

const NOW = Date.parse('2026-07-02T12:00:00.000Z');
const ids = () => { let n = 0; return () => `new-${++n}`; };
const paper = (over = {}) => ({
  id: 'p', title: 'Paper draft #uni #writing', date: '2026-07-02', startTime: '09:00', duration: 180, color: 'bg-blue-500', isAllDay: false,
  completed: false, notes: 'Use the outline', projectId: 'exam', deadline: '2026-07-20', energy: 'effort', assignedUserSyncIds: ['me'],
  deferrals: 3, originalPlan: { date: '2026-07-01' }, planTrail: ['x'], createdAt: '2026-06-01T00:00:00.000Z', lastModified: '2026-07-01T00:00:00.000Z',
  subtasks: [{ id: 'a', title: 'Intro', completed: true }, { id: 'b', title: 'Body' }, { id: 'c', title: 'End' }], ...over,
});
const split = (task = paper(), over = {}) => splitTask(task, { parts: [60, 60, 60], subtaskParts: { b: 2, c: 3 }, linkLine: `Part of ${taskLink(task)}.`, newId: ids(), ...over });

describe('which tasks can be split', () => {
  it('a one-off task of our own, scheduled or in the Inbox', () => {
    expect(canSplitTask(paper())).toBe(true);
    expect(canSplitTask({ id: 'i', title: 'x' })).toBe(true);
  });
  it.each([
    ['done', { completed: true }], ['archived', { archived: true }], ['a Bucket List item', { bucketId: 'someday' }],
    ['a vault line', { importSource: 'obsidian' }], ['Todoist', { importSource: 'todoist' }], ['imported', { imported: true }],
    ['a task calendar', { imported: true, isTaskCalendar: true }], ['a device event', { nativeEventId: 'e' }],
    ['lastGLANCE', { source_app: 'app.lastglance' }], ['an occurrence', { id: 'recurring-s-2026-07-02' }], ['a series', { recurrence: { type: 'daily' } }],
  ])('not %s', (_, over) => expect(canSplitTask(paper(over))).toBe(false));
  it('not nothing', () => expect(canSplitTask(null)).toBe(false));
});

describe('splitMinutes', () => {
  it('shares the time in fives and adds up', () => {
    expect(splitMinutes(120, 2)).toEqual([60, 60]);
    expect(splitMinutes(50, 3)).toEqual([20, 15, 15]);
    expect(splitMinutes(52, 3)).toEqual([20, 17, 15]);
    for (const total of [45, 75, 100, 180, 485]) for (let n = 2; n <= 8; n++) expect(splitMinutes(total, n).reduce((a, b) => a + b)).toBe(total);
  });
  it('no part is under five minutes, and no duration is 30', () => {
    expect(splitMinutes(15, 6)).toEqual([5, 5, 5, 5, 5, 5]);
    expect(splitMinutes(undefined, 2)).toEqual([15, 15]);
  });
});

describe('the part in a title', () => {
  it('goes before the tags at the end, and is read back', () => {
    expect(partTitle('Paper draft #uni #writing', 2, 6)).toBe('Paper draft (2/6) #uni #writing');
    expect(partTitle('Read [[Note]]', 1, 2)).toBe('Read [[Note]] (1/2)');
    expect(partTitle('#uni paper', 1, 2)).toBe('#uni paper (1/2)');
    expect(partOf('Paper draft (2/6) #uni #writing')).toEqual({ number: 2, count: 6 });
    expect(partOf('Paper (7/6)')).toBe(null);
    expect(partOf('Paper (1/2) again')).toBe(null);
  });
  it('is kept by the editor when it saves', () => expect(cleanTitle('Paper draft (2/6) #uni')).toBe('Paper draft (2/6) #uni'));
});

describe('splitTask', () => {
  it('the first part is the task itself, shorter', () => {
    const { first } = split();
    const { title, duration, subtasks, transitionId, ...rest } = first;
    const { title: _t, duration: _d, subtasks: _s, ...was } = paper();
    expect(rest).toEqual(was);
    expect([title, duration, subtasks.map((s) => s.id)]).toEqual(['Paper draft (1/3) #uni #writing', 60, ['a']]);
    expect(transitionId).toBeTruthy();
  });
  it('the others take what describes the work, and nothing that happened to the first', () => {
    const { rest } = split();
    expect(rest[0]).toEqual({
      id: 'new-2', title: 'Paper draft (2/3) #uni #writing', duration: 60, color: 'bg-blue-500', completed: false, isAllDay: false,
      notes: 'Use the outline\n\nPart of [Paper draft](dayglance://task?id=p).', subtasks: [{ id: 'b', title: 'Body' }],
      priority: 0, deadline: '2026-07-20', projectId: 'exam', assignedUserSyncIds: ['me'], energy: 'effort',
    });
    expect(rest[1].subtasks.map((s) => s.id)).toEqual(['c']);
  });
  it('a subtask given no part, or one that does not exist, stays with the first', () => {
    const { first } = split(paper(), { subtaskParts: { b: 9 } });
    expect(first.subtasks.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
  it('sits right after the first in the project order', () => {
    const { rest } = split(paper({ projectOrder: 10 }));
    expect(rest.every((t) => t.projectOrder > 10 && t.projectOrder < 20)).toBe(true);
    expect(rest[0].projectOrder).toBeLessThan(rest[1].projectOrder);
  });
  it('makes one thread, in the order of the parts, from any of them', () => {
    const s = split();
    const lists = applySplit({ tasks: [paper()], unscheduledTasks: [] }, 'p', s);
    for (const id of ['p', 'new-2', 'new-3']) {
      const thread = taskThread(id, buildLinkIndex(lists), lists);
      expect(thread.items.map((i) => partOf(i.title).number)).toEqual([1, 2, 3]);
      expect(thread.open).toBe(3);
    }
  });
});

describe('the lists', () => {
  const other = { id: 'o', title: 'Other' };
  it('a scheduled task stays on its day and the others join the Inbox', () => {
    const out = applySplit({ tasks: [paper()], unscheduledTasks: [other] }, 'p', split());
    expect([out.tasks.map((t) => t.id), out.unscheduledTasks.map((t) => t.id)]).toEqual([['p'], ['o', 'new-2', 'new-3']]);
  });
  it('an Inbox task keeps its place and the others follow it', () => {
    const out = applySplit({ tasks: [], unscheduledTasks: [paper(), other] }, 'p', split());
    expect(out.unscheduledTasks.map((t) => t.id)).toEqual(['p', 'new-2', 'new-3', 'o']);
  });

  const done = (over) => ({ ...applySplit({ tasks: [paper()], unscheduledTasks: [other] }, 'p', split()), recycleBin: [], ...over });
  it('undo makes it whole, with the ticks made since, and bins the others', () => {
    const lists = done();
    lists.unscheduledTasks = lists.unscheduledTasks.map((t) => (t.id === 'new-2' ? { ...t, notes: 'New note', subtasks: [{ id: 'b', title: 'Body', completed: true }] } : t));
    const out = undoSplit(lists, paper(), ['new-2', 'new-3'], NOW);
    expect(out.tasks[0]).toMatchObject({ title: paper().title, duration: 180, deferrals: 3, lastModified: new Date(NOW).toISOString() });
    expect(out.tasks[0].subtasks.map((s) => [s.id, !!s.completed])).toEqual([['a', true], ['b', true], ['c', false]]);
    expect(out.unscheduledTasks).toEqual([other]);
    expect(out.recycleBin.map((t) => [t.id, t._deletedFrom, t.deletedAt === t.lastModified])).toEqual([['new-2', 'inbox', true], ['new-3', 'inbox', true]]);
    expect(out.recycleBin[0].notes).toBe('New note');
  });
  it('redo takes the parts out of the bin again', () => {
    const s = split();
    const lists = { ...applySplit({ tasks: [paper()], unscheduledTasks: [other] }, 'p', s), recycleBin: [] };
    const undone = undoSplit(lists, paper(), ['new-2', 'new-3'], NOW);
    const out = redoSplit(undone, s, NOW + 5000);
    expect(out.recycleBin).toEqual([]);
    expect(out.tasks[0]).toMatchObject({ title: 'Paper draft (1/3) #uni #writing', duration: 60 });
    expect(out.tasks[0].subtasks.map((x) => x.id)).toEqual(['a']);
    expect(out.unscheduledTasks.map((t) => t.id)).toEqual(['o', 'new-2', 'new-3']);
    expect(out.unscheduledTasks[1]).not.toHaveProperty('deletedAt');
    expect(out.unscheduledTasks[1].lastModified > undone.recycleBin[0].lastModified).toBe(true);
    expect(redoSplit({ ...undone, recycleBin: [] }, s, NOW)).toBe(null);
  });
  it('undo leaves everything alone when the first part is gone', () => {
    expect(undoSplit(done({ tasks: [] }), paper(), ['new-2', 'new-3'], NOW)).toBe(null);
  });
});

describe('editorHasEdits', () => {
  const draft = (over) => ({ duration: 180, color: 'bg-blue-500', projectId: 'exam', date: '2026-07-02', startTime: '09:00', isAllDay: false, ...over });
  const title = paper().title;
  it('is false for an editor just opened', () => {
    expect(editorHasEdits(paper(), draft(), { title })).toBe(false);
    const inbox = { id: 'i', title: 'x', duration: 30, color: 'c', priority: 0 };
    expect(editorHasEdits(inbox, { duration: 30, color: 'c', projectId: null, deadline: null, priority: 0 }, { title: 'x', isInbox: true })).toBe(false);
  });
  it.each([[{ duration: 60 }], [{ date: '2026-07-03' }], [{ startTime: '10:00' }], [{ isAllDay: true }], [{ projectId: null }], [{ keepUnscheduled: true }]])('sees %o', (over) => {
    expect(editorHasEdits(paper(), draft(over), { title })).toBe(true);
  });
  it('sees a title, and an Inbox deadline and priority', () => {
    expect(editorHasEdits(paper(), draft(), { title: 'New' })).toBe(true);
    const inbox = { id: 'i', title: 'x', duration: 30, color: 'c' };
    for (const over of [{ deadline: '2026-07-09' }, { priority: 2 }]) {
      expect(editorHasEdits(inbox, { duration: 30, color: 'c', ...over }, { title: 'x', isInbox: true })).toBe(true);
    }
  });
});
