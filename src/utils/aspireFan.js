// The Aspire fan (#1686): wishes on the left, the goals that answer them in
// the middle, grouped by how far off their target date is, and each goal's
// projects on the right. This module is the fan's whole model, pure: the
// view (components/goals/AspireFan.jsx) draws what it returns and decides
// nothing.
//
// A BAND IS A VIEW OVER TARGET DATES, never a kind of goal. "Within five
// years" is where a goal dated three years out happens to stand today; the
// goal carries no field for it, and it moves to "Within a year" on its own
// as the date nears. Five years is the default reach of the middle band, not
// a rule about goals.

import { wishForGoal } from './goalWish.js';

/** The bands, nearest first. `undated` is drawn only when it holds a goal. */
export const FAN_BANDS = ['year', 'fiveYears', 'beyond', 'undated'];

/** Where "no wish" stands among the wishes: the node goals with no wish hang from. */
export const NO_WISH = '__none__';

// 'YYYY-MM-DD' plus whole years, as a string, so a band's edge is compared
// as dates are everywhere else here (lexically) and no time zone is read.
// Feb 29 plus a year is Feb 28.
function addYears(dateStr, years) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const year = y + years;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const day = m === 2 && d === 29 && !leap ? 28 : d;
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The band a goal stands in today. A date already passed is within a year:
 * it is the nearest work there is. The edge days themselves are inside
 * (a goal due a year from today is within a year).
 */
export function goalBand(goal, todayStr) {
  const target = goal?.targetDate;
  if (!target || !/^\d{4}-\d{2}-\d{2}$/.test(target)) return 'undated';
  if (target <= addYears(todayStr, 1)) return 'year';
  if (target <= addYears(todayStr, 5)) return 'fiveYears';
  return 'beyond';
}

/**
 * The fan.
 *
 * @param wishes    the wishes this user sees, in notebook order (useWishes)
 * @param goals     the goals to draw: the caller's filtered, visible list
 * @param projects  the visible projects
 * @param todayStr  'YYYY-MM-DD'
 * @returns {{
 *   wishes: Array<{ id, text, goalIds: string[] }>,
 *   unlinkedGoalIds: string[],          goals that name no wish this user holds
 *   bands: Array<{ key, goals: Array<{ goal, wishId, projects }> }>,
 *   links: Array<{ from, to, kind: 'wish'|'project', goalId }>,
 * }}
 * `wishId` is a wish's id or NO_WISH. Archived goals and projects are left
 * out. Within a band the goals follow their wishes' order, then their dates,
 * so the threads cross as little as the dates allow.
 */
export function buildFan({ wishes = [], goals = [], projects = [], todayStr }) {
  const wishOrder = new Map(wishes.map((w, i) => [w.id, i]));
  const rows = goals
    .filter((g) => g && g.status !== 'archived')
    .map((goal) => {
      const wish = wishForGoal(goal, wishes);
      return {
        goal,
        wishId: wish ? wish.id : NO_WISH,
        band: goalBand(goal, todayStr),
        projects: projects.filter((p) => p && p.goalId === goal.id && p.status !== 'archived')
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.id).localeCompare(String(b.id))),
      };
    });
  const rank = (row) => (row.wishId === NO_WISH ? wishes.length : wishOrder.get(row.wishId));
  rows.sort((a, b) => rank(a) - rank(b)
    || (a.goal.targetDate || '9999').localeCompare(b.goal.targetDate || '9999')
    || String(a.goal.id).localeCompare(String(b.goal.id)));

  const bands = FAN_BANDS
    .map((key) => ({ key, goals: rows.filter((r) => r.band === key).map(({ goal, wishId, projects: ps }) => ({ goal, wishId, projects: ps })) }))
    .filter((band) => band.key !== 'undated' || band.goals.length > 0);

  const links = [];
  for (const row of rows) {
    links.push({ from: row.wishId, to: row.goal.id, kind: 'wish', goalId: row.goal.id });
    for (const p of row.projects) links.push({ from: row.goal.id, to: p.id, kind: 'project', goalId: row.goal.id });
  }
  return {
    wishes: wishes.map((w) => ({ id: w.id, text: w.text, goalIds: rows.filter((r) => r.wishId === w.id).map((r) => r.goal.id) })),
    unlinkedGoalIds: rows.filter((r) => r.wishId === NO_WISH).map((r) => r.goal.id),
    bands,
    links,
  };
}

/**
 * What is lit when something is in focus: the ids of the wishes, goals and
 * projects on the focused thread. `focus` is { kind: 'wish'|'goal', id } or
 * null; null lights everything (returns null).
 */
export function fanFocusSet(fan, focus) {
  if (!focus) return null;
  const rows = fan.bands.flatMap((b) => b.goals);
  const lit = rows.filter((r) => (focus.kind === 'wish' ? r.wishId === focus.id : r.goal.id === focus.id));
  if (focus.kind === 'goal' && lit.length === 0) return null;
  return {
    wishes: new Set(focus.kind === 'wish' ? [focus.id] : lit.map((r) => r.wishId)),
    goals: new Set(lit.map((r) => r.goal.id)),
    projects: new Set(lit.flatMap((r) => r.projects.map((p) => p.id))),
  };
}

/**
 * A thread's path between two boxes, as an SVG path: from the middle of the
 * source's right edge to the middle of the target's left edge, level at both
 * ends. Boxes are { left, right, top, bottom } in the drawing's own space.
 */
export function ribbonPath(from, to) {
  const x1 = from.right;
  const y1 = (from.top + from.bottom) / 2;
  const x2 = to.left;
  const y2 = (to.top + to.bottom) / 2;
  const mid = (x1 + x2) / 2;
  const r = (n) => Math.round(n * 10) / 10;
  return `M${r(x1)},${r(y1)} C${r(mid)},${r(y1)} ${r(mid)},${r(y2)} ${r(x2)},${r(y2)}`;
}
