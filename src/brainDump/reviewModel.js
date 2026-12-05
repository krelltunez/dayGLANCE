// Brain dump: the review screen's rules (docs/brain-dump-spec.md, "Review").
// A pure reducer over the proposal, so the cascade is tested without the
// dialog, and the selectors that say what Create will make.
//
// Ticks are what the user sees; SELECTION is what gets created, and it is
// derived (selectForCommit), never stored:
//  - a task in a new project is created only with its project;
//  - a new project is created only with at least one of its tasks;
//  - a project under a new goal that is not ticked becomes standalone.
//
// The cascade:
//  - unticking a new project unticks its tasks; ticking it again ticks the
//    ones nothing casts doubt on;
//  - ticking a task in an unticked new project ticks the project;
//  - "Keep tasks in Inbox" on a project moves its tasks to the Inbox group
//    and unticks the project;
//  - unticking a new goal leaves its projects ticked.

import { cleanTitle, defaultTick, destProjectId, findDuplicate, INBOX } from './proposal.js';

const primary = (tag) => String(tag ?? '').toLowerCase().split('-')[0];

/**
 * Is the pasted text in another language than the app (D12)? Primary
 * subtags are compared, so `pt` equals `pt-BR` and the two Chinese scripts
 * count as one language. An unknown language asks nothing.
 */
export function languagesDiffer(textLanguage, appLanguage) {
  const a = primary(textLanguage);
  const b = primary(appLanguage);
  return !!a && !!b && a !== b;
}

/**
 * The review's first state.
 * @param {object} proposal   from normalizeBrainDumpReply
 * @param {object} env
 * @param {string} env.appLanguage
 * @param {object[]} [env.openTasks]  for the duplicate check on an edit
 */
export function createReview(proposal, { appLanguage, openTasks = [] } = {}) {
  return {
    ...proposal,
    openTasks,
    // 'ask' → the question is showing; 'kept' → answered no; 'translated'.
    translation: { status: languagesDiffer(proposal.language, appLanguage) ? 'ask' : 'none', showing: 'original' },
    refusal: null,
  };
}

const mapTask = (state, key, fn) => ({ ...state, tasks: state.tasks.map((t) => (t.key === key ? fn(t) : t)) });
const mapProject = (state, key, fn) => ({ ...state, projects: state.projects.map((p) => (p.key === key ? fn(p) : p)) });
const mapGoal = (state, key, fn) => ({ ...state, goals: state.goals.map((g) => (g.key === key ? fn(g) : g)) });

const withDuplicate = (task, openTasks) => ({ ...task, duplicate: findDuplicate(task.title, destProjectId(task.dest), openTasks) });
const sameDest = (a, b) => a.kind === b.kind && (a.id ?? a.key ?? '') === (b.id ?? b.key ?? '');

export function reviewReducer(state, action) {
  switch (action.type) {
    case 'task/toggle': {
      const task = state.tasks.find((t) => t.key === action.key);
      if (!task) return state;
      const ticked = !task.ticked;
      let next = mapTask(state, action.key, (t) => ({ ...t, ticked }));
      // A wanted task needs its project.
      if (ticked && task.dest.kind === 'new') next = mapProject(next, task.dest.key, (p) => ({ ...p, ticked: true }));
      return next;
    }
    case 'task/title':
      return mapTask(state, action.key, (t) => withDuplicate({ ...t, title: action.title }, state.openTasks));
    case 'task/dest': {
      const dest = action.dest ?? INBOX;
      const known = dest.kind === 'inbox' || dest.kind === 'project'
        || (dest.kind === 'new' && state.projects.some((p) => p.key === dest.key));
      if (!known) return state;
      let next = mapTask(state, action.key, (t) => (sameDest(t.dest, dest) ? t : withDuplicate({ ...t, dest }, state.openTasks)));
      const moved = next.tasks.find((t) => t.key === action.key);
      if (moved?.ticked && dest.kind === 'new') next = mapProject(next, dest.key, (p) => ({ ...p, ticked: true }));
      return next;
    }
    case 'task/dropDeadline':
      return mapTask(state, action.key, (t) => ({ ...t, deadline: null }));
    case 'task/dropTag':
      return mapTask(state, action.key, (t) => ({ ...t, tags: t.tags.filter((tag) => tag !== action.tag) }));

    case 'project/toggle': {
      const project = state.projects.find((p) => p.key === action.key);
      if (!project) return state;
      const ticked = !project.ticked;
      return {
        ...mapProject(state, action.key, (p) => ({ ...p, ticked })),
        tasks: state.tasks.map((t) => (t.dest.kind === 'new' && t.dest.key === action.key
          ? { ...t, ticked: ticked && defaultTick(t) }
          : t)),
      };
    }
    case 'project/title':
      return mapProject(state, action.key, (p) => ({ ...p, title: action.title }));
    case 'project/goal': {
      const goal = action.goal ?? null;
      if (goal?.kind === 'new' && !state.goals.some((g) => g.key === goal.key)) return state;
      return mapProject(state, action.key, (p) => ({ ...p, goal }));
    }
    case 'project/toInbox':
      return {
        ...mapProject(state, action.key, (p) => ({ ...p, ticked: false })),
        tasks: state.tasks.map((t) => {
          if (t.dest.kind !== 'new' || t.dest.key !== action.key) return t;
          const moved = withDuplicate({ ...t, dest: INBOX }, state.openTasks);
          return { ...moved, ticked: defaultTick(moved) };
        }),
      };

    case 'goal/toggle':
      return mapGoal(state, action.key, (g) => ({ ...g, ticked: !g.ticked }));
    case 'goal/title':
      return mapGoal(state, action.key, (g) => ({ ...g, title: action.title }));

    case 'translation/keep':
      return { ...state, translation: { ...state.translation, status: 'kept' } };
    case 'translation/apply': {
      // `titles` is { key: translated }. The originals are kept beside them
      // (`alt`), so Show original switches back without another call.
      const swap = (item) => {
        const translated = cleanTitle(action.titles?.[item.key]);
        return translated ? { ...item, title: translated, alt: item.title } : item;
      };
      return {
        ...state,
        goals: state.goals.map(swap),
        projects: state.projects.map(swap),
        // The duplicate check runs again on the new titles; a row that has
        // only now become a duplicate is unticked like any other.
        tasks: state.tasks.map((t) => {
          const next = withDuplicate(swap(t), state.openTasks);
          return next.duplicate && !t.duplicate ? { ...next, ticked: false } : next;
        }),
        translation: { status: 'translated', showing: 'translated' },
      };
    }
    case 'translation/show': {
      if (state.translation.status !== 'translated' || action.showing === state.translation.showing) return state;
      const flip = (item) => (item.alt === undefined ? item : { ...item, title: item.alt, alt: item.title });
      return {
        ...state,
        goals: state.goals.map(flip),
        projects: state.projects.map(flip),
        tasks: state.tasks.map((t) => withDuplicate(flip(t), state.openTasks)),
        translation: { status: 'translated', showing: action.showing },
      };
    }

    // Create was refused (commit.js): what no longer resolves is moved where
    // it still can go, and the review says so. Nothing was written.
    case 'refused': {
      const tasks = new Set(action.refusals.filter((r) => r.kind === 'task').map((r) => r.key));
      const projects = new Set(action.refusals.filter((r) => r.kind === 'project').map((r) => r.key));
      const goals = new Set(action.refusals.filter((r) => r.kind === 'goal').map((r) => r.key));
      return {
        ...state,
        tasks: state.tasks.map((t) => (tasks.has(t.key) ? withDuplicate({ ...t, dest: INBOX }, state.openTasks) : t)),
        projects: state.projects.map((p) => (projects.has(p.key) ? { ...p, goal: null } : p)),
        goals: state.goals.map((g) => (goals.has(g.key) ? { ...g, areaId: null } : g)),
        refusal: { tasks: tasks.size, projects: projects.size, goals: goals.size },
      };
    }
    default:
      return state;
  }
}

