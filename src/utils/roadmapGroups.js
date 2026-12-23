/**
 * The Roadmap's groups (#1686): its rows under their Areas, or under the
 * wishes they answer. Pure: the chart draws what this returns.
 *
 * Grouping by wish is offered only behind the Aspire switch. A device left
 * on it with the switch off groups by Area, and the stored choice is kept
 * (`shownRoadmapGroup`), as the fan's view is.
 */

export const ROADMAP_GROUPS = ['area', 'wish'];
export const DEFAULT_ROADMAP_GROUP = 'area';
export const ROADMAP_GROUP_KEY = 'day-planner-roadmap-group';

export const shownRoadmapGroup = (stored, aspireEnabled) => (
  stored === 'wish' && aspireEnabled ? 'wish' : DEFAULT_ROADMAP_GROUP
);

// The kept choice, or the default where storage is missing or refuses the
// read (Node 25 has a `localStorage` with no `getItem`).
export function readRoadmapGroup() {
  try {
    const stored = globalThis.localStorage?.getItem?.(ROADMAP_GROUP_KEY);
    return ROADMAP_GROUPS.includes(stored) ? stored : DEFAULT_ROADMAP_GROUP;
  } catch {
    return DEFAULT_ROADMAP_GROUP;
  }
}

/**
 * @param rows    the chart's rows, each `{ goal, ... }`, in the order to keep
 * @param by      'area' or 'wish'
 * @param areas   the Areas (ordered by `order`)
 * @param wishes  the wishes this user sees, in notebook order
 * @returns Array<{ key, kind: 'area'|'wish'|'none', area?, wish?, rows }>
 *
 * A group with no rows is not returned. Rows that name no Area, or no wish
 * this user holds (none, another member's, one not yet pulled), come last
 * under `kind: 'none'`.
 */
export function roadmapGroups({ rows = [], by = DEFAULT_ROADMAP_GROUP, areas = [], wishes = [] }) {
  const wish = by === 'wish';
  const heads = wish ? (wishes || []).filter(Boolean) : [...(areas || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const held = new Map(heads.map((h) => [h.id, []]));
  const none = [];
  for (const row of rows) {
    const id = wish ? row.goal?.wishId : row.goal?.areaId;
    const list = id ? held.get(id) : null;
    (list || none).push(row);
  }
  const groups = [];
  for (const head of heads) {
    const list = held.get(head.id);
    if (list.length) groups.push({ key: head.id, kind: wish ? 'wish' : 'area', [wish ? 'wish' : 'area']: head, rows: list });
  }
  if (none.length) groups.push({ key: '__none__', kind: 'none', rows: none });
  return groups;
}
