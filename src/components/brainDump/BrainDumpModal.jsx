import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Brain, ChevronDown, ChevronRight, FileText, Loader, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';
import useBackClose from '../../hooks/useBackClose.js';
import { classifyBrainDumpError } from '../../hooks/useBrainDump.js';
import { measureInput } from '../../brainDump/limits.js';
import { APPLE_PROVIDER } from '../../appleIntelligence.js';
import { NANO_PROVIDER } from '../../geminiNano.js';
import { readDumpFile } from '../../brainDump/files.js';
import { reviewGroups, reviewReducer, selectForCommit, translationPayload } from '../../brainDump/reviewModel.js';
import { formatDeadlineDate } from '../../utils/taskUtils.js';
import { formatTaskDuration } from '../../utils/formatDuration.js';

// Brain dump (docs/brain-dump-spec.md): the input and the review, one dialog
// for the desktop's card and the phone's full-height sheet.
//
// Everything the user is looking at lives HERE, in component state: the
// pasted text, the proposal, their edits. Closing the dialog unmounts it and
// that is the only copy gone; nothing of it is stored anywhere (D1). The
// review's rules are the pure reducer in brainDump/reviewModel.js; the calls
// and Create are the hook's (hooks/useBrainDump.js).

/** The mount point: nothing until the dialog is open, a fresh one each time. */
export default function BrainDumpModal() {
  const { brainDump } = useFeaturesCtx();
  if (!brainDump?.open) return null;
  return <BrainDumpDialog brainDump={brainDump} />;
}

const destValue = (dest) => (dest.kind === 'inbox' ? 'inbox' : dest.kind === 'project' ? `project:${dest.id}` : `new:${dest.key}`);
const destFromValue = (value) => {
  if (value.startsWith('project:')) return { kind: 'project', id: value.slice('project:'.length) };
  if (value.startsWith('new:')) return { kind: 'new', key: value.slice('new:'.length) };
  return { kind: 'inbox' };
};
const goalValue = (goal) => (!goal ? 'none' : goal.kind === 'goal' ? `goal:${goal.id}` : `new:${goal.key}`);
const goalFromValue = (value) => {
  if (value.startsWith('goal:')) return { kind: 'goal', id: value.slice('goal:'.length) };
  if (value.startsWith('new:')) return { kind: 'new', key: value.slice('new:'.length) };
  return null;
};

/** A language tag as a name in the app's language ("English", "Deutsch"), else the tag. */
function languageName(tag, appLanguage) {
  try { return new Intl.DisplayNames([appLanguage], { type: 'language' }).of(tag) || tag; } catch { return tag; }
}

// Why a file was not added (brainDump/files.js), as the string that says so.
const FILE_REFUSALS = { type: 'brainDump.fileRefused', size: 'brainDump.fileTooLarge', empty: 'brainDump.fileEmpty' };

