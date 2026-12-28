import { useRef, useState } from 'react';
import { applySplit, canSplitTask, editorHasEdits, redoSplit, splitTask, undoSplit } from '../utils/splitTask.js';
import { taskLink } from '../utils/followUp.js';
import { shortTitle } from '../utils/undoLabels.js';
import { cleanTitle } from '../utils/suggestionParser.js';

const byId = (id, ...lists) => {
  for (const list of lists) {
    const found = (list || []).find((task) => task && task.id === id);
    if (found) return found;
  }
  return null;
};

/**
 * "Split…" (#2666, utils/splitTask.js): the dialog's task and the write. The
 * dialog holds an id and reads the task as it is now, so a sync that changes
 * the task while it is open is not written over, and one that completes or
 * removes it closes the dialog. The split is one undo step (undoSplit).
 */
export default function useSplitTask({
  tasks, unscheduledTasks, recycleBin, setTasks, setUnscheduledTasks, setRecycleBin,
  pushUndoAction, setUndoToast, playUISound = () => {}, t,
  // The task editor, for a split from there: its draft and its own save.
  editor = {},
}) {
  const [splitId, setSplitId] = useState(null);
  const found = splitId === null ? null : byId(splitId, tasks, unscheduledTasks);
  const task = found && canSplitTask(found) ? found : null;

  const close = () => setSplitId(null);
  const open = (target) => { if (canSplitTask(target)) setSplitId(target.id); };

  const editedTask = editor.task ? byId(editor.task.id, tasks, unscheduledTasks) : null;
  const canSplitFromEditor = canSplitTask(editedTask) && !editor.draft?.recurrence;
  const openFromEditor = () => {
    if (!canSplitFromEditor) return;
    const { draft, isInbox } = editor;
    const title = cleanTitle(draft.title || '');
    if (!title) return;
    if (editorHasEdits(editedTask, draft, { title, isInbox, assignees: editor.task.assignedUserSyncIds })) editor.save();
    else editor.close();
    setSplitId(editedTask.id);
  };

  // The lists as they are when an undo runs, not as they were at the split.
  const live = useRef(null);
  live.current = { tasks, unscheduledTasks, recycleBin };
  const put = (lists) => {
    if (!lists) return { ok: false };
    setTasks(lists.tasks);
    setUnscheduledTasks(lists.unscheduledTasks);
    if (lists.recycleBin) setRecycleBin(lists.recycleBin);
    return { ok: true };
  };

  /** `parts`: each part's minutes; `subtaskParts`: subtask id → its part. */
  const confirm = ({ parts, subtaskParts }) => {
    if (!task) return;
    const split = splitTask(task, { parts, subtaskParts, linkLine: t('split.noteLine', { link: taskLink(task) }) });
    const ids = split.rest.map((part) => part.id);
    const said = t('undo.action.split', { title: shortTitle(task.title) || t('undo.untitled') });
    pushUndoAction({
      undo: async () => put(undoSplit(live.current, task, ids, Date.now())),
      redo: async () => put(redoSplit(live.current, split, Date.now())),
    }, said);
    put(applySplit(live.current, task.id, split));
    setSplitId(null);
    setUndoToast({ message: said, actionable: true });
    playUISound('slide');
  };

  return { task, canSplit: canSplitTask, open, close, confirm, canSplitFromEditor, openFromEditor };
}
