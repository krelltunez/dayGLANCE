// App.jsx's own parse, kept as it was so the move changes no answer.
const timeToMinutes = (time) => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** Whether a timed task is running at `nowMin`: its first minute counts, its end does not. */
export function isRunningAt(task, nowMin) {
  if (!task || task.isAllDay || !task.startTime) return false;
  const start = timeToMinutes(task.startTime);
  return start <= nowMin && start + task.duration > nowMin;
}

/**
 * The focus block at `nowMin`: the incomplete timed tasks in progress now,
 * extended forward through every task that starts before the block ends and
 * runs past it (back-to-back work), and every task overlapping that span.
 *
 * Where everything in progress is already completed (#2629), the block is the
 * open work that follows on from it, or, with none, the completed tasks
 * themselves, marked `refocused`: a session can be started again after
 * Complete. The mark lives on the session's copy of the task and nowhere else.
 *
 * `dayTasks` is the day as it HOLDS (getTasksForDate), never the calendar's
 * filtered read: focus is about what is actually scheduled now, whatever the
 * calendar is set to show.
 *
 * @param {object[]} dayTasks  the date's tasks
 * @param {number} nowMin      minutes since midnight
 * @returns {{ tasks: object[], start: number, end: number } | null}
 *   null when nothing is in progress
 */
export function focusBlockAt(dayTasks, nowMin) {
  const timed = (dayTasks || [])
    .filter(t => !t.isAllDay && t.startTime)
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  const open = timed.filter(t => !t.completed);

  const running = timed.filter(t => isRunningAt(t, nowMin));
  if (running.length === 0) return null;
  const openRunning = running.filter(t => !t.completed);
  const inProgress = openRunning.length > 0 ? openRunning : running;

  const start = Math.min(...inProgress.map(t => timeToMinutes(t.startTime)));
  let end = Math.max(...inProgress.map(t => timeToMinutes(t.startTime) + t.duration));

  let extended = true;
  while (extended) {
    extended = false;
    for (const t of open) {
      const tStart = timeToMinutes(t.startTime);
      const tEnd = tStart + t.duration;
      if (tStart <= end && tEnd > end) {
        end = tEnd;
        extended = true;
      }
    }
  }

  const tasks = open.filter(t => {
    const tStart = timeToMinutes(t.startTime);
    const tEnd = tStart + t.duration;
    // Beside completed work, only what is still ahead: not a task whose time has passed.
    return tStart < end && tEnd > (openRunning.length > 0 ? start : nowMin);
  });
  return { tasks: tasks.length > 0 ? tasks : running.map(t => ({ ...t, refocused: true })), start, end };
}

/**
 * Focus mode is offered whenever something is in progress. It used to need 45
 * minutes left in the block, which refused the second of two short tasks, and
 * any task once most of it had gone (#2629).
 */
export function focusModeAvailableAt(dayTasks, nowMin) {
  return focusBlockAt(dayTasks, nowMin) !== null;
}

/** Whether a session still has this task to work on: open, or taken up again after Complete. */
export const isFocusTaskActive = (task, completedTasks) =>
  !!task.refocused || (!task.completed && !completedTasks?.has(task.id));

/**
 * The session's tasks on returning to it from the calendar (#2629): each as it
 * is NOW, since notes, times and completion can all have changed meanwhile and
 * a stale copy would be written back by the session's notes panel. One no
 * longer on its day (moved, deleted) leaves; what is in progress now joins.
 *
 * @param {object[]} block     the session's tasks as they were
 * @param {(task: object) => object|undefined} liveOf  the task as it is now, on its day
 * @param {object[]} current   the block at this moment (focusBlockAt)
 */
export function refreshFocusBlock(block, liveOf, current) {
  const kept = block.flatMap(old => {
    const live = liveOf(old);
    return live ? [{ ...live, ...(old.refocused && live.completed ? { refocused: true } : {}) }] : [];
  });
  const held = new Set(kept.map(t => String(t.id)));
  const joining = current.filter(t => !held.has(String(t.id)) && (!t.refocused || kept.length === 0));
  return [...kept, ...joining];
}
