// Text shared to the app from another app, one share at a time.
//
// Shares arrive in batches (the iPhone extension queues them while the app is
// closed) and each opens a surface that holds one thing: the Add-task form, or
// the brain dump dialog for a share that is more than one task's worth
// (brainDump/share.js). So they wait in a queue, and the next opens when the
// surface showing the last one closes, saved or dismissed: both are a
// decision about that share.
//
// A share never opens over a form or a dialog that is already up. Either may
// hold something the user typed, and replacing it would lose that.

import { useCallback, useEffect, useRef } from 'react';
import { planSharedText } from '../brainDump/share.js';

/**
 * @param {object} deps
 * @param {boolean} deps.showAddTask         the Add-task form is open
 * @param {boolean} deps.brainDumpOpen       the brain dump dialog is open
 * @param {boolean} deps.brainDumpAvailable  the feature is on and usable
 * @param {(text: string) => void} deps.openTaskForm   open the form on a share
 * @param {(text: string) => void} deps.openBrainDump  open the dialog on a share
 * @returns {{ receive: (texts: string[], options?: { taskLimit?: number }) => void }}
 */
export default function useSharedText(deps) {
  const live = useRef(deps);
  live.current = deps;
  const queue = useRef([]);
  // Set between asking a surface to open and the render that shows it open,
  // so two shares arriving in one tick do not both open.
  const opening = useRef(false);

  const openNext = useCallback(() => {
    const now = live.current;
    if (opening.current || now.showAddTask || now.brainDumpOpen) return;
    const next = queue.current.shift();
    if (!next) return;
    const plan = planSharedText(next.text, { brainDump: now.brainDumpAvailable, taskLimit: next.taskLimit });
    opening.current = true;
    if (plan.surface === 'brainDump') now.openBrainDump(plan.text);
    else now.openTaskForm(plan.text);
  }, []);

  // Every render: whatever was asked to open has had its chance to.
  useEffect(() => { opening.current = false; });

  const { showAddTask, brainDumpOpen } = deps;
  useEffect(() => {
    if (!showAddTask && !brainDumpOpen) openNext();
  }, [showAddTask, brainDumpOpen, openNext]);

  const receive = useCallback((texts, options = {}) => {
    for (const text of Array.isArray(texts) ? texts : []) {
      if (typeof text === 'string' && text.trim()) queue.current.push({ text, taskLimit: options.taskLimit });
    }
    openNext();
  }, [openNext]);

  return { receive };
}
