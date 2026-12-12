import { describe, expect, it } from 'vitest';
import {
  DEADLINE_STRIP_HORIZON_DAYS, DEADLINE_URGENT_TEXT_CLASS, daysBetween, deadlineRelativeLabel, isDeadlineOverdue,
  upcomingProjectDeadlines,
} from './projectDeadlineStrip.js';

// The Projects tab's deadline strip: which tasks, in what order, and how a
// deadline reads. Today is fixed so the horizon and the labels are exact.
const TODAY = '2026-03-10'; // a Tuesday

const projects = [{ id: 'web' }, { id: 'tax' }];
const task = (id, deadline, extra = {}) => ({ id, title: id, projectId: 'web', deadline, completed: false, ...extra });
const ids = (unscheduledTasks, opts = {}) => upcomingProjectDeadlines({ unscheduledTasks, projects, todayStr: TODAY, ...opts }).map((t) => t.id);

describe('upcomingProjectDeadlines', () => {
  it('looks 28 days ahead', () => {
    expect(DEADLINE_STRIP_HORIZON_DAYS).toBe(28);
  });

  it('lists open deadline tasks of the projects on the board, soonest first, overdue ahead of everything', () => {
    expect(ids([
      task('later', '2026-03-20'),
      task('today', '2026-03-10'),
      task('overdue', '2026-02-01'),
      task('tomorrow', '2026-03-11', { projectId: 'tax' }),
    ])).toEqual(['overdue', 'today', 'tomorrow', 'later']);
  });

  // MUTATION: make the comparison `<` and the last day falls off the strip.
  it('includes the horizon day itself and nothing past it', () => {
    expect(ids([task('on', '2026-04-07'), task('past', '2026-04-08')])).toEqual(['on']);
    expect(ids([task('on', '2026-04-07'), task('past', '2026-04-08')], { horizonDays: 29 })).toEqual(['on', 'past']);
  });

  it('counts the horizon in calendar days across a month end and a clock change', () => {
    // 2026-03-29 is the EU clock change; the horizon is still the 28th day.
    expect(upcomingProjectDeadlines({
      unscheduledTasks: [task('on', '2026-04-22'), task('past', '2026-04-23')], projects, todayStr: '2026-03-25',
    }).map((t) => t.id)).toEqual(['on']);
  });

  it('leaves out what is done, archived, undated, or not a project task', () => {
    expect(ids([
      task('done', '2026-03-11', { completed: true }),
      task('archived', '2026-03-11', { archived: true }),
      task('undated', undefined),
      task('emptyDate', ''),
      task('inbox', '2026-03-11', { projectId: undefined }),
      task('kept', '2026-03-11'),
    ])).toEqual(['kept']);
  });

  // The strip follows the board: a project the selected tab (or the text
  // filter) does not show has no card for the strip's click to scroll to.
  it('leaves out tasks of projects that are not on the board', () => {
    expect(ids([task('shown', '2026-03-11'), task('hidden', '2026-03-11', { projectId: 'on-hold-project' })])).toEqual(['shown']);
    expect(upcomingProjectDeadlines({ unscheduledTasks: [task('a', '2026-03-11')], projects: [], todayStr: TODAY })).toEqual([]);
  });

  it('leaves out tasks the current user does not see', () => {
    expect(ids([task('mine', '2026-03-11'), task('theirs', '2026-03-11', { users: ['b'] })], {
      isVisibleForUser: (t) => !t.users,
    })).toEqual(['mine']);
  });

  // Same-day deadlines used to come in the Inbox array's order, which put
  // them in a different order from the cards right under the strip.
  // MUTATION: take the tasks in the Inbox array's order again (filter it,
  // then sort by deadline alone) and these three fail.
  it('orders tasks due the same day by project, as the board lays the projects out', () => {
    const list = [
      task('taxTask', '2026-03-12', { projectId: 'tax' }),
      task('webTask', '2026-03-12'),
      task('sooner', '2026-03-11', { projectId: 'tax' }),
    ];
    expect(ids(list)).toEqual(['sooner', 'webTask', 'taxTask']);
    // The board's order is the order of `projects`, not of their ids.
    expect(ids(list, { projects: [{ id: 'tax' }, { id: 'web' }] })).toEqual(['sooner', 'taxTask', 'webTask']);
  });

  it('then by the task\'s place on its project card: the manual order', () => {
    expect(ids([
      task('second', '2026-03-12', { projectOrder: 10 }),
      task('unnumbered', '2026-03-12'),
      task('first', '2026-03-12', { projectOrder: 0 }),
    ])).toEqual(['first', 'second', 'unnumbered']);
    // With no manual order at all, the list's own order, as on the card.
    expect(ids([task('b', '2026-03-12'), task('a', '2026-03-12'), task('c', '2026-03-11')])).toEqual(['c', 'b', 'a']);
  });

  it('a task\'s place is counted among everything on its card, not only the dated tasks', () => {
    expect(ids([
      task('low', '2026-03-12', { projectOrder: 30 }),
      task('undated', undefined, { projectOrder: 10 }),
      task('done', '2026-03-12', { projectOrder: 0, completed: true }),
      task('high', '2026-03-12', { projectOrder: 20 }),
    ])).toEqual(['high', 'low']);
  });

  it('does not reorder the list it was given', () => {
    const list = [task('later', '2026-03-20'), task('sooner', '2026-03-11')];
    upcomingProjectDeadlines({ unscheduledTasks: list, projects, todayStr: TODAY });
    expect(list.map((t) => t.id)).toEqual(['later', 'sooner']);
  });
});