function BrainDumpDialog({ brainDump }) {
  const { t, i18n } = useTranslation();
  const {
    darkMode, cardBg, borderClass, textPrimary, textSecondary, hoverBg, isMobile, openSettings, showSettings,
  } = useDayPlannerCtx();
  const appLanguage = i18n.resolvedLanguage || i18n.language || 'en';

  const [text, setText] = useState(() => brainDump.seedText || '');
  const [stage, setStage] = useState('input'); // 'input' | 'analysing' | 'review'
  const [error, setError] = useState(null); // { kind, message? }
  const [empty, setEmpty] = useState(false); // a valid reply that held nothing
  const [fileNote, setFileNote] = useState('');
  const [review, dispatch] = useReducer((state, action) => (action.type === 'load' ? action.review : reviewReducer(state, action)), null);
  const [confirm, setConfirm] = useState(null); // 'close' | 'reanalyse'
  const [elapsed, setElapsed] = useState(0);
  // Which part of the text is being read, where the provider is asked in
  // parts (brainDump/parts.js): { part, parts }, or null for one call.
  const [progress, setProgress] = useState(null);
  const [translating, setTranslating] = useState(false);
  const [translateFailed, setTranslateFailed] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const abortRef = useRef(null);
  const fileInputRef = useRef(null);

  const measure = useMemo(() => measureInput(text, brainDump.provider), [text, brainDump.provider]);
  const selection = useMemo(() => (review ? selectForCommit(review) : null), [review]);
  const groups = useMemo(() => (review ? reviewGroups(review) : null), [review]);
  const hasContent = !!text.trim() || !!review;

  // An analysis or a translation still in flight when the dialog goes away
  // is cancelled with it.
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (stage !== 'analysing') return undefined;
    const started = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [stage]);

  const cancelAnalysis = useCallback(() => {
    abortRef.current?.abort();
    setStage('input');
  }, []);

  // Closing with a proposal on screen asks first: the review is work the
  // user has done. An analysis in flight is cancelled, not closed over.
  const requestClose = useCallback(() => {
    if (confirm) { setConfirm(null); return; }
    if (stage === 'analysing') { cancelAnalysis(); return; }
    if (review) { setConfirm('close'); return; }
    brainDump.close();
  }, [confirm, stage, review, cancelAnalysis, brainDump]);

  // Escape, ahead of the app's own handlers. Settings can sit over this
  // dialog on desktop (the model link opens it); the key is Settings' then.
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape' || showSettings) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      requestClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [requestClose, showSettings]);
  useBackClose({ open: isMobile, key: 'brainDump', onClose: requestClose, coveredBy: null });

  const analyse = async () => {
    setConfirm(null);
    setError(null);
    setEmpty(false);
    setTranslateFailed(false);
    const controller = new AbortController();
    abortRef.current = controller;
    setProgress(null);
    setStage('analysing');
    try {
      const next = await brainDump.analyse(text, {
        signal: controller.signal,
        onProgress: (at) => { if (!controller.signal.aborted) setProgress(at); },
      });
      if (controller.signal.aborted) return;
      if (!next.tasks.length && !next.projects.length && !next.goals.length) {
        dispatch({ type: 'load', review: null });
        setEmpty(true);
        setStage('input');
        return;
      }
      dispatch({ type: 'load', review: next });
      setExpanded(new Set());
      setStage('review');
    } catch (err) {
      if (controller.signal.aborted) return;
      const failure = classifyBrainDumpError(err);
      if (failure.kind !== 'aborted') setError(failure);
      setStage('input');
    }
  };

  const onAnalyse = () => {
    if (!text.trim() || measure.over) return;
    if (review) { setConfirm('reanalyse'); return; }
    analyse();
  };

  const translate = async () => {
    setTranslateFailed(false);
    setTranslating(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const titles = await brainDump.translate(translationPayload(review), { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (titles) dispatch({ type: 'translation/apply', titles });
      else setTranslateFailed(true);
    } catch (err) {
      if (!controller.signal.aborted && classifyBrainDumpError(err).kind !== 'aborted') setTranslateFailed(true);
    } finally {
      setTranslating(false);
    }
  };

  const onCreate = () => {
    const result = brainDump.create(review);
    if (result.ok) { brainDump.close(); return; }
    if (result.refusals?.length) dispatch({ type: 'refused', refusals: result.refusals });
  };

  const addFile = async (file) => {
    setFileNote('');
    if (!file) return;
    const result = await readDumpFile(file).catch(() => ({ refused: 'empty' }));
    if (result.refused) { setFileNote(t(FILE_REFUSALS[result.refused])); return; }
    const content = result.text;
    setText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${content}` : content));
  };

  // The model's own setting: on desktop Settings opens over this dialog and
  // the text is still here on the way back. The phone's Settings is a tab
  // this sheet would cover, so there the link is offered only while leaving
  // loses nothing.
  const canChangeModel = !isMobile || !hasContent;
  const changeModel = () => {
    if (isMobile) brainDump.close();
    openSettings('ai', 'ai');
  };
  const modelLink = (label) => (canChangeModel ? (
    <button type="button" data-brain-dump-model-link onClick={changeModel} className="text-purple-500 hover:text-purple-400 underline">
      {label}
    </button>
  ) : null);

  const fieldClass = `border ${borderClass} rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 ${darkMode ? 'bg-gray-700 text-white' : 'bg-white text-stone-900'}`;
  const subtle = darkMode ? 'bg-gray-700/60' : 'bg-stone-100';
  const chipClass = `inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full ${darkMode ? 'bg-gray-700 text-gray-300' : 'bg-stone-200 text-stone-600'}`;
  const secondaryButton = `px-3 py-2 rounded-lg text-sm ${darkMode ? 'bg-gray-700 hover:bg-gray-600' : 'bg-stone-200 hover:bg-stone-300'} ${textPrimary}`;
  const primaryButton = 'px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 text-sm disabled:opacity-50';
  const priorityLabels = [null, t('task.lowPriority'), t('task.mediumPriority'), t('task.highPriority')];

  const taskRow = (task, { held = false } = {}) => {
    const reason = !task.verified ? t('brainDump.reasonUnverified')
      : task.duplicate ? t('brainDump.reasonDuplicate')
      : task.sure === false ? t('brainDump.reasonUnsure')
      : null;
    const isOpen = expanded.has(task.key);
    // Beside the title where there is room; under it on a phone, where a
    // picker beside it would cut the title off.
    const destination = brainDump.structure && (
      <select
        data-brain-dump-dest
        value={destValue(task.dest)}
        onChange={(e) => dispatch({ type: 'task/dest', key: task.key, dest: destFromValue(e.target.value) })}
        aria-label={t('brainDump.destLabel')}
        className={`${fieldClass} text-xs px-1.5 py-1 ${isMobile ? 'mt-1.5 w-full' : 'max-w-[9rem] shrink-0'}`}
      >
        <option value="inbox">{t('brainDump.groupInbox')}</option>
        {review.projects.map((p) => <option key={p.key} value={`new:${p.key}`}>{p.title} ({t('brainDump.badgeNew')})</option>)}
        {brainDump.projectOptions.map((p) => <option key={p.id} value={`project:${p.id}`}>{p.title}</option>)}
      </select>
    );
    return (
      <li key={task.key} data-brain-dump-task={task.key} className={`rounded-lg px-2 py-1.5 ${subtle} ${held ? 'opacity-60' : ''}`}>
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            data-brain-dump-tick
            checked={task.ticked}
            onChange={() => dispatch({ type: 'task/toggle', key: task.key })}
            aria-label={t('brainDump.include')}
            className="mt-1.5 accent-purple-600 shrink-0"
          />
          <div className="flex-1 min-w-0">
            <input
              type="text"
              data-brain-dump-title
              value={task.title}
              onChange={(e) => dispatch({ type: 'task/title', key: task.key, title: e.target.value })}
              aria-label={t('brainDump.titleLabel')}
              className={`w-full bg-transparent text-sm ${textPrimary} focus:outline-none focus:ring-1 focus:ring-purple-500 rounded px-1`}
            />
            <div className="flex flex-wrap items-center gap-1 mt-1 px-1">
              {task.deadline && (
                <span className={chipClass}>
                  {t('brainDump.due', { date: formatDeadlineDate(task.deadline) })}
                  <button type="button" data-brain-dump-drop-deadline onClick={() => dispatch({ type: 'task/dropDeadline', key: task.key })} aria-label={t('brainDump.removeDeadline')}>
                    <X size={11} />
                  </button>
                </span>
              )}
              {task.duration && <span className={chipClass}>{formatTaskDuration(task.duration, t)}</span>}
              {task.priority > 0 && <span className={chipClass}>{priorityLabels[task.priority]}</span>}
              {task.tags.map((tag) => (
                <span key={tag} className={chipClass}>
                  #{tag}
                  <button type="button" data-brain-dump-drop-tag={tag} onClick={() => dispatch({ type: 'task/dropTag', key: task.key, tag })} aria-label={t('brainDump.removeTag', { tag })}>
                    <X size={11} />
                  </button>
                </span>
              ))}
              {reason && <span data-brain-dump-reason className="text-[11px] text-amber-500">{reason}</span>}
              <button
                type="button"
                onClick={() => setExpanded((prev) => { const next = new Set(prev); if (next.has(task.key)) next.delete(task.key); else next.add(task.key); return next; })}
                aria-expanded={isOpen}
                className={`inline-flex items-center gap-0.5 text-[11px] ${textSecondary}`}
              >
                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                {t('brainDump.source')}
              </button>
            </div>
            {isOpen && (
              <div className={`mt-1 px-1 text-xs ${textSecondary} space-y-1`}>
                {task.quote && <p className="italic break-words">“{task.quote}”</p>}
                {/* Not twice: a task's quote can be its notes (proposal.js, taskEvidence). */}
                {task.notes && task.notes !== task.quote && <p className="break-words whitespace-pre-wrap">{task.notes}</p>}
              </div>
            )}
            {isMobile && destination}
          </div>
          {!isMobile && destination}
        </div>
      </li>
    );
  };

  const newBadge = <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-purple-600 text-white">{t('brainDump.badgeNew')}</span>;
  const groupHeading = (label, extra = null) => (
    <div className={`flex items-center gap-2 text-xs font-semibold ${textSecondary} mb-1`}>
      <span className="truncate">{label}</span>
      {extra}
    </div>
  );
  const goalTitle = (id) => brainDump.goalOptions.find((g) => String(g.id) === String(id))?.title;

  const body = () => {
    if (stage === 'analysing') {
      return (
        <div data-brain-dump-stage="analysing" className="flex flex-col items-center justify-center gap-3 py-16">
          <Loader size={28} className="animate-spin text-purple-400" />
          <p className={`text-sm ${textPrimary}`}>{t('brainDump.analysing')}</p>
          {/* Figures only, so there is nothing to translate. */}
          {progress && <p data-brain-dump-progress className={`text-xs ${textSecondary}`}>{progress.part} / {progress.parts}</p>}
          <p className={`text-xs ${textSecondary}`}>{t('brainDump.elapsed', { seconds: elapsed })}</p>
          <button type="button" onClick={cancelAnalysis} className={secondaryButton}>{t('common.cancel')}</button>
        </div>
      );
    }

    if (stage === 'review' && review) {
      const from = languageName(review.language, appLanguage);
      return (
        <div data-brain-dump-stage="review" className="space-y-4">
          {review.translation.status === 'ask' && (
            <div data-brain-dump-translate-ask className={`rounded-lg p-3 text-sm ${subtle} ${textPrimary} flex flex-wrap items-center gap-2`}>
              <span className="flex-1 min-w-[12rem]">{t('brainDump.translateAsk', { from, to: languageName(appLanguage, appLanguage) })}</span>
              {translating ? (
                <span className={`inline-flex items-center gap-1.5 text-xs ${textSecondary}`}><Loader size={12} className="animate-spin" />{t('brainDump.translating')}</span>
              ) : (
                <>
                  <button type="button" data-brain-dump-translate onClick={translate} className={primaryButton}>{t('brainDump.translate')}</button>
                  <button type="button" data-brain-dump-keep-language onClick={() => dispatch({ type: 'translation/keep' })} className={secondaryButton}>{t('brainDump.keepLanguage')}</button>
                </>
              )}
              {translateFailed && <p className="w-full text-xs text-amber-500">{t('brainDump.translateFailed')}</p>}
            </div>
          )}
          {review.translation.status === 'translated' && (
            <div className={`rounded-lg p-3 text-sm ${subtle} ${textPrimary} flex flex-wrap items-center gap-2`}>
              <span className="flex-1">{t('brainDump.translated', { from })}</span>
              <button
                type="button"
                data-brain-dump-show-original
                onClick={() => dispatch({ type: 'translation/show', showing: review.translation.showing === 'translated' ? 'original' : 'translated' })}
                className={secondaryButton}
              >
                {review.translation.showing === 'translated' ? t('brainDump.showOriginal') : t('brainDump.showTranslation')}
              </button>
            </div>
          )}
          {review.refusal && <p data-brain-dump-refusal className="text-sm text-amber-500">{t('brainDump.refused')}</p>}
          {/* Parts of the text the model could not take (brainDump/parts.js), by their first words. */}
          {review.notices.unread?.length > 0 && (
            <div data-brain-dump-unread className="text-sm text-amber-500">
              <p>{t('brainDump.noticeUnread', { n: review.notices.unread.length })}</p>
              <ul className="list-disc pl-5">
                {review.notices.unread.map((start, i) => <li key={i}>{start}</li>)}
              </ul>
            </div>
          )}
          {review.notices.droppedTasks + review.notices.droppedProjects + review.notices.droppedGoals > 0 && (
            <p className={`text-xs ${textSecondary}`}>
              {t('brainDump.noticeDropped', { n: review.notices.droppedTasks + review.notices.droppedProjects + review.notices.droppedGoals })}
            </p>
          )}

          {review.goals.length > 0 && (
            <section data-brain-dump-group="goals">
              {groupHeading(t('brainDump.newGoals'))}
              <ul className="space-y-1">
                {review.goals.map((goal) => (
                  <li key={goal.key} data-brain-dump-goal={goal.key} className={`rounded-lg px-2 py-1.5 ${subtle} flex items-center gap-2`}>
                    <input type="checkbox" checked={goal.ticked} onChange={() => dispatch({ type: 'goal/toggle', key: goal.key })} aria-label={t('brainDump.include')} className="accent-purple-600 shrink-0" />
                    <input
                      type="text"
                      value={goal.title}
                      onChange={(e) => dispatch({ type: 'goal/title', key: goal.key, title: e.target.value })}
                      aria-label={t('brainDump.titleLabel')}
                      className={`flex-1 min-w-0 bg-transparent text-sm font-medium ${textPrimary} focus:outline-none focus:ring-1 focus:ring-purple-500 rounded px-1`}
                    />
                    {goal.targetDate && <span className={chipClass}>{formatDeadlineDate(goal.targetDate)}</span>}
                    {!goal.verified && <span className="text-[11px] text-amber-500">{t('brainDump.reasonUnverified')}</span>}
                    {newBadge}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {groups.inbox.length > 0 && (
            <section data-brain-dump-group="inbox">
              {groupHeading(t('brainDump.groupInbox'))}
              <ul className="space-y-1">{groups.inbox.map((task) => taskRow(task))}</ul>
            </section>
          )}

          {groups.existing.map((group) => {
            const project = brainDump.projectOptions.find((p) => String(p.id) === String(group.id));
            const goal = project?.goalId ? goalTitle(project.goalId) : null;
            return (
              <section key={group.id} data-brain-dump-group={`project:${group.id}`}>
                {groupHeading(goal ? `${project?.title ?? ''} · ${goal}` : (project?.title ?? ''))}
                <ul className="space-y-1">{group.tasks.map((task) => taskRow(task))}</ul>
              </section>
            );
          })}

          {groups.created.map(({ project, tasks }) => (
            <section key={project.key} data-brain-dump-group={`new:${project.key}`}>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <input type="checkbox" data-brain-dump-project-tick checked={project.ticked} onChange={() => dispatch({ type: 'project/toggle', key: project.key })} aria-label={t('brainDump.include')} className="accent-purple-600 shrink-0" />
                <input
                  type="text"
                  value={project.title}
                  onChange={(e) => dispatch({ type: 'project/title', key: project.key, title: e.target.value })}
                  aria-label={t('brainDump.titleLabel')}
                  className={`flex-1 min-w-[8rem] bg-transparent text-sm font-semibold ${textPrimary} focus:outline-none focus:ring-1 focus:ring-purple-500 rounded px-1`}
                />
                {newBadge}
                <select
                  data-brain-dump-project-goal
                  value={goalValue(project.goal)}
                  onChange={(e) => dispatch({ type: 'project/goal', key: project.key, goal: goalFromValue(e.target.value) })}
                  aria-label={t('brainDump.goalLabel')}
                  className={`${fieldClass} text-xs px-1.5 py-1 max-w-[10rem]`}
                >
                  <option value="none">{t('brainDump.noGoal')}</option>
                  {review.goals.map((g) => <option key={g.key} value={`new:${g.key}`}>{g.title} ({t('brainDump.badgeNew')})</option>)}
                  {brainDump.goalOptions.map((g) => <option key={g.id} value={`goal:${g.id}`}>{g.title}</option>)}
                </select>
                {tasks.length > 0 && (
                  <button type="button" data-brain-dump-to-inbox onClick={() => dispatch({ type: 'project/toInbox', key: project.key })} className={`text-xs underline ${textSecondary}`}>
                    {t('brainDump.keepInInbox')}
                  </button>
                )}
              </div>
              <ul className="space-y-1 ml-5">{tasks.map((task) => taskRow(task, { held: !project.ticked }))}</ul>
            </section>
          ))}
        </div>
      );
    }

    const percent = Math.round(measure.ratio * 100);
    return (
      <div
        data-brain-dump-stage="input"
        className="space-y-3"
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={(e) => { e.preventDefault(); addFile(e.dataTransfer?.files?.[0]); }}
      >
        <p className={`text-sm ${textSecondary}`}>{t('brainDump.intro')}</p>
        <textarea
          data-brain-dump-text
          autoFocus
          value={text}
          onChange={(e) => { setText(e.target.value); setEmpty(false); }}
          placeholder={t('brainDump.placeholder')}
          rows={isMobile ? 10 : 12}
          className={`w-full px-3 py-2 text-sm ${fieldClass} resize-y`}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => fileInputRef.current?.click()} className={`inline-flex items-center gap-1.5 text-xs ${textSecondary} underline`}>
            <FileText size={12} /> {t('brainDump.addFile')}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            data-brain-dump-file
            accept=".txt,.md,.markdown,.eml,text/plain,text/markdown,message/rfc822"
            className="hidden"
            onChange={(e) => { addFile(e.target.files?.[0]); e.target.value = ''; }}
          />
          {!isMobile && <span className={`text-xs ${textSecondary}`}>{t('brainDump.dropHint')}</span>}
          {fileNote && <span data-brain-dump-file-note className="text-xs text-amber-500">{fileNote}</span>}
        </div>

        {/* The size meter: against the cap in estimated tokens, so it reads
            the same for English and for Japanese. */}
        <div>
          <div className={`h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-gray-700' : 'bg-stone-200'}`}>
            <div className={`h-full ${measure.over ? 'bg-red-500' : 'bg-purple-500'}`} style={{ width: `${Math.min(100, percent)}%` }} />
          </div>
          <p data-brain-dump-meter className={`text-xs mt-1 ${measure.over ? 'text-red-500' : textSecondary}`}>
            {measure.over
              ? t('brainDump.overLimit', { percent: Math.max(1, Math.ceil((1 - 1 / measure.ratio) * 100)) })
              : t('brainDump.meter', { percent })}
          </p>
        </div>

        <div className={`text-xs ${textSecondary} space-y-0.5`}>
          <p data-brain-dump-model>
            {t('brainDump.modelLine', { model: brainDump.model })}
            {' '}{modelLink(t('brainDump.changeModel'))}
          </p>
          {brainDump.light && <p className="text-amber-500">{t('brainDump.lightModel')}</p>}
          <p>
            {brainDump.provider === 'ollama'
              ? t('brainDump.privacyOllama', { url: brainDump.baseUrl || 'http://localhost:11434' })
              : brainDump.provider === APPLE_PROVIDER
                ? t('brainDump.privacyApple')
                : brainDump.provider === NANO_PROVIDER
                  ? t('brainDump.privacyNano')
                  : t('brainDump.privacy', { provider: brainDump.providerLabel })}
          </p>
        </div>

        {empty && <p data-brain-dump-empty className={`text-sm ${textPrimary}`}>{t('brainDump.nothingFound')}</p>}
        {error && (
          <div data-brain-dump-error={error.kind} className="text-sm text-red-500 space-y-1">
            <p>
              {error.kind === 'truncated' ? t('brainDump.errorTruncated')
                : error.kind === 'shape' ? t('brainDump.errorShape')
                : error.message}
            </p>
            {error.kind !== 'provider' && (
              <p className={`text-xs ${textSecondary}`}>
                {t('brainDump.errorModel', { model: brainDump.model })}
                {' '}{modelLink(t('brainDump.chooseModel'))}
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  const footer = () => {
    if (stage === 'analysing') return null;
    if (confirm) {
      return (
        <div data-brain-dump-confirm={confirm} className="flex flex-wrap items-center gap-2 justify-end">
          <span className={`flex-1 text-sm ${textPrimary}`}>
            {confirm === 'close' ? t('brainDump.discardAsk') : t('brainDump.reanalyseAsk')}
          </span>
          <button type="button" onClick={() => setConfirm(null)} className={secondaryButton}>{t('brainDump.keepReviewing')}</button>
          {confirm === 'close'
            ? <button type="button" data-brain-dump-discard onClick={() => brainDump.close()} className={primaryButton}>{t('brainDump.discard')}</button>
            : <button type="button" data-brain-dump-reanalyse onClick={analyse} className={primaryButton}>{t('brainDump.analyseAgain')}</button>}
        </div>
      );
    }
    if (stage === 'review' && selection) {
      const { counts } = selection;
      const parts = [
        counts.goals ? t('brainDump.countGoals', { n: counts.goals }) : null,
        counts.projects ? t('brainDump.countProjects', { n: counts.projects }) : null,
        t('brainDump.countTasks', { n: counts.tasks }),
      ].filter(Boolean);
      return (
        <div className="flex flex-wrap items-center gap-2 justify-end">
          <span data-brain-dump-count className={`flex-1 text-xs ${textSecondary}`}>{parts.join(' · ')}</span>
          <button type="button" data-brain-dump-back onClick={() => setStage('input')} className={secondaryButton}>{t('common.back')}</button>
          <button
            type="button"
            data-brain-dump-create
            onClick={onCreate}
            disabled={!counts.goals && !counts.projects && !counts.tasks}
            className={primaryButton}
          >
            {t('brainDump.create')}
          </button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-2 justify-end">
        {review && <button type="button" data-brain-dump-to-review onClick={() => setStage('review')} className={secondaryButton}>{t('brainDump.backToReview')}</button>}
        <button type="button" onClick={requestClose} className={secondaryButton}>{t('common.cancel')}</button>
        <button type="button" data-brain-dump-analyse onClick={onAnalyse} disabled={!text.trim() || measure.over} className={primaryButton}>
          {t('brainDump.analyse')}
        </button>
      </div>
    );
  };

  return (
    <div
      data-brain-dump-dialog
      // z-50 on desktop, level with Settings (mounted after this, so it opens
      // over it); the phone's sheet covers the tab bar and the GLANCE buttons.
      className={`fixed inset-0 flex ${isMobile ? 'z-[70] items-stretch' : 'z-50 items-center justify-center bg-black/60'}`}
      // A stray click outside must not cost a long paste: the backdrop
      // closes only while there is nothing to lose.
      onClick={() => { if (!hasContent && stage === 'input') brainDump.close(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('brainDump.title')}
        className={`${cardBg} flex flex-col ${isMobile
          ? 'w-full h-full'
          : `rounded-xl shadow-2xl ${borderClass} border w-full max-w-2xl mx-4 max-h-[85vh]`}`}
        style={isMobile ? { paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <h3 className={`text-lg font-semibold ${textPrimary} flex items-center gap-2`}>
            <Brain size={20} className="text-purple-400" />
            {t('brainDump.title')}
          </h3>
          <button type="button" data-brain-dump-close onClick={requestClose} className={`p-1 rounded-lg ${hoverBg}`} aria-label={t('common.close')}>
            <X size={18} className={textSecondary} />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-3">{body()}</div>
        {stage !== 'analysing' && <div className={`px-5 py-3 border-t ${borderClass}`}>{footer()}</div>}
      </div>
    </div>
  );
}