/**
 * What Create will make, in the order it is made: goals, then projects, then
 * tasks. `counts` is the footer's live count.
 */
export function selectForCommit(state) {
  const tickedProjects = new Set(state.projects.filter((p) => p.ticked && p.title.trim()).map((p) => p.key));
  const tasks = state.tasks.filter((t) => t.ticked && t.title.trim()
    && (t.dest.kind !== 'new' || tickedProjects.has(t.dest.key)));
  const used = new Set(tasks.filter((t) => t.dest.kind === 'new').map((t) => t.dest.key));
  const goals = state.goals.filter((g) => g.ticked && g.title.trim());
  const goalKeys = new Set(goals.map((g) => g.key));
  const projects = state.projects
    .filter((p) => tickedProjects.has(p.key) && used.has(p.key))
    .map((p) => (p.goal?.kind === 'new' && !goalKeys.has(p.goal.key) ? { ...p, goal: null } : p));
  return { goals, projects, tasks, counts: { goals: goals.length, projects: projects.length, tasks: tasks.length } };
}

/**
 * The rows as the review lists them: the Inbox, each existing project that
 * receives tasks (in the order they first appear), each new project.
 */
export function reviewGroups(state) {
  const inbox = state.tasks.filter((t) => t.dest.kind === 'inbox');
  const existing = [];
  for (const t of state.tasks) {
    if (t.dest.kind !== 'project') continue;
    let group = existing.find((g) => String(g.id) === String(t.dest.id));
    if (!group) { group = { id: t.dest.id, tasks: [] }; existing.push(group); }
    group.tasks.push(t);
  }
  const created = state.projects.map((project) => ({
    project,
    tasks: state.tasks.filter((t) => t.dest.kind === 'new' && t.dest.key === project.key),
  }));
  return { inbox, existing, created };
}

/** The titles a translation call sends: every goal, project and task, as edited by now. */
export function translationPayload(state) {
  return [...state.goals, ...state.projects, ...state.tasks].map((item) => ({ id: item.key, title: item.title }));
}

/**
 * A translation reply, read strictly: every id sent comes back exactly once
 * with a non-empty title, or nothing is changed. Returns `{ key: title }`,
 * or null for a reply that cannot be used.
 */
export function readTranslationReply(raw, payload) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.titles) ? raw.titles : Array.isArray(raw?.items) ? raw.items : null;
  if (!list) return null;
  const wanted = new Set(payload.map((p) => p.id));
  const titles = {};
  for (const entry of list) {
    const id = typeof entry?.id === 'string' ? entry.id : null;
    const title = typeof entry?.title === 'string' ? cleanTitle(entry.title) : '';
    if (!id || !wanted.has(id) || !title || id in titles) return null;
    titles[id] = title;
  }
  return Object.keys(titles).length === wanted.size ? titles : null;
}
