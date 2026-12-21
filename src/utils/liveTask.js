// The task a popover shows, looked up afresh on every render (#2614).
//
// WEEK's card popover and a column's "+N" list used to keep the task object
// they were opened with and draw that, so a change made inside the popover
// (the energy leaf, the tick, any of its actions) was saved but never shown
// there: the leaf kept saying Effort after a click to Restore, and a second
// click, worked out from the same stale task, wrote the same value again.
// Keeping the task's id and finding it among the tasks drawn now shows every
// change as it lands, and closes the popover once the task is gone.

/**
 * The task with `id` among `candidates`, the first match, or null.
 *
 * @param {Iterable<object>} candidates  the tasks drawn now, the preferred source first
 * @param {string|number|null|undefined} id
 */
export function findLiveTask(candidates, id) {
  if (id === null || id === undefined) return null;
  const key = String(id);
  for (const task of candidates || []) {
    if (task && String(task.id) === key) return task;
  }
  return null;
}