describe('deadlineRelativeLabel', () => {
  const kind = (deadline) => deadlineRelativeLabel(deadline, TODAY);

  it('overdue and today are urgent; overdue carries how many days', () => {
    expect(kind('2026-03-09')).toEqual({ kind: 'overdue', days: -1, urgent: true });
    expect(kind('2026-02-26')).toEqual({ kind: 'overdue', days: -12, urgent: true });
    expect(kind('2026-03-10')).toEqual({ kind: 'today', days: 0, urgent: true });
  });

  it('tomorrow, then the weekday through the sixth day, then a date', () => {
    expect(kind('2026-03-11')).toMatchObject({ kind: 'tomorrow', urgent: false });
    expect(kind('2026-03-12')).toMatchObject({ kind: 'weekday', days: 2 });
    // MUTATION: `days <= 7` names next Tuesday "Tue" on a Tuesday, which reads as today.
    expect(kind('2026-03-16')).toMatchObject({ kind: 'weekday', days: 6 });
    expect(kind('2026-03-17')).toMatchObject({ kind: 'date', days: 7 });
    expect(kind('2026-04-07')).toMatchObject({ kind: 'date', days: 28, urgent: false });
  });

  it('daysBetween is whole calendar days, signed', () => {
    expect(daysBetween('2026-03-10', '2026-03-10')).toBe(0);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-03-10', '2026-03-01')).toBe(-9);
  });
});

// The board's task rows turn an overdue date red with the strip's own check
// and token (ProjectCard.jsx), so the two cannot come to disagree.
describe('isDeadlineOverdue', () => {
  // MUTATION: `<= 0` and a deadline due today reads as overdue on the board.
  it('is true before today, and not today or later', () => {
    expect(isDeadlineOverdue('2026-03-09', TODAY)).toBe(true);
    expect(isDeadlineOverdue('2025-12-31', TODAY)).toBe(true);
    expect(isDeadlineOverdue('2026-03-10', TODAY)).toBe(false);
    expect(isDeadlineOverdue('2026-03-11', TODAY)).toBe(false);
  });

  it('agrees with the strip\'s label on every day around today', () => {
    for (const deadline of ['2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-17']) {
      expect(isDeadlineOverdue(deadline, TODAY)).toBe(deadlineRelativeLabel(deadline, TODAY).kind === 'overdue');
    }
  });

  it('a task with no deadline is not overdue', () => {
    expect(isDeadlineOverdue(undefined, TODAY)).toBe(false);
    expect(isDeadlineOverdue('', TODAY)).toBe(false);
    expect(isDeadlineOverdue('2026-03-09', undefined)).toBe(false);
  });

  it('the red is one Tailwind text class', () => {
    expect(DEADLINE_URGENT_TEXT_CLASS).toMatch(/^text-red-\d+$/);
  });
});
