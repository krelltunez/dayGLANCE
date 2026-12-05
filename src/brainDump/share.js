// Where a text shared to dayGLANCE from another app goes (the Android share
// sheet, the iPhone Share Extension). It used to have one destination, the
// Add-task form with the text as the title, which is right for a link or a
// line and wrong for a page of notes: a task whose title is five paragraphs.
//
// So a share that is more than one task's worth opens the brain dump dialog
// with the text in it, when that feature is on. Nothing is sent by this: the
// dialog opens at its input step, showing the text and where it would go, and
// the user presses Analyze or does not (D1).

import { extractShareTitle } from '../utils/textFormatting.jsx';

/** Past this a single line is no longer a task title. */
export const SHARE_LONG_CHARS = 280;

/**
 * What the Android shell used to cut every share to, natively. It now hands
 * over the whole text (a brain dump needs it), so the cut is made here, and
 * only on the way to the Add-task form, where it always applied.
 */
export const ANDROID_SHARE_TITLE_CHARS = 500;

/**
 * Is this share more than one task's worth: several lines of text, or one
 * long one. A link is judged without it, by the words shared before it: a
 * page title and its address is a task, however long the address.
 */
export function isDumpSizedShare(text) {
  const whole = String(text ?? '').trim();
  if (!whole) return false;
  const { title, notes } = extractShareTitle(whole);
  const words = notes ? title : whole;
  const lines = words.split('\n').filter((line) => line.trim()).length;
  return lines > 1 || words.length > SHARE_LONG_CHARS;
}

/**
 * @param {string} text  the shared text, whole
 * @param {{ brainDump: boolean, taskLimit?: number }} options
 *   `brainDump`: is the feature on and usable; `taskLimit`: the most
 *   characters the Add-task form is given (Android's, see above)
 * @returns {{ surface: 'brainDump' | 'task', text: string }}
 */
export function planSharedText(text, { brainDump, taskLimit } = {}) {
  const whole = String(text ?? '');
  if (brainDump && isDumpSizedShare(whole)) return { surface: 'brainDump', text: whole.trim() };
  return { surface: 'task', text: taskLimit ? whole.slice(0, taskLimit) : whole };
}
