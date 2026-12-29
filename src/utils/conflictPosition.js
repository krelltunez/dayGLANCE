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
//
// A column holds only so many lanes (#2598). Each lane needs MIN_LANE_PX for
// a card to show its title past its checkbox and icons; a column of a given
// width has room for `laneCapacity(width)` of them. A cluster that needs
// more keeps its first `maxLanes - 1` lanes as cards and gives the last slot
// to the rest: they are not drawn (`hidden: true`) and `laneOverflows` lists
// them, one entry per run of hidden cards that overlap one another, which
// the views draw as a "+N" (components/LaneOverflowChip.jsx). Before, the
// lanes only grew narrower, to a title of one character. Rails are a fixed
// width and never overflow.
//
// In the last column the Add buttons cover the corner (#2668). A cluster with
// a card whose title would be under them (`foot`, utils/timelineFabs.js) ends
// before them, whole, and holds only the lanes that then fit.

import { packTaskColumns } from './maxColumns.js';
import { isUnder } from './timelineFabs.js';

const FULL_WIDTH = { left: 2, right: 2, width: null, totalColumns: 1 };

/** The narrowest a lane of task cards may be drawn, in CSS px: a card's checkbox, icons and menu, and some of its title. */
export const MIN_LANE_PX = 160;
/** The same for WEEK's chips, which are a title and nothing else. */
export const MIN_CHIP_LANE_PX = 72;

/**
 * How many lanes a column `widthPx` wide holds, each at least `minLanePx`:
 * at least two (one card and the overflow), and no limit while the width is
 * not known.
 */
export function laneCapacity(widthPx, minLanePx = MIN_LANE_PX) {
  if (!(widthPx > 0)) return Infinity;
  return Math.max(2, Math.floor(widthPx / minLanePx));
}

// The lanes a cluster draws as cards: all of them while they fit, else all
// but the last slot, which the overflow takes.
const shownLanes = (laneCount, maxLanes) => (laneCount > maxLanes ? maxLanes - 1 : laneCount);
const slotsFor = (laneCount, maxLanes) => Math.min(laneCount, maxLanes);
const normalizeMax = (maxLanes) => (maxLanes >= 2 ? Math.floor(maxLanes) : Infinity);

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
function columnLayout(allTasks, foot) {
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
  const underFoot = (layer) => new Set(foot ? layer.filter((p) => isUnder(foot, p.startMin, p.endMin)).map((p) => p.cluster) : []);
  return { events, tasks, railedClusters, offsetLanes, footEvents: underFoot(events), footTasks: underFoot(tasks) };
}

const rem = (n) => `${n}rem`;

/**
 * @param {object} task The card to place.
 * @param {object[]} allTasks Every timed row in the column, the card itself
 *   included (continuations from the night before as layout rows).
 * @param {{maxLanes?: number, foot?: {from: number, to: number, rightPx: number, maxLanes?: number}}} [options]
 *   The lanes the column holds (`laneCapacity` of its width; no limit when
 *   left out), and the part of it under the Add buttons (`fabFoot`).
 * @returns {{left, right, width, totalColumns, rail?, hidden?}} CSS positions;
 *   full width (`left: 2, right: 2, width: null`) when the card shares its
 *   time with nothing. `rail: true` on an event drawn as a rail; `hidden: true`
 *   on a card the column has no lane for, which `laneOverflows` lists.
 */
export function calculateConflictPosition(task, allTasks, { maxLanes, foot } = {}) {
  const { events, tasks, railedClusters, offsetLanes, footEvents, footTasks } = columnLayout(allTasks, foot);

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
    return placeInLanes(placed, footEvents.has(placed.cluster) ? foot.maxLanes : maxLanes, 0, footEvents.has(placed.cluster) ? foot.rightPx : 0);
  }

  const placed = tasks.find((p) => p.task.id === task.id);
  if (!placed) return FULL_WIDTH;
  const atFoot = footTasks.has(placed.cluster);
  return placeInLanes(placed, atFoot ? foot.maxLanes : maxLanes, offsetLanes.get(placed.cluster) || 0, atFoot ? foot.rightPx : 0);
}

