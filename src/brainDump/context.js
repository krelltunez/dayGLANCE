// Brain dump: what the prompt is told about the user's existing structure
// (docs/brain-dump-spec.md, "Context sent"). Pure.
//
// Each open area, goal and project gets a short ALIAS in place of its id
// (A1, G1, P1). Aliases cost fewer tokens than UUIDs and a model copies them
// without errors; the maps here turn a reply's aliases back into ids.
//
// Open means what the pickers offer: a goal that is active, a project that is
// not completed or archived (isActiveProject). Titles of existing TASKS are
// never sent: the duplicate check is done locally (proposal.js).

import { isActiveProject } from '../utils/inboxProjectGroups.js';
import { limitsFor, MAX_EXISTING_TAGS } from './limits.js';

const isOpenGoal = (g) => !!g && (g.status ?? 'active') === 'active';
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * @param {object} input
 * @param {object[]} input.goals
 * @param {object[]} input.projects
 * @param {object[]} input.areas
 * @param {string[]} input.tags            the user's tag vocabulary
 * @param {boolean} input.structure        Goals & Projects is on (D5)
 * @param {(entity: object) => boolean} [input.isVisible]  multi-user scoping
 * @param {string} input.provider
 * @param {string} input.todayDate         YYYY-MM-DD, the user's today
 * @param {string} [input.timezone]
 */
export function buildBrainDumpContext({
  goals = [], projects = [], areas = [], tags = [], structure = false,
  isVisible = () => true, provider, todayDate, timezone,
}) {
  const limits = limitsFor(provider);
  const context = {
    todayDate,
    timezone: timezone || '',
    structure: !!structure,
    areas: [],
    goals: [],
    projects: [],
    tags: [...new Set(tags.map((t) => String(t).toLowerCase()))].filter((t) => t !== 'obsidian').slice(0, limits.maxExistingTags ?? MAX_EXISTING_TAGS),
    // alias → id, and id → alias for the entries listed.
    ids: { areas: new Map(), goals: new Map(), projects: new Map() },
  };
  if (!structure) return context;

  const goalAlias = new Map();
  const areaAlias = new Map();
  areas.filter((a) => a && clean(a.name)).forEach((a, i) => {
    const alias = `A${i + 1}`;
    areaAlias.set(a.id, alias);
    context.ids.areas.set(alias, a.id);
    context.areas.push({ alias, title: clean(a.name) });
  });
  goals.filter((g) => isOpenGoal(g) && isVisible(g) && clean(g.title)).slice(0, limits.maxExistingProjects).forEach((g, i) => {
    const alias = `G${i + 1}`;
    goalAlias.set(g.id, alias);
    context.ids.goals.set(alias, g.id);
    context.goals.push({ alias, title: clean(g.title), area: areaAlias.get(g.areaId) || null });
  });
  projects.filter((p) => isActiveProject(p) && isVisible(p) && clean(p.title)).slice(0, limits.maxExistingProjects).forEach((p, i) => {
    const alias = `P${i + 1}`;
    context.ids.projects.set(alias, p.id);
    context.projects.push({ alias, title: clean(p.title), goal: goalAlias.get(p.goalId) || null });
  });
  return context;
}
