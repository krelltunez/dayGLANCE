import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Compass, Flag, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { autoSizeTextarea } from '../utils/autoSizeTextarea.js';
import { goalCountsByWish } from '../utils/goalWish.js';

/**
 * Aspire's notebook (#1686): wishes on one page, mottos on the other. Behind
 * the Experimental "Aspire" switch, opened from the Goals & Projects space's
 * FAB stack. Escape is owned by GoalDashboard's chain; the backdrop and X
 * close it.
 *
 * It is a notebook, not a form: a line is free text, there is nothing to
 * complete, and blank ruled lines are paper rather than an empty state. A
 * line is saved when it is left; emptied, it is removed. The rows and every
 * write are useWishes' (hooks/useWishes.js), the slice's only writer.
 *
 * A wish shows how many goals answer it (utils/goalWish.js) and can start a
 * new one: `onAddGoal(wishId)` closes the notebook on the goal form with that
 * wish chosen. The wish stays a wish either way; nothing here marks it done.
 * The count wears the Goals tab's flag: the target is Focus Mode's.
 *
 * A written line starts with a mark in the margin and its text hangs from
 * it, so a wish that wraps onto three ruled lines reads as one wish, not three.
 */

// The ruled lines a page shows at least, written or not; a desktop's page
// has room for more.
export const NOTEBOOK_MIN_LINES = 8;
export const NOTEBOOK_DESKTOP_MORE_LINES = 4;
const LINE_PX = 36;
// The margin a line's text hangs in, and the mark a written line starts with.
const MARGIN_PX = 22;
const MARK_PX = 6;

// The room a line keeps for what stands at its right end, so the text never
// runs under it: a button is 22px, the count up to 40 with two digits. No more than is
// drawn: on a phone a reserve for controls that are not there wraps a wish.
const BUTTON_PX = 22;
const COUNT_PX = 40;
const actionsWidth = (goals, onRemove) => 4
  + (onRemove ? BUTTON_PX : 0)
  + (goals?.onAdd ? BUTTON_PX : 0)
  + (goals && goals.count > 0 ? COUNT_PX : 0);

/**
 * One ruled line. `value` is the saved text ('' for the blank line a new row
 * is written on); `onCommit` gets the text when the line is left or Enter is
 * pressed, and only when it differs.
 */
