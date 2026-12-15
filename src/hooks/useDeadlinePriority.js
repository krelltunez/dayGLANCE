import { useState, useRef } from 'react';
import { dateToString } from '../utils/taskUtils.js';
import { deadlineTasksForDate } from '../utils/deadlineTasks.js';

export default function useDeadlinePriority({
  unscheduledTasks,
  setUnscheduledTasks,
  pushUndo,
  playUISound,
  onboardingProgress,
  setOnboardingProgress,
  isVisibleForUser = () => true,
}) {
  const [pendingPriorities, setPendingPriorities] = useState({});
  const priorityTimeouts = useRef({});

  // The open Inbox tasks due on a date (not overdue, not completed), by
  // priority. Respects multi-user visibility so deadlines assigned to other
  // users don't surface in the all-day area. See utils/deadlineTasks.js.
  const getDeadlineTasksForDate = (dateStr) =>
    deadlineTasksForDate(unscheduledTasks, dateStr, { todayStr: dateToString(new Date()), isVisibleForUser });

  const cyclePriority = (taskId) => {
    pushUndo({ key: 'priority', taskId });
    const task = unscheduledTasks.find(t => t.id === taskId);
    const currentPriority = pendingPriorities[taskId] ?? task?.priority ?? 0;
    const newPriority = (currentPriority + 1) % 4;

    // Update visual immediately
    setPendingPriorities(prev => ({ ...prev, [taskId]: newPriority }));
    playUISound('click');

    // Track for onboarding
    if (!onboardingProgress.hasSetPriority) {
      setOnboardingProgress(prev => ({ ...prev, hasSetPriority: true }));
    }

    // Cancel any pending timeout for this task
    if (priorityTimeouts.current[taskId]) {
      clearTimeout(priorityTimeouts.current[taskId]);
    }

    // Update actual priority (triggers reorder) after delay
    // Longer delay allows for multiple clicks to reach desired priority
    priorityTimeouts.current[taskId] = setTimeout(() => {
      setUnscheduledTasks(prev => prev.map(t =>
        t.id === taskId ? { ...t, priority: newPriority } : t
      ));
      setPendingPriorities(prev => {
        const { [taskId]: _, ...rest } = prev;
        return rest;
      });
      delete priorityTimeouts.current[taskId];
    }, 1200);
  };

  return {
    pendingPriorities,
    cyclePriority,
    getDeadlineTasksForDate,
  };
}
