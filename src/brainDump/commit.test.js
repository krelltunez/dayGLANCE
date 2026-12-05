import { describe, expect, it } from 'vitest';
import { applyCreateGoal, applyCreateProject } from '../utils/goalProjectMutations.js';
import { applyCreateTask } from '../utils/taskMutations.js';
import { planBrainDumpCommit } from './commit.js';

const NOW = '2026-12-05T10:00:00.000Z';
const ids = () => { let n = 0; return () => `new-${++n}`; };

const state = (over = {}) => ({
  areas: [{ id: 'area-1', name: 'Work', color: 'bg-rose-500' }],
  goals: [{ id: 'goal-1', title: 'Run the conference', status: 'active', color: 'bg-teal-500', assignedUserSyncIds: ['u-1'] }],
  projects: [{ id: 'proj-1', title: 'Venue', status: 'active', color: 'bg-amber-500', taskDefaults: { tags: ['venue'], duration: 45 } }],
  users: [{ id: 'u-1', syncId: 'u-1', name: 'Anna' }],
  tasks: [],
  unscheduledTasks: [{ id: 'old-1', title: 'Already here' }],
  ...over,
});

const task = (key, over = {}) => ({
  key, title: `Task ${key}`, dest: { kind: 'inbox' }, deadline: null, duration: null, priority: 0, tags: [], notes: '', ...over,
});
const selection = (over = {}) => ({
  goals: [{ key: 'g1', title: 'Launch the website', areaId: 'area-1', targetDate: '2027-03-01' }],
  projects: [
    { key: 'p1', title: 'Landing page', goal: { kind: 'new', key: 'g1' } },
    { key: 'p2', title: 'Catering', goal: { kind: 'goal', id: 'goal-1' } },
  ],
  tasks: [
    task('t1', { tags: ['errand'], deadline: '2026-12-20', priority: 2, duration: 90, notes: 'Ask Anna first' }),
    task('t2', { dest: { kind: 'project', id: 'proj-1' } }),
    task('t3', { dest: { kind: 'new', key: 'p1' } }),
    task('t4', { dest: { kind: 'new', key: 'p2' } }),
  ],
  ...over,
});
const plan = (s = state(), sel = selection()) => planBrainDumpCommit(s, sel, { nowIso: NOW, newId: ids(), defaultDurationMinutes: 30 });