function NotebookLine({ value, onCommit, onRemove, placeholder, label, removeLabel, keepFocus, colors, testId, goals = null }) {
  const [draft, setDraft] = useState(value);
  const ref = useRef(null);
  // What an unmount has to save: Escape closes the notebook without a blur.
  const pending = useRef({ draft: value, value, onCommit });
  pending.current = { draft, value, onCommit };

  // A pulled edit replaces the text, unless this line is being written.
  useEffect(() => {
    if (document.activeElement !== ref.current) setDraft(value);
  }, [value]);
  useLayoutEffect(() => { autoSizeTextarea(ref.current, 0); }, [draft]);
  useEffect(() => () => {
    const p = pending.current;
    if (p.draft.trim() !== p.value) p.onCommit(p.draft);
  }, []);

  const commit = () => {
    if (draft.trim() === value) { setDraft(value); return; }
    onCommit(draft);
    // The blank line starts again for the next row; a written line shows
    // what was saved once the row comes back through state.
    if (value === '') setDraft('');
  };

  return (
    <div className="group relative flex items-start" style={{ minHeight: LINE_PX }} data-notebook-line={testId}>
      {value !== '' && (
        <span
          aria-hidden="true"
          data-notebook-mark
          className={`absolute rounded-full ${colors.mark}`}
          style={{ left: 6, top: (LINE_PX - MARK_PX) / 2, width: MARK_PX, height: MARK_PX }}
        />
      )}
      <textarea
        ref={ref}
        rows={1}
        value={draft}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent?.isComposing) return;
          e.preventDefault();
          if (keepFocus) commit(); else e.currentTarget.blur();
        }}
        className={`font-brand flex-1 min-w-0 resize-none bg-transparent outline-none text-[17px] rounded-sm focus-visible:ring-2 focus-visible:ring-amber-500/60 ${colors.text} ${colors.placeholder}`}
        style={{ lineHeight: `${LINE_PX}px`, paddingLeft: MARGIN_PX, paddingRight: actionsWidth(goals, onRemove) }}
      />
      {(onRemove || goals) && (
        <div className="absolute right-0 top-1.5 flex items-center gap-0.5" data-notebook-line-actions>
          {goals && goals.count > 0 && (
            <span
              className={`flex items-center gap-1 px-1 text-xs font-medium tabular-nums ${colors.count}`}
              aria-label={goals.countLabel}
              title={goals.countLabel}
              data-wish-goal-count={goals.count}
            >
              <Flag size={12} aria-hidden="true" />
              {goals.count}
            </span>
          )}
          {goals?.onAdd && (
            <button
              type="button"
              onClick={goals.onAdd}
              aria-label={goals.addLabel}
              title={goals.addLabel}
              data-wish-add-goal
              className={`p-1 rounded opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 ${colors.remove}`}
            >
              <Plus size={14} />
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              aria-label={removeLabel}
              title={removeLabel}
              className={`p-1 rounded opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 ${colors.remove}`}
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function NotebookPage({ kind, title, rows, onAdd, onEdit, onRemove, placeholder, newLabel, lineLabel, removeLabel, colors, goalsFor }) {
  // Blank ruled lines under the writing, so a short page still reads as paper.
  const spare = Math.max(0, NOTEBOOK_MIN_LINES - rows.length - 1);
  const ruled = {
    backgroundImage: `repeating-linear-gradient(transparent 0 ${LINE_PX - 1}px, ${colors.rule} ${LINE_PX - 1}px ${LINE_PX}px)`,
  };
  return (
    <section className="flex-1 min-w-0 px-5 xl:px-7 pb-5" aria-labelledby={`aspire-${kind}`} data-notebook-page={kind}>
      <h3 id={`aspire-${kind}`} className={`font-brand font-bold text-xl ${colors.text}`} style={{ lineHeight: `${LINE_PX * 1.5}px` }}>{title}</h3>
      <div style={ruled}>
        {rows.map((row, i) => (
          <NotebookLine
            key={row.id}
            testId={row.id}
            value={row.text}
            label={lineLabel(i + 1)}
            removeLabel={removeLabel}
            onCommit={(text) => onEdit(row.id, text)}
            onRemove={() => onRemove(row.id)}
            goals={goalsFor ? goalsFor(row) : null}
            colors={colors}
          />
        ))}
        <NotebookLine
          testId="new"
          value=""
          placeholder={placeholder}
          label={newLabel}
          keepFocus
          onCommit={(text) => onAdd(kind, text)}
          colors={colors}
        />
        <div aria-hidden="true" style={{ height: spare * LINE_PX }} />
        <div aria-hidden="true" className="hidden sm:block" style={{ height: NOTEBOOK_DESKTOP_MORE_LINES * LINE_PX }} />
      </div>
    </section>
  );
}

export default function AspireModal({ onClose, onAddGoal, onOpenFan }) {
  const { darkMode, borderClass, textSecondary, hoverBg } = useDayPlannerCtx();
  const { wishes = [], mottos = [], addWish, editWish, removeWish, goals = [], isVisibleForUser, joboEnabled = false } = useFeaturesCtx();
  const { t } = useTranslation();
  const colors = darkMode
    ? { paper: 'bg-stone-900', text: 'text-stone-100', placeholder: 'placeholder:text-stone-400', rule: 'rgba(214, 211, 209, 0.16)', remove: 'text-stone-300 hover:bg-stone-700', count: 'text-stone-300', fold: 'border-stone-700', mark: 'bg-amber-400' }
    : { paper: 'bg-[#fffdf7]', text: 'text-stone-900', placeholder: 'placeholder:text-stone-500', rule: '#e9e3d2', remove: 'text-stone-600 hover:bg-stone-200', count: 'text-stone-600', fold: 'border-[#e9e3d2]', mark: 'bg-amber-500' };
  // The goals this user sees that answer each wish.
  const goalCounts = goalCountsByWish(isVisibleForUser ? goals.filter(isVisibleForUser) : goals);
  const goalsFor = (row) => ({
    count: goalCounts[row.id] || 0,
    countLabel: t('aspire.linkedGoals', { count: goalCounts[row.id] || 0 }),
    onAdd: onAddGoal ? () => onAddGoal(row.id) : null,
    addLabel: t('aspire.addGoalForWish'),
  });
  const page = { onAdd: addWish, onEdit: editWish, onRemove: removeWish, removeLabel: t('aspire.removeLine'), colors };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={onClose} data-aspire-modal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="aspire-title"
        onClick={e => e.stopPropagation()}
        className={`relative ${colors.paper} rounded-2xl shadow-2xl border ${borderClass} w-full max-w-3xl xl:max-w-4xl 2xl:max-w-5xl max-h-full flex flex-col overflow-hidden`}
      >
        <div className="flex items-start gap-3 px-5 pt-5 pb-3">
          <div className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center ${darkMode ? 'bg-amber-900/30 text-amber-300' : 'bg-amber-50 text-amber-600'}`}>
            <Compass size={20} />
          </div>
          <div className="flex-1 min-w-0">
            <h2 id="aspire-title" className={`text-lg font-semibold ${colors.text}`}>{t('aspire.title')}</h2>
            <p className={`text-sm ${textSecondary} leading-relaxed`}>{t('aspire.hint')}</p>
            {/* The way from the page to the fan: where the wishes lead, and with
                JOBO on where the time went. Offered, never asked. */}
            {onOpenFan && (
              <button
                type="button"
                onClick={onOpenFan}
                data-aspire-open-fan
                className={`mt-1.5 inline-flex items-center gap-1 text-sm font-medium text-left ${darkMode ? 'text-amber-300 hover:text-amber-200' : 'text-amber-700 hover:text-amber-800'}`}
              >
                {t(joboEnabled ? 'aspire.openFan' : 'aspire.openFanPlain')}
                <ArrowRight size={14} className="flex-shrink-0" aria-hidden="true" />
              </button>
            )}
          </div>
          <button type="button" onClick={onClose} className={`shrink-0 p-1.5 rounded-lg ${hoverBg}`} aria-label={t('common.close')}>
            <X size={16} className={textSecondary} />
          </button>
        </div>
        <div className={`flex flex-col sm:flex-row overflow-y-auto sm:divide-x ${darkMode ? 'divide-stone-700' : 'divide-[#e9e3d2]'}`}>
          <NotebookPage
            {...page}
            kind="wish"
            title={t('aspire.wishes')}
            rows={wishes}
            goalsFor={goalsFor}
            placeholder={t('aspire.wishPlaceholder')}
            newLabel={t('aspire.newWish')}
            lineLabel={(n) => t('aspire.wishLabel', { n })}
          />
          <NotebookPage
            {...page}
            kind="motto"
            title={t('aspire.mottos')}
            rows={mottos}
            placeholder={t('aspire.mottoPlaceholder')}
            newLabel={t('aspire.newMotto')}
            lineLabel={(n) => t('aspire.mottoLabel', { n })}
          />
        </div>
      </div>
    </div>
  );
}
