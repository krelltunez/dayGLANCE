import { useCallback, useRef } from 'react';
import { retimedProjectSeries } from '../utils/repeatingProject.js';
import { dateToString } from '../utils/taskUtils.js';

// A change of a repeating project's cadence moves the project's series that
// follow it (utils/repeatingProject.js, retimedProjectSeries). App wraps its
// updateProject with this, so the form, the Planner and an intent reach the
// same rule. The project is read through a live ref, so the returned function
// keeps its identity across renders, as the one it wraps does.
export default function useRepeatingProjectUpdate({ projects, updateProject, setRecurringTasks, today = () => dateToString(new Date()) }) {
  const projectsLiveRef = useRef(projects);
  projectsLiveRef.current = projects;
  const todayRef = useRef(today);
  todayRef.current = today;

  return useCallback((id, updates) => {
    if (updates && Object.prototype.hasOwnProperty.call(updates, 'recurrence')) {
      const project = projectsLiveRef.current.find(p => p.id === id);
      if (project) {
        const opts = { todayStr: todayRef.current(), now: new Date().toISOString() };
        setRecurringTasks(prev => retimedProjectSeries(prev, id, project.recurrence, updates.recurrence, opts));
      }
    }
    updateProject(id, updates);
  }, [updateProject, setRecurringTasks]);
}
