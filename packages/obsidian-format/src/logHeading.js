// Which line of a note is a log's heading (the completion log's and the
// missed log's, docs/missed-tasks-log.md).
//
// A heading is the same section to a reader whatever its letter case or
// spacing: `## Missed Tasks` in the user's template is the app's
// `## Missed tasks`. Matching it exactly started a second section at the end
// of the note. So the level has to be the same, and the text is compared
// with case folded and runs of white space made one. A heading that is not
// a markdown heading line (a setting without `#`) is matched exactly, as
// before.

const HEADING_LINE = /^(#{1,6})[ \t]+(.*?)[ \t]*$/;

function headingKey(line) {
  const m = typeof line === 'string' ? HEADING_LINE.exec(line) : null;
  if (!m) return null;
  const text = m[2].normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  return text ? `${m[1].length} ${text}` : null;
}

/**
 * The index of the first line in `lines` that is the log heading
 * `heading`, or -1.
 * @param {string[]} lines
 * @param {string} heading
 * @returns {number}
 */
export function findLogHeadingIndex(lines, heading) {
  const want = typeof heading === 'string' ? heading.trim() : '';
  if (!want) return -1;
  const key = headingKey(want);
  if (!key) return lines.findIndex((l) => l === want);
  return lines.findIndex((l) => headingKey(l) === key);
}

/**
 * The log heading as `text` already writes it (trimmed), or null when the
 * note has no such heading. A device that sends a line for another copy of
 * the note to apply sends the heading in this spelling, so an applier that
 * matches headings exactly (an older plugin build) still finds the section.
 * @param {string|null|undefined} text
 * @param {string} heading
 * @returns {string|null}
 */
export function logHeadingAsWritten(text, heading) {
  if (typeof text !== 'string' || !text) return null;
  const lines = text.split(/\r?\n/);
  const idx = findLogHeadingIndex(lines, heading);
  return idx === -1 ? null : lines[idx].trim();
}