describe('planBrainDumpCommit', () => {
  it('returns the records to append, linked to each other by their new ids', () => {
    const r = plan();
    expect(r.ok).toBe(true);
    expect(r.counts).toEqual({ goals: 1, projects: 2, tasks: 4 });
    const [goal] = r.goals;
    const [landing, catering] = r.projects;
    expect(landing.goalId).toBe(goal.id);
    expect(catering.goalId).toBe('goal-1');
    expect(r.tasks.map((t) => t.projectId)).toEqual([undefined, 'proj-1', landing.id, catering.id]);
    expect(new Set([goal.id, landing.id, catering.id, ...r.tasks.map((t) => t.id)]).size).toBe(7);
  });

  // D8. The records are the ones a form would have made.
  it('makes each record through the app\'s own create rules', () => {
    const r = plan();
    expect(r.goals[0]).toMatchObject({ status: 'active', areaId: 'area-1', color: 'bg-rose-500', targetDate: '2027-03-01', createdAt: NOW });
    // A project copies its goal's colour and assignees; a task its project's.
    expect(r.projects[1]).toMatchObject({ status: 'active', color: 'bg-teal-500', assignedUserSyncIds: ['u-1'] });
    expect(r.tasks[3]).toMatchObject({ color: 'bg-teal-500', assignedUserSyncIds: ['u-1'], completed: false });
    // An existing project's New task defaults apply: its tag, its duration.
    expect(r.tasks[1]).toMatchObject({ title: 'Task t2 #venue', duration: 45, color: 'bg-amber-500' });
  });

  it('writes a task\'s own tags, deadline, priority, duration and notes', () => {
    const [t1, , t3] = plan().tasks;
    expect(t1).toMatchObject({ title: 'Task t1 #errand', deadline: '2026-12-20', priority: 2, duration: 90, notes: 'Ask Anna first', lastModified: NOW });
    expect(t3.duration).toBe(30); // the device's default, when the proposal names none
    expect(t3).not.toHaveProperty('deadline');
  });

  // D3. MUTATION: pass a schedule through, and a brain dump writes onto the
  // calendar.
  it('never schedules: every task is an unscheduled one', () => {
    for (const t of plan().tasks) {
      expect(t).not.toHaveProperty('date');
      expect(t).not.toHaveProperty('startTime');
    }
  });

  // No "made by a dump" marker and no batch id: a new field on a task has
  // to be declared to four subsystems (CLAUDE.md), and this adds none.
  it('adds no field of its own to a record', () => {
    const s = state();
    const r = plan(s);
    const form = applyCreateTask(s, { taskId: 'x', title: 'Plain', defaultDurationMinutes: 30, nowIso: NOW }).task;
    expect(Object.keys(r.tasks[2]).filter((k) => k !== 'projectId').sort()).toEqual(Object.keys(form).sort());
    const goal = applyCreateGoal(s, { goalId: 'x', title: 'Plain', areaId: 'area-1', targetDate: '2027-03-01', nowIso: NOW }).goal;
    expect(Object.keys(r.goals[0]).sort()).toEqual(Object.keys(goal).sort());
    const project = applyCreateProject(s, { projectId: 'x', title: 'Plain', goalId: 'goal-1', nowIso: NOW }).project;
    expect(Object.keys(r.projects[1]).sort()).toEqual(Object.keys(project).sort());
  });

  it('gives the undo step the ids, tasks before projects before goals', () => {
    const r = plan();
    expect(r.undoOps.map((op) => op.kind)).toEqual([
      'remove_created', 'remove_created', 'remove_created', 'remove_created',
      'remove_created_project', 'remove_created_project', 'remove_created_goal',
    ]);
    expect(r.undoOps.slice(0, 4).map((op) => op.taskId)).toEqual(r.tasks.map((t) => t.id));
    expect(r.undoOps[6].goalId).toBe(r.goals[0].id);
  });

  describe('all or nothing, against the state as it is now (D9)', () => {
    // MUTATION: write what does resolve, and a review left open through a
    // sync creates half a project.
    it('refuses everything when a destination project has been completed since', () => {
      const r = plan(state({ projects: [{ id: 'proj-1', title: 'Venue', status: 'completed' }] }));
      expect(r.ok).toBe(false);
      expect(r.refusals).toEqual([{ kind: 'task', key: 't2', reason: expect.any(String) }]);
      expect(r).not.toHaveProperty('tasks');
      expect(r).not.toHaveProperty('undoOps');
    });

    it('refuses when a destination project is gone, or archived', () => {
      expect(plan(state({ projects: [] })).refusals.map((x) => x.key)).toEqual(['t2']);
      expect(plan(state({ projects: [{ id: 'proj-1', title: 'Venue', status: 'archived' }] })).refusals.map((x) => x.key)).toEqual(['t2']);
    });

    it('names the project whose goal is gone, and not the tasks that only follow from it', () => {
      const r = plan(state({ goals: [] }));
      expect(r.ok).toBe(false);
      expect(r.refusals.map((x) => [x.kind, x.key])).toEqual([['project', 'p2']]);
    });

    it('names the goal whose area is gone', () => {
      const r = plan(state({ areas: [] }));
      expect(r.ok).toBe(false);
      expect(r.refusals.map((x) => [x.kind, x.key])).toEqual([['goal', 'g1']]);
    });

    it('goes through once the refused rows have been moved', () => {
      const s = state({ projects: [{ id: 'proj-1', title: 'Venue', status: 'completed' }] });
      const sel = selection();
      sel.tasks[1] = { ...sel.tasks[1], dest: { kind: 'inbox' } };
      const r = plan(s, sel);
      expect(r.ok).toBe(true);
      expect(r.tasks[1]).not.toHaveProperty('projectId');
    });
  });

  it('leaves the lists it was given untouched', () => {
    const s = state();
    const before = JSON.stringify(s);
    plan(s);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('makes tasks alone when that is all there is', () => {
    const r = plan(state({ goals: [], projects: [], areas: [] }), { goals: [], projects: [], tasks: [task('t1')] });
    expect(r).toMatchObject({ ok: true, counts: { goals: 0, projects: 0, tasks: 1 } });
  });
});
