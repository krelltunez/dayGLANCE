// Where a card sits across its timeline column: the side-by-side split for
// blocks that overlap, used by DAY, WEEK, MULTI, the phone timeline and JOBO
// (through useTaskDerived). Pure, so the rule is tested without a view.
//
// Two layers, each packed on its own:
//
// - The user's tasks (and task-calendar items, which are tasks) share the
//   column among themselves.
// - Imported calendar events share it among themselves (#2522). Before, every
//   event was drawn full width, so two that overlapped covered each other,
//   and one could vanish under another.
//
// The layers do not split against each other (67d4a34): a meeting does not
// take half the column from the tasks beside it, and it does not count
// toward the drop rule's column limit (maxColumns.js).
//
// Where a task overlaps an event, the event becomes a RAIL (#2554): a strip
// EVENT_RAIL_REM wide at the column's left edge, and the tasks it overlaps
// start after it. Before, both were drawn full width and the task covered
// the event whole, title included. A task now loses only the rail's width,
// never half the column. The rule is per overlap cluster, so every card
// within a cluster has the same geometry and none can cover another:
//
// - an event cluster in which any event overlaps a task is drawn as rails,
//   one rail per lane;
// - a task cluster in which any task overlaps a railed event starts after
//   the widest rail group it touches.
//
// A card drawn as a rail is marked `rail: true`, and the views draw it with
// its name running down the strip (components/EventRail.jsx).

import { packTaskColumns } from './maxColumns.js';

const FULL_WIDTH = { left: 2, right: 2, width: null, totalColumns: 1 };

/** How wide one event rail is, in rem. */
export const EVENT_RAIL_REM = 1.75;

/** A read-only event from an imported calendar, as opposed to a task. */
export const isCalendarEvent = (t) => !!t.imported && !t.isTaskCalendar;

// Earlier first; on a tie by id, so a column does not change under a resize.
const byStartThenId = (a, b) => {
  if (a.startMin !== b.startMin) return a.startMin - b.startMin;
  return String(a.task.id).localeCompare(String(b.task.id));
};

const hasSpan = (b) => b.endMin > b.startMin;
const overlaps = (a, b) => hasSpan(a) && hasSpan(b) && a.startMin < b.endMin && b.startMin < a.endMin;

// Packs one layer and numbers its overlap clusters, by the packer's own rule
// (utils/intervalLanes.js): blocks whose spans chain together are one
// cluster; a block with no span is a cluster of its own.
function packLayer(rows) {
  let cluster = -1;
  let clusterEnd = -Infinity;
  return packTaskColumns(rows, byStartThenId).map((b) => {
    if (!hasSpan(b)) { cluster += 1; clusterEnd = -Infinity; return { ...b, cluster }; }
    if (b.startMin >= clusterEnd) { cluster += 1; clusterEnd = b.endMin; } else clusterEnd = Math.max(clusterEnd, b.endMin);
    return { ...b, cluster };
  });
}

// The whole column at once: which event clusters are rails, and how many
// rail lanes each task cluster starts after.
function columnLayout(allTasks) {
  const events = packLayer(allTasks.filter(isCalendarEvent));
  const tasks = packLayer(allTasks.filter((t) => !isCalendarEvent(t)));

  const railedClusters = new Set();
  for (const e of events) if (tasks.some((t) => overlaps(e, t))) railedClusters.add(e.cluster);

  const offsetLanes = new Map();
  for (const t of tasks) {
    for (const e of events) {
      if (!railedClusters.has(e.cluster) || !overlaps(e, t)) continue;
      offsetLanes.set(t.cluster, Math.max(offsetLanes.get(t.cluster) || 0, e.laneCount));
    }
  }
  return { events, tasks, railedClusters, offsetLanes };
}

const rem = (n) => `${n}rem`;

/**
 * @param {object} task The card to place.
 * @param {object[]} allTasks Every timed row in the column, the card itself
 *   included (continuations from the night before as layout rows).
 * @returns {{left, right, width, totalColumns, rail?}} CSS positions; full
 *   width (`left: 2, right: 2, width: null`) when the card shares its time
 *   with nothing. `rail: true` on an event drawn as a rail.
 */
export function calculateConflictPosition(task, allTasks) {
  const { events, tasks, railedClusters, offsetLanes } = columnLayout(allTasks);

  if (isCalendarEvent(task)) {
    const placed = events.find((p) => p.task.id === task.id);
    if (!placed) return FULL_WIDTH;
    if (railedClusters.has(placed.cluster)) {
      return {
        left: `calc(${rem(placed.lane * EVENT_RAIL_REM)} + 0.125rem)`,
        right: 'auto',
        width: `calc(${rem(EVENT_RAIL_REM)} - 0.25rem)`,
        totalColumns: placed.laneCount,
        rail: true,
      };
    }
    return split(placed.lane, placed.laneCount, 0);
  }

  const placed = tasks.find((p) => p.task.id === task.id);
  if (!placed) return FULL_WIDTH;
  return split(placed.lane, placed.laneCount, offsetLanes.get(placed.cluster) || 0);
}

// One lane of `count`, across what the column has left after `railLanes`
// rails.
function split(lane, count, railLanes) {
  if (railLanes === 0) {
    if (count <= 1) return FULL_WIDTH;
    const widthPercent = 100 / count;
    return {
      left: `calc(${widthPercent * lane}% + 0.125rem)`,
      right: 'auto',
      width: `calc(${widthPercent}% - 0.25rem)`,
      totalColumns: count,
    };
  }
  const rails = rem(railLanes * EVENT_RAIL_REM);
  if (count <= 1) return { left: `calc(${rails} + 2px)`, right: 2, width: null, totalColumns: 1 };
  const share = `(100% - ${rails}) / ${count}`;
  return {
    left: `calc(${rails} + ${share} * ${lane} + 0.125rem)`,
    right: 'auto',
    width: `calc(${share} - 0.25rem)`,
    totalColumns: count,
  };
}