function placeInLanes(placed, limit, railLanes, rightPx) {
  const maxLanes = normalizeMax(limit);
  if (placed.lane >= shownLanes(placed.laneCount, maxLanes)) return { ...FULL_WIDTH, hidden: true };
  return split(placed.lane, slotsFor(placed.laneCount, maxLanes), railLanes, rightPx);
}

/**
 * The cards a column has no lane for, grouped as the views draw them: one
 * entry per run of hidden cards that overlap one another, in the slot the
 * overflow takes, from the run's first start to its last end.
 *
 * @param {object[]} allTasks As for calculateConflictPosition.
 * @param {{maxLanes?: number, foot?: object}} [options]
 * @returns {Array<{key: string, startMin: number, endMin: number, rows: object[], position: object}>}
 *   `rows` are the hidden rows as given, earliest first; `position` is CSS
 *   as calculateConflictPosition gives it.
 */
export function laneOverflows(allTasks, { maxLanes, foot } = {}) {
  if (normalizeMax(maxLanes) === Infinity) return [];
  const { events, tasks, railedClusters, offsetLanes, footEvents, footTasks } = columnLayout(allTasks, foot);
  const out = [];
  const collect = (layer, name, railLanesOf, atFoot) => {
    const maxOf = (cluster) => normalizeMax(atFoot.has(cluster) ? foot.maxLanes : maxLanes);
    const byCluster = new Map();
    for (const p of layer) {
      if (p.lane < shownLanes(p.laneCount, maxOf(p.cluster))) continue;
      if (!byCluster.has(p.cluster)) byCluster.set(p.cluster, []);
      byCluster.get(p.cluster).push(p);
    }
    for (const [cluster, hidden] of byCluster) {
      const position = split(maxOf(cluster) - 1, maxOf(cluster), railLanesOf(cluster), atFoot.has(cluster) ? foot.rightPx : 0);
      let run = null;
      for (const p of [...hidden].sort(byStartThenId)) {
        if (run && p.startMin < run.endMin) {
          run.rows.push(p.task);
          run.endMin = Math.max(run.endMin, p.endMin);
          continue;
        }
        run = { key: `${name}-${cluster}-${p.startMin}`, startMin: p.startMin, endMin: p.endMin, rows: [p.task], position };
        out.push(run);
      }
    }
  };
  collect(events.filter((e) => !railedClusters.has(e.cluster)), 'events', () => 0, footEvents);
  collect(tasks, 'tasks', (cluster) => offsetLanes.get(cluster) || 0, footTasks);
  return out.sort((a, b) => a.startMin - b.startMin || a.key.localeCompare(b.key));
}

// One lane of `count`, across what the column has left after `railLanes`
// rails and `rightPx` at its right.
function split(lane, count, railLanes, rightPx = 0) {
  if (railLanes === 0 && !rightPx) {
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
  if (count <= 1) return { left: `calc(${rails} + 2px)`, right: rightPx || 2, width: null, totalColumns: 1 };
  const share = `(100% - ${rails}${rightPx ? ` - ${rightPx}px` : ''}) / ${count}`;
  return {
    left: `calc(${rails} + ${share} * ${lane} + 0.125rem)`,
    right: 'auto',
    width: `calc(${share} - 0.25rem)`,
    totalColumns: count,
  };
}

/** An overflow's span as a timed row (`startTime`, `duration`), for a view's slicing and placing. */
export function overflowAsRow(overflow) {
  const h = Math.floor(overflow.startMin / 60);
  const m = overflow.startMin % 60;
  return {
    startTime: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    duration: overflow.endMin - overflow.startMin,
  };
}
