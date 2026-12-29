// A task moved from one list to another (scheduled, back to the Inbox, into
// the Recycle Bin, out of it) needs a stamp newer than the copy it leaves
// behind. The vault still holds that copy when the next sync runs, two lists
// then hold one id, and the newer stamp keeps it (reconcileCrossList); on a tie
// the bin wins, then the timeline. The save pass does not help: a row new to a
// list that already has a `lastModified` keeps it (utils/stampTimestamps.js),
// since that is also how a row pulled from another device looks.

const time = (v) => Date.parse(v ?? '') || 0;

/** A stamp of now, or just after the newest one any of these copies carries. */
export function stampAfter(copies, nowMs = Date.now()) {
  const newest = Math.max(0, ...[copies].flat().flatMap((t) => [time(t?.lastModified), time(t?.deletedAt)]));
  return new Date(Math.max(nowMs, newest + 1000)).toISOString();
}

const LISTS = ['tasks', 'unscheduledTasks', 'recurringTasks', 'recycleBin'];

/**
 * An undo snapshot, with every row it takes back out of another list stamped
 * past the copy there now. It held the stamp from before the step, so after
 * Cmd+Z on a delete the bin's copy was the newer one, and a few seconds later
 * the sync put the task back in the bin by itself (#2668).
 *
 * Only those rows: one that stays in its list is stamped by the save pass if it
 * changed, and a stamp on one that did not would outrank another device's edit.
 */
export function restampMovedRows(snapshot, current, nowMs = Date.now()) {
  const out = { ...snapshot };
  for (const list of LISTS) {
    if (!Array.isArray(snapshot[list])) continue;
    const here = new Set((current[list] || []).map((t) => String(t.id)));
    const elsewhere = new Map(LISTS.filter((k) => k !== list).flatMap((k) => (current[k] || []).map((t) => [String(t.id), t])));
    out[list] = snapshot[list].map((t) => {
      const other = here.has(String(t.id)) ? null : elsewhere.get(String(t.id));
      if (!other) return t;
      // Never `deletedAt`: a logged miss knows its bin entry by it, and an
      // entry's cancelled line is marked with it (missedLog/core.js).
      return { ...t, lastModified: stampAfter([t, other], nowMs) };
    });
  }
  return out;
}
