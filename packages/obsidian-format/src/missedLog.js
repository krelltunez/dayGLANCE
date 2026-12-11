// MISSED LOG: one line in the daily note of the day a task was planned for,
// recording that it did not happen and, optionally, why
// (docs/missed-tasks-log.md, #2261).
//
// The line is the completion log's sibling and shares its rules
// (completionLog.js): a NON-TASK line, `- ❌ …`, never `- [ ] …`, so neither
// the task parser nor the stamper can match it; one line, which the
// completion_log_append applier requires; and formatted ONCE, by the device
// that takes the action, then carried whole and deduped by exact line.
//
// It differs in what it records. The completion log says when a task was
// done; the missed log says what was planned: the window the task showed
// when it was logged (the occurrence's own over the series' template; the
// caller resolves which), the title, and the user's reason. There is no
// [completion:: …] field: nothing was completed.
//
// Undo removes the line again, only while it is still exactly the line
// written (removeLogEntry). The user's text is never edited.

import { splitNoteLines } from './taskLines.js';
import { flattenLine, splitLogTitle } from './logLabel.js';
import { findLogHeadingIndex } from './logHeading.js';

/** The English heading; the app writes the user's language's, and keeps it. */
export const DEFAULT_MISSED_LOG_HEADING = '## Missed tasks';

const HHMM = /^(\d{1,2}):(\d{2})$/;

function planWindow(startTime, duration) {
  const m = typeof startTime === 'string' ? HHMM.exec(startTime.trim()) : null;
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours > 23 || minutes > 59) return null;
  const start = `${String(hours).padStart(2, '0')}:${m[2]}`;
  if (!Number.isFinite(duration) || duration <= 0) return start;
  // Past midnight the clock wraps: 23:30 for 60 minutes is 23:30–00:30.
  const endMinutes = (hours * 60 + minutes + Math.round(duration)) % 1440;
  const end = `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
  return `${start}–${end}`;
}

/**
 * Format one missed-log line.
 *
 * @param {object} f
 * @param {string} f.title           task title, possibly carrying inline #tags
 * @param {string|null} [f.startTime] the planned start, HH:MM; absent for an
 *   Inbox task
 * @param {number|null} [f.duration] planned minutes; without it only the
 *   start is written
 * @param {boolean} [f.allDay]       an all-day task has no window
 * @param {string} [f.reason]        the user's words, flattened to one line;
 *   empty is omitted
 * @param {string} [f.projectName]
 * @param {number} [f.priority]      1-3 rendered; 0/absent omitted
 * @param {string} [f.deadline]      YYYY-MM-DD → [due:: …]
 * @param {boolean} [f.recurring]    true for an occurrence of a series
 * @returns {string} single line, `- ❌ …`, never task-shaped
 */
export function formatMissedLogEntry({ title, startTime, duration, allDay, reason, projectName, priority, deadline, recurring }) {
  const { label, tags, tagsOnly } = splitLogTitle(title);
  const window = allDay === true ? null : planWindow(startTime, duration);
  const why = flattenLine(reason);

  let head = `- ❌${window ? ` ${window}` : ''} ${label}`;
  if (why) head += ` — ${why}`;
  const parts = [head];
  const project = flattenLine(projectName);
  if (project) parts.push(`[project:: ${project}]`);
  if (Number.isInteger(priority) && priority >= 1 && priority <= 3) parts.push(`[priority:: ${priority}]`);
  if (deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline)) parts.push(`[due:: ${deadline}]`);
  if (recurring === true) parts.push('[recurring:: true]');
  if (tags.length && !tagsOnly) parts.push(tags.join(' '));
  return parts.join(' ');
}

/**
 * Remove a log line the app wrote, if the note still holds it exactly: the
 * inverse of the completion_log_append applier, for Undo. Only the section
 * under `heading` is searched (the first such heading, as the applier
 * uses), the comparison tolerates trailing blanks as the applier's dedupe
 * does, and only one line goes: the last match, the most recently added.
 * The heading stays, since it may have been the user's before the line.
 *
 * A note that is gone, a line the user edited or moved, or a heading they
 * renamed is left alone and reported as not found.
 *
 * @param {string|null} currentText
 * @param {{ heading: string, entry: string }} target
 * @returns {{ text: string|null, changed: boolean }}
 */
export function removeLogEntry(currentText, { heading, entry } = {}) {
  const unchanged = { text: currentText, changed: false };
  if (typeof currentText !== 'string') return unchanged;
  const target = typeof entry === 'string' ? entry.trim() : '';
  const headingStr = typeof heading === 'string' ? heading.trim() : '';
  if (!target || target.includes('\n') || !headingStr) return unchanged;

  const { lines, eol } = splitNoteLines(currentText);
  const headingIdx = findLogHeadingIndex(lines, headingStr);
  if (headingIdx === -1) return unchanged;
  let sectionEnd = lines.length;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (/^#{1,6}\s/.test(lines[i])) { sectionEnd = i; break; }
  }
  for (let i = sectionEnd - 1; i > headingIdx; i--) {
    if (lines[i].trimEnd() === target) {
      lines.splice(i, 1);
      return { text: lines.join(eol), changed: true };
    }
  }
  return unchanged;
}
