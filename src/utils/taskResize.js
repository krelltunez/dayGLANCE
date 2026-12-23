// The arithmetic of resizing a block on the timeline by one of its edges
// (#2273). Pure, so the gesture handlers in hooks/useDragDrop.js only wire
// pointer events to it.
//
// A drag is measured in pixels and converted at the hour height the view
// actually renders with: MULTI measures its hour rows (getHourHeight), DAY
// and JOBO pass the height their columns are drawn at. The handlers used a
// fixed 80px per hour for years while the rows were ~161px, so an edge ran
// about twice as fast as the pointer.

import { MAX_DURATION_MINUTES } from './taskDuration.js';
import { MAGNET_MINUTES } from './magneticSnap.js';

export const RESIZE_SNAP_MINUTES = 15;
export const MIN_BLOCK_MINUTES = 15;

// Pixels dragged -> minutes, snapped to the 15-minute grid of every view.
// The drag is snapped, not the edge's position: an edge that starts off the
// grid (an imported 9:10 event) moves in whole steps from where it was, and a
// press that has not moved a full step changes nothing.
export function pixelsToSnappedMinutes(deltaY, hourHeight, snap = RESIZE_SNAP_MINUTES) {
  if (!Number.isFinite(deltaY) || !(hourHeight > 0)) return 0;
  // `|| 0` folds the -0 Math.round gives a small upward drag into 0.
  return (Math.round((deltaY / hourHeight) * 60 / snap) * snap) || 0;
}

// Resize a block from one edge; the other edge stays where it was.
//
// 'bottom' moves the end: the start is untouched and the duration never
// drops below the minimum. 'top' moves the start: the end is fixed, so the
// duration changes inversely; the start never goes before 00:00 and never
// closer than the minimum to the end. A block already shorter than the
// minimum (an imported 5-minute event) can grow from either edge but does not
// shrink further, and does not jump to the minimum before the pointer moves.
//
// Neither edge makes a block longer than a whole day (MAX_DURATION_MINUTES,
// the task editor's cap). Since #2278 an end may lie past midnight, where the
// next date draws it, so that cap is the only limit on the end. A block that
// already runs longer (an imported multi-day event) can shrink but not grow.
export function resizeBlock({ startMinutes, duration, edge, deltaMinutes }) {
  const delta = Number.isFinite(deltaMinutes) ? deltaMinutes : 0;
  const longest = Math.max(MAX_DURATION_MINUTES, duration);
  if (edge === 'top') {
    const end = startMinutes + duration;
    const latestStart = Math.max(end - MIN_BLOCK_MINUTES, startMinutes);
    const earliestStart = Math.max(0, end - longest);
    const start = Math.max(earliestStart, Math.min(latestStart, startMinutes + delta));
    return { startMinutes: start, duration: end - start };
  }
  return { startMinutes, duration: Math.min(longest, Math.max(Math.min(MIN_BLOCK_MINUTES, duration), duration + delta)) };
}

// How far the dragged edge moves, in minutes: onto the nearest of the other
// blocks' `edges` within the magnet (#2430), or else in whole steps of the
// grid from where it was. A neighbour's edge has to be nearer to the pointer
// than the place the edge was grabbed at, so a press that barely moves still
// changes nothing.
export function resizeDelta({ edgeMinutes, deltaY, hourHeight, edges = [] }) {
  if (!Number.isFinite(deltaY) || !(hourHeight > 0)) return 0;
  const raw = (deltaY / hourHeight) * 60;
  let best = null;
  let bestDist = Math.abs(raw);
  for (const other of edges) {
    const dist = Math.abs(edgeMinutes + raw - other);
    if (dist <= MAGNET_MINUTES && dist < bestDist) { best = other - edgeMinutes; bestDist = dist; }
  }
  return best ?? pixelsToSnappedMinutes(deltaY, hourHeight);
}

// One step of a resize gesture: the pointer has moved `deltaY` pixels from
// where the edge was grabbed, on rows `hourHeight` pixels tall. `edges` are
// the starts and ends of the date's other blocks (magneticSnap.js blockEdges).
export function resizeBlockByPixels({ startMinutes, duration, edge, deltaY, hourHeight, edges }) {
  const edgeMinutes = edge === 'top' ? startMinutes : startMinutes + duration;
  return resizeBlock({ startMinutes, duration, edge, deltaMinutes: resizeDelta({ edgeMinutes, deltaY, hourHeight, edges }) });
}
