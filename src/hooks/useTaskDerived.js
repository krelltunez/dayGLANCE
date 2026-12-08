import { wouldExceedMaxColumns as exceedsMaxColumns } from '../utils/maxColumns.js';
import { calculateConflictPosition } from '../utils/conflictPosition.js';
import useTaskMeasurement from './useTaskMeasurement.js';

const timeToMinutes = (time) => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

export default function useTaskDerived({ tasks, recurringTasks, visibleDays, mobileActiveTab }) {
  const { taskWidths, setTaskRef } = useTaskMeasurement({ tasks, visibleDays, mobileActiveTab });

  const getConflictingTasks = (task, allTasks) => {
    const start = timeToMinutes(task.startTime);
    const end = start + task.duration;

    return allTasks.filter(t => {
      if (t.id === task.id) return false;
      const tStart = timeToMinutes(t.startTime);
      const tEnd = tStart + t.duration;
      return start < tEnd && end > tStart;
    });
  };

  // The column limit on a drop (utils/maxColumns.js), counting the previous
  // night's tasks still running after midnight as the timelines lay them out.
  const wouldExceedMaxColumns = (droppedTask, startTime, dropDateStr, maxColumns = 3) => exceedsMaxColumns({
    tasks, recurringTasks, droppedTask, startTime, dropDateStr, maxColumns,
  });

  return {
    taskWidths,
    setTaskRef,
    getConflictingTasks,
    calculateConflictPosition,
    wouldExceedMaxColumns,
  };
}
