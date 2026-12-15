import { slideNotice, findKept, keepInTasks, keepInRecurring, keptTaskId } from '../utils/slidPlacement.js';

// The slide notice and its Keep step (#2554, utils/slidPlacement.js). The
// placing hooks (useDragDrop, useTaskActions) call notifySlid with where the
// task went; the toast's "Keep at 08:30" calls keepSlid, which puts it back at
// the time asked for, over the event, as an undo step of its own.
export default function useSlideNotice({
  t, formatTime, setUndoToast, pushUndo, playUISound,
  tasks, recurringTasks, setTasks, setRecurringTasks,
}) {
  const notifySlid = (info) => setUndoToast(slideNotice(info, { t, formatTime }));

  const keepSlid = (keep) => {
    // Moved, completed into the bin, or deleted since the notice: left as it is.
    if (!findKept({ tasks, recurringTasks }, keep)) {
      setUndoToast({ message: t('timeline.keepGone') });
      return;
    }
    pushUndo({ key: 'moved', taskId: keptTaskId(keep) });
    setTasks(keepInTasks(keep));
    setRecurringTasks(keepInRecurring(keep));
    playUISound('drop');
    setUndoToast({ message: t('timeline.kept', { time: keep.timeLabel }), actionable: true });
  };

  return { notifySlid, keepSlid };
}
