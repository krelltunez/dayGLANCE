import { describe, it, expect } from 'vitest';
import { deadlineTasksForDate } from './deadlineTasks.js';

const today = '2026-12-15';
const task = (id, extra = {}) => ({ id, title: id, deadline: today, ...extra });
const ids = (list) => list.map((t) => t.id);
const on = (list, dateStr = today, opts = {}) => deadlineTasksForDate(list, dateStr, { todayStr: today, ...opts });

// #2553: what a day's deadline chips show.
describe('deadlineTasksForDate', () => {
  it('a completed task leaves its deadline day', () => {
    expect(ids(on([task('open'), task('done', { completed: true })]))).toEqual(['open']);
  });

  it('a completed task with a past deadline is not on that day either', () => {
    expect(on([task('done', { deadline: '2026-12-01', completed: true })], '2026-12-01')).toEqual([]);
  });

  it('orders by priority, highest first; one priority keeps the stored order', () => {
    const list = [task('a'), task('b', { priority: 1 }), task('c', { priority: 3 }), task('d'), task('e', { priority: 1 })];
    expect(ids(on(list))).toEqual(['c', 'b', 'e', 'a', 'd']);
  });

  it('only the date asked, today or later: a past deadline is overdue, not on its day', () => {
    const list = [task('today'), task('tomorrow', { deadline: '2026-12-16' }), task('past', { deadline: '2026-12-14' })];
    expect(ids(on(list))).toEqual(['today']);
    expect(ids(on(list, '2026-12-16'))).toEqual(['tomorrow']);
    expect(on(list, '2026-12-14')).toEqual([]);
  });

  it('leaves out Bucket List items and tasks assigned to someone else', () => {
    const list = [task('mine'), task('bucket', { bucketId: 'b1' }), task('theirs', { assignedTo: 'them' })];
    expect(ids(on(list, today, { isVisibleForUser: (t) => t.assignedTo !== 'them' }))).toEqual(['mine']);
  });

  it('does not reorder the list it is given', () => {
    const list = [task('a'), task('b', { priority: 3 })];
    on(list);
    expect(ids(list)).toEqual(['a', 'b']);
  });
});
