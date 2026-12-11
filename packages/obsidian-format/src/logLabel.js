// The label and tags of a log line (the completion log and the missed log).
// Internal to the package: index.js does not re-export it.

// Mirrors extractTags in src/utils/taskUtils.js (the app-side source of
// truth for what counts as an inline tag): letters/digits/_/-// after a
// leading letter, and never inside a web address, so …/guide#setup keeps its
// fragment and does not become a vault tag. The address alternative matches
// first and is left in place. Kept in sync BY HAND — the package cannot
// import from the app. Case is preserved here (display), where the app util
// lowercases (filter keys).
const TAG_OR_ADDRESS = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)|#(\p{L}[\p{L}\p{N}_/-]*)/gu;

/** Any run of line breaks, and the blanks around it, becomes one space. */
export function flattenLine(text) {
  return String(text ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/**
 * Split a task title into the label a log line shows and the inline tags it
 * re-renders after its fields. A tags-only title keeps its tags as the label,
 * and says so (`tagsOnly`): the completion log then writes them twice, as it
 * always has, and the missed log once.
 */
export function splitLogTitle(title) {
  const rawTitle = flattenLine(title);
  const tags = [...rawTitle.matchAll(TAG_OR_ADDRESS)].filter((m) => m[1] === undefined).map((m) => m[0]);
  let label = rawTitle.replace(TAG_OR_ADDRESS, (all, address) => (address ? all : '')).replace(/\s{2,}/g, ' ').trim();
  const tagsOnly = !label;
  if (tagsOnly) label = rawTitle;
  return { label, tags, tagsOnly };
}
