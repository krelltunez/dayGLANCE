// The undo step for a line removed from Aspire's notebook (#1686).
//
// A removal keeps a tombstone with no text, so the step holds the row as it
// was and puts it back under its own id (a goal that named the wish names it
// again). It is an action step on the app's one undo stack (hooks/useUndo.js),
// with a redo: nothing here makes an id that cannot return.

const TITLE_MAX = 40;

/** A line's text as the toast says it: whole when short, cut when long. */
export function wishToastTitle(text) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > TITLE_MAX ? `${clean.slice(0, TITLE_MAX - 1).trimEnd()}…` : clean;
}

/**
 * @param {object} args
 * @param {object} args.row            the row as it was before it was removed
 * @param {() => object} args.readMap  the notebook's map, as it is when the step runs
 * @param {(row: object) => void} args.restoreWish
 * @param {(id: string, opts: {quiet: boolean}) => void} args.removeWish
 * @param {(key: string, params?: object) => string} args.t
 * @returns {{ action: { undo: Function, redo: Function }, said: string }}
 */
export function wishRemovalStep({ row, readMap, restoreWish, removeWish, t }) {
  const held = () => readMap()?.[row.id];
  return {
    said: t('undo.action.deleted', { title: wishToastTitle(row.text) }),
    action: {
      // Only over the tombstone this removal left: a line written again
      // under the id meanwhile is not this step's to replace.
      undo: async () => {
        const now = held();
        if (now && !now.deleted) return { ok: false };
        restoreWish(row);
        return { ok: true };
      },
      redo: async () => {
        const now = held();
        if (!now || now.deleted) return { ok: false };
        removeWish(row.id, { quiet: true });
        return { ok: true };
      },
    },
  };
}
