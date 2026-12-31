import { describe, expect, it } from 'vitest';
import { fanProjectFacts } from './aspireProjectFacts.js';
import { PROJECT_ON_HOLD } from './projectStatus.js';

const TODAY = '2026-12-23';
const project = { id: 'p', title: 'P', status: 'active' };
const task = (id, extra = {}) => ({ id, title: id, projectId: 'p', completed: false, ...extra });
const daily = (id, extra = {}) => task(id, { recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [], ...extra });
const facts = (extra = {}, p = project) => fanProjectFacts(p, { todayStr: TODAY, ...extra });

describe('fanProjectFacts: counts', () => {
  it('counts scheduled and Inbox tasks, not archived ones, another project\'s or another member\'s', () => {
    expect(facts({
      tasks: [task('a', { completed: true }), task('b'), task('x', { projectId: 'q' })],
      unscheduledTasks: [task('c'), task('d', { archived: true }), task('e', { theirs: true })],
      isVisibleForUser: (t) => !t.theirs,
    }).count).toEqual({ done: 1, total: 3 });
  });

  it('says 0/0 for an empty project, and nothing for one of repeating tasks alone', () => {
    expect(facts()).toEqual({ count: { done: 0, total: 0 }, today: null, due: null });
    const out = facts({ recurringTasks: [daily('s1', { completedDates: [TODAY] }), daily('s2')] });
    expect(out.count).toBeNull();
    expect(out.today).toEqual({ done: 1, total: 2 });
  });
});

describe('fanProjectFacts: the nearest date', () => {
  const inbox = [task('late', { deadline: '2027-01-10' }), task('soon', { deadline: '2026-12-28' }), task('done', { deadline: '2026-12-24', completed: true })];

  it('is the soonest open Inbox deadline or the project\'s own date, whichever is first', () => {
    expect(facts({ unscheduledTasks: inbox }).due).toMatchObject({ date: '2026-12-28', task: { id: 'soon' }, soon: true, urgent: false });
    expect(facts({ unscheduledTasks: inbox }, { ...project, targetDate: '2026-12-26' }).due).toMatchObject({ date: '2026-12-26', task: null });
    expect(facts({ unscheduledTasks: inbox }, { ...project, targetDate: '2026-12-28' }).due.task).toBeNull();
    expect(facts({ unscheduledTasks: inbox }, { ...project, targetDate: '2027-01-05' }).due.task.id).toBe('soon');
  });

  it('is urgent when overdue or today, and calm past a week', () => {
    const due = (deadline) => facts({ unscheduledTasks: [task('t', { deadline })] }).due;
    expect(due('2026-12-20')).toMatchObject({ kind: 'overdue', days: -3, urgent: true, soon: false });
    expect(due(TODAY)).toMatchObject({ kind: 'today', urgent: true });
    expect(due('2026-12-30')).toMatchObject({ soon: true });
    expect(due('2026-12-31')).toMatchObject({ soon: false, urgent: false });
  });

  it('leaves out a date past the strip\'s horizon, a scheduled task\'s hidden deadline, and a project done or on hold', () => {
    expect(facts({}, { ...project, targetDate: '2027-01-21' }).due).toBeNull();
    expect(facts({}, { ...project, targetDate: '2027-01-20' }).due).not.toBeNull();
    expect(facts({ tasks: [task('t', { date: TODAY, deadline: '2026-12-24' })] }).due).toBeNull();
    for (const status of ['completed', PROJECT_ON_HOLD]) {
      expect(facts({ unscheduledTasks: inbox }, { ...project, status, targetDate: '2026-12-24' }).due).toBeNull();
    }
  });
});
