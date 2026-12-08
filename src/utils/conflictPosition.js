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
// The layers do not split against each other, on purpose (67d4a34): a meeting
// never narrows the tasks beside it, and it does not count toward the drop
// rule's column limit (maxColumns.js). Where a task overlaps an event, the two
// still overlap.

import { packTaskColumns } from './maxColumns.js';

const FULL_WIDTH = { left: 2, right: 2, width: null, totalColumns: 1 };

/** A read-only event from an imported calendar, as opposed to a task. */
export const isCalendarEvent = (t) => !!t.imported && !t.isTaskCalendar;

// Earlier first; on a tie by id, so a column does not change under a resize.
const byStartThenId = (a, b) => {
  if (a.startMin !== b.startMin) return a.startMin - b.startMin;
  return String(a.task.id).localeCompare(String(b.task.id));
};

/**
 * @param {object} task The card to place.
 * @param {object[]} allTasks Every timed row in the column, the card itself
 *   included (continuations from the night before as layout rows).
 * @returns {{left, right, width, totalColumns}} CSS positions; full width
 *   (`left: 2, right: 2, width: null`) when the card shares its time with
 *   nothing in its own layer.
 */
export function calculateConflictPosition(task, allTasks) {
  const event = isCalendarEvent(task);
  const layer = allTasks.filter((t) => isCalendarEvent(t) === event);

  const placed = packTaskColumns(layer, byStartThenId).find((p) => p.task.id === task.id);
  if (!placed || placed.laneCount <= 1) return FULL_WIDTH;

  const totalColumns = placed.laneCount;
  const widthPercent = 100 / totalColumns;
  const leftPercent = widthPercent * placed.lane;

  return {
    left: `calc(${leftPercent}% + 0.125rem)`,
    right: 'auto',
    width: `calc(${widthPercent}% - 0.25rem)`,
    totalColumns,
  };
}
