import { addAgainDraft, missedOffers, missedRemovalStep } from '../missedLog/missedActions.js';
import { createCarryForwardActions } from '../jobo/carryForwardActions.js';
import { readDefaultTaskDuration } from '../utils/defaultTaskDuration.js';
import { plainTitle } from '../utils/followUp.js';
import { dateToString } from '../utils/taskUtils.js';

/**
 * The actions of a missed task on the timeline (docs/missed-tasks-log.md,
 * "Taking it back"), for its panel (components/MissedTask.jsx). Each goes
 * through what the app already has: the Recycle Bin's Restore, Skip's own
 * inverse as JOBO's Check uses it, the new-task form, and the miss records'
 * only writer.
 */
export default function useMissedActions({
  recycleBin, undeleteTask, missedTasksRef, recordMiss, removeMiss,
  recurringTasks, setRecurringTasks, readRecurringTasks, pushUndoAction, setUndoToast, playUISound, t,
  projects = [], setNewTask, setShowAddTask, setMobileEditingTask, swipeSchedulingInboxTaskId, getNextQuarterHour,
}) {
  const offers = (row) => missedOffers(row, { recycleBin });

  const restore = (row) => {
    if (!offers(row).restore) return;
    if (row.missedKind === 'task') {
      // The bin's own id, which may be a number where the record holds text.
      const entry = recycleBin.find((one) => String(one?.id) === String(row.taskId));
      undeleteTask(entry.id);
      return;
    }
    const { restoreSkip } = createCarryForwardActions({
      recurringTasks, setRecurringTasks, readRecurringTasks, pushUndoAction, playUISound, t,
    });
    const said = restoreSkip({ ...row, skippedAt: row.missedAt });
    if (said.stale) setUndoToast({ message: t('missedLog.changed'), kind: 'warning' });
  };

  const addAgain = (row) => {
    if (!offers(row).addAgain) return;
    if (swipeSchedulingInboxTaskId) swipeSchedulingInboxTaskId.current = null;
    setMobileEditingTask(null);
    setNewTask(addAgainDraft(row, {
      date: dateToString(new Date()), startTime: getNextQuarterHour(), projects, defaultDuration: readDefaultTaskDuration(),
    }));
    setShowAddTask(true);
  };

  const remove = (row) => {
    const held = missedTasksRef.current?.[row?.missedKey];
    if (!offers(row).remove || !held || held.deleted) return;
    const step = missedRemovalStep({
      key: row.missedKey, row: held, readMap: () => missedTasksRef.current,
      recordMiss, removeMiss, title: plainTitle(row.title), t,
    });
    removeMiss(row.missedKey);
    pushUndoAction(step.action, step.said);
    setUndoToast({ message: step.said, actionable: true });
  };

  return { offers, restore, addAgain, remove };
}
