// Brain dump: Create (docs/brain-dump-spec.md, "Create"). Pure.
//
// The selection is turned into records by the SAME planners the forms' rules
// were transcribed into and the MCP write surface uses (applyCreateGoal,
// applyCreateProject, applyCreateTask), so a dump-created record is the
// record a form would have made: an area's colour on its goal, a goal's
// colour, assignees and New task defaults on its project, a project's colour,
// defaults and assignees on its task, and the closed-project guard.
//
// All or nothing, against the state AS IT IS NOW: the review may have been
// open while a sync applied, so every reference is resolved again here. If
// anything no longer resolves, nothing is returned to write; `refusals` says
// which rows, and the review moves them where they can still go
// (reviewModel.js, 'refused').
//
// No field is added to a task, goal or project: no "made by a dump" marker,
// no batch id. The undo step holds the ids (the ops below) in memory.

import { applyCreateGoal, applyCreateProject } from '../utils/goalProjectMutations.js';
import { applyCreateTask } from '../utils/taskMutations.js';
import { withTags } from '../utils/projectTaskDefaults.js';

/**
 * @param {object} state      `{ goals, projects, areas, users, tasks, unscheduledTasks }`, live
 * @param {object} selection  from selectForCommit
 * @param {object} options
 * @param {string} options.nowIso
 * @param {() => string} options.newId
 * @param {number} [options.defaultDurationMinutes]  the device's default task duration
 * @returns {{ ok: true, goals: object[], projects: object[], tasks: object[], undoOps: object[], counts: object }
 *   | { ok: false, refusals: Array<{ kind: 'task'|'project'|'goal', key: string, reason: string }> }}
 *   on success, the records to APPEND to each list, in creation order
 */
export function planBrainDumpCommit(state, selection, { nowIso, newId, defaultDurationMinutes }) {
  let cur = {
    goals: state.goals ?? [],
    projects: state.projects ?? [],
    areas: state.areas ?? [],
    users: state.users ?? [],
    tasks: state.tasks ?? [],
    unscheduledTasks: state.unscheduledTasks ?? [],
  };
  const refusals = [];
  const created = { goals: [], projects: [], tasks: [] };
  const goalIds = new Map(); // review key → new id
  const projectIds = new Map();

  for (const g of selection.goals) {
    const r = applyCreateGoal(cur, {
      goalId: newId(),
      title: g.title,
      ...(g.areaId != null ? { areaId: g.areaId } : {}),
      ...(g.targetDate ? { targetDate: g.targetDate } : {}),
      nowIso,
    });
    if (!r.ok) { refusals.push({ kind: 'goal', key: g.key, reason: r.error?.code || 'refused' }); continue; }
    goalIds.set(g.key, r.goal.id);
    created.goals.push(r.goal);
    cur = { ...cur, goals: [...cur.goals, r.goal] };
  }

  for (const p of selection.projects) {
    // A project under a new goal that was itself refused is not made
    // standalone behind the user's back: the goal's refusal stops the commit.
    if (p.goal?.kind === 'new' && !goalIds.has(p.goal.key)) continue;
    const goalId = p.goal?.kind === 'goal' ? p.goal.id : p.goal?.kind === 'new' ? goalIds.get(p.goal.key) : undefined;
    const r = applyCreateProject(cur, {
      projectId: newId(),
      title: p.title,
      ...(goalId !== undefined ? { goalId } : {}),
      nowIso,
    });
    if (!r.ok) { refusals.push({ kind: 'project', key: p.key, reason: r.error?.code || 'refused' }); continue; }
    projectIds.set(p.key, r.project.id);
    created.projects.push(r.project);
    cur = { ...cur, projects: [...cur.projects, r.project] };
  }

  for (const t of selection.tasks) {
    if (t.dest.kind === 'new' && !projectIds.has(t.dest.key)) continue; // its project was refused above
    const projectId = t.dest.kind === 'project' ? t.dest.id : t.dest.kind === 'new' ? projectIds.get(t.dest.key) : undefined;
    const r = applyCreateTask(cur, {
      taskId: newId(),
      title: withTags(t.title.trim(), t.tags || []),
      ...(t.notes ? { notes: t.notes } : {}),
      ...(projectId !== undefined ? { projectId } : {}),
      priority: t.priority || 0,
      ...(t.deadline ? { deadline: t.deadline } : {}),
      ...(typeof t.duration === 'number' ? { durationMinutes: t.duration } : {}),
      defaultDurationMinutes,
      nowIso,
    });
    if (!r.ok) { refusals.push({ kind: 'task', key: t.key, reason: r.error?.code || 'refused' }); continue; }
    created.tasks.push(r.task);
    cur = { ...cur, unscheduledTasks: r.unscheduledTasks };
  }

  if (refusals.length) return { ok: false, refusals };

  return {
    ok: true,
    ...created,
    // Reversed as MCP bulk undo reverses a create (utils/mcpWriteModel.js):
    // tasks first, so no task outlives its project in the lists.
    undoOps: [
      ...created.tasks.map((t) => ({ kind: 'remove_created', taskId: t.id })),
      ...created.projects.map((p) => ({ kind: 'remove_created_project', projectId: p.id })),
      ...created.goals.map((g) => ({ kind: 'remove_created_goal', goalId: g.id })),
    ],
    counts: { goals: created.goals.length, projects: created.projects.length, tasks: created.tasks.length },
  };
}
