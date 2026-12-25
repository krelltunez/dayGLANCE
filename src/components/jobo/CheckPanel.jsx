import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { renderTitleWithoutTags } from '../../utils/textFormatting.jsx';
import { stripWikilinks } from '../../utils/taskUtils.js';
import { taskColorToHex } from '../../utils/colorUtils.js';
import { summaryRows, timingRows } from './ExecutionAxes.jsx';
import { buildCheckJournal, journalDate, journalMoment, journalPlanRange, journalRange } from './checkJournal.js';
import { CARRY_ACTION, checkEntryAction, nextStepSummary, notStartedTasks } from '../../jobo/carryForward.js';

const clock = value => value;
const progressText = (progress, t) => t(progress === 'completed' ? 'common.completed' : `jobo.view.progress.${progress}`);

const linkButton = 'inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 underline underline-offset-2 rounded focus-visible:ring-2 focus-visible:ring-blue-500';

const slotLabel = (slot, date, formatTime, language) => (slot.isAllDay ? journalDate(slot.date, language, date)
  : `${journalDate(slot.date, language, date)} ${formatTime(slot.startTime)}`);

const continueLabel = (slot, t, slotText) => (slot.isAllDay ? t('jobo.check.continueAllDay', { slot: slotText })
  : t('jobo.check.continue', { slot: slotText, minutes: slot.duration }));

// What an entry offers once read (docs/jobo-carry-forward.md), picked by
// carryForward.js from the task as it is now. The actions are the app's task
// actions, passed in as `carry`; this panel never writes a task or a Do.
function EntryCarry({ entry, date, today, carry, outcome, setOutcome, undoable, onUndo, formatTime, language, textSecondary }) {
  const { t } = useTranslation();
  const action = checkEntryAction(entry, { date, today });
  const slotText = slot => slotLabel(slot, date, formatTime, language);
  const label = title => `${title}: ${stripWikilinks(entry.title)}`;
  // A continuation reads as one until the task is moved again, or undone.
  const stillThere = action.kind === CARRY_ACTION.MOVED && action.slot.date === outcome?.slot?.date
    && action.slot.startTime === outcome.slot.startTime;
  if (outcome?.kind === 'continued' && stillThere) {
    return <p role="status" data-check-carry="continued" className="text-xs flex flex-wrap items-center gap-x-2">
      <span>{t('jobo.check.continued', { slot: slotText(outcome.slot) })}</span>
      {undoable && onUndo && <button type="button" data-check-undo onClick={onUndo} className={linkButton}>{t('shortcuts.undoAction')}</button>}
    </p>;
  }
  if (outcome?.kind === 'clash' && action.kind === CARRY_ACTION.CONTINUE) {
    return <p role="alert" data-check-carry="clash" className="text-xs flex flex-wrap items-center gap-x-2 text-amber-700 dark:text-amber-400">
      <span>{outcome.title ? t('jobo.check.clash', { slot: slotText(outcome.slot), event: outcome.title })
        : t('jobo.check.clashUnnamed', { slot: slotText(outcome.slot) })}</span>
      <button type="button" data-check-edit onClick={() => carry.editOn(action.task, action.slot.date)}
        aria-label={label(t('common.edit'))} className={linkButton}>{t('common.edit')}</button>
    </p>;
  }
  switch (action.kind) {
    case CARRY_ACTION.CONTINUE: {
      const { slot } = action;
      const text = continueLabel(slot, t, slotText(slot));
      return <p data-check-carry="continue"><button type="button" data-check-continue
        onClick={() => {
          const result = carry.continueTask(action, date);
          if (result?.moved) setOutcome({ kind: 'continued', slot });
          else if (result?.conflict) setOutcome({ kind: 'clash', slot, title: result.conflict.title });
        }}
        aria-label={label(text)} className={linkButton}>{text}</button></p>;
    }
    case CARRY_ACTION.FOLLOW_UP:
      return <p data-check-carry="followUp"><button type="button" data-check-follow-up
        onClick={() => carry.openFollowUp(action.task, today)}
        aria-label={label(t('jobo.check.followUp'))} className={linkButton}>{t('jobo.check.followUp')}</button></p>;
    case CARRY_ACTION.SCHEDULE:
      return <p data-check-carry="schedule"><button type="button" data-check-schedule
        onClick={() => carry.editOn(action.task, action.date)}
        aria-label={label(t('jobo.check.schedule'))} className={linkButton}>{t('jobo.check.schedule')}</button></p>;
    case CARRY_ACTION.MAKE_TASK:
      if (!carry.makeTask) return null;
      return <p data-check-carry="makeTask"><button type="button" data-check-make-task
        onClick={() => carry.makeTask(action.record)}
        aria-label={label(t('jobo.makeTask'))} className={linkButton}>{t('jobo.makeTask')}</button></p>;
    case CARRY_ACTION.MOVED:
      return <p data-check-carry="moved" className={`text-xs ${textSecondary}`}>{t('jobo.check.next', { slot: slotText(action.slot) })}</p>;
    default:
      return null;
  }
}

// One task in the Not started group (the addendum in
// docs/jobo-carry-forward.md): planned for the day, never started. It offers
// Continue, a move off the timeline and Delete, each the app's own action.
// A recurring occurrence offers Skip on today's Check only
// (docs/jobo-skip-occurrence.md), or nothing. Once a task leaves the group
// (moved, deleted or skipped), its row stays as the confirmation, with Undo
// while it is the latest step.
function NotStartedItem({ item, date, carry, outcome, setOutcome, undoable, onUndo, formatTime, language, textSecondary }) {
  const { t } = useTranslation();
  const { task, action } = item;
  const slotText = slot => slotLabel(slot, date, formatTime, language);
  const label = title => `${title}: ${stripWikilinks(task.title)}`;
  const color = taskColorToHex(task.color || 'bg-purple-500', task.nativeCalendarColor);
  const planned = item.allDay ? t('task.allDay')
    : journalPlanRange({ date: task.date, startTime: task.startTime, duration: Number(task.duration) }, date, formatTime, language);
  const undo = undoable && onUndo
    && <button type="button" data-check-undo onClick={onUndo} className={linkButton}>{t('shortcuts.undoAction')}</button>;
  let body = null;
  if (outcome && outcome.kind !== 'clash') {
    const text = outcome.kind === 'continued' ? t('jobo.check.continued', { slot: slotText(outcome.slot) })
      : outcome.kind === 'project' ? t('jobo.check.movedToProject')
      : outcome.kind === 'inbox' ? t('jobo.check.movedToInbox')
      : outcome.kind === 'skipped' ? t('jobo.check.skipped')
      : outcome.kind === 'missed' ? t('missedLog.loggedShort')
      : t('jobo.check.deleted');
    body = <p role="status" data-check-carry={outcome.kind} className="text-xs flex flex-wrap items-center gap-x-2"><span>{text}</span>{undo}</p>;
  } else if (item.recurring) {
    const skip = (carry?.logMissed || carry?.skipTask) && action.kind === CARRY_ACTION.SKIP;
    body = <p data-check-carry="recurring" className="text-xs flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className={textSecondary}>{t('jobo.check.recurringNotStarted')}</span>
      {/* Skip asks for a reason and writes the day's Missed tasks line
          (docs/missed-tasks-log.md, decision 4); the plain skip stays for a
          surface that offers no prompt. */}
      {skip && <button type="button" data-check-skip className={linkButton} aria-label={label(t('jobo.check.skip'))}
        onClick={() => {
          if (carry.logMissed) carry.logMissed(task, date, () => setOutcome({ kind: 'skipped' }));
          else if (carry.skipTask(task, date)?.skipped) setOutcome({ kind: 'skipped' });
        }}>
        {t('jobo.check.skip')}
      </button>}
    </p>;
  } else if (carry && action.kind === CARRY_ACTION.CONTINUE) {
    const clash = outcome?.kind === 'clash';
    const text = continueLabel(action.slot, t, slotText(action.slot));
    body = <div className="space-y-1">
      {clash && <p role="alert" data-check-carry="clash" className="text-xs flex flex-wrap items-center gap-x-2 text-amber-700 dark:text-amber-400">
        <span>{outcome.title ? t('jobo.check.clash', { slot: slotText(outcome.slot), event: outcome.title })
          : t('jobo.check.clashUnnamed', { slot: slotText(outcome.slot) })}</span>
        <button type="button" data-check-edit onClick={() => carry.editOn(task, action.slot.date)}
          aria-label={label(t('common.edit'))} className={linkButton}>{t('common.edit')}</button>
      </p>}
      <p data-check-carry="notStarted" className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {!clash && <button type="button" data-check-continue aria-label={label(text)} className={linkButton}
          onClick={() => {
            const result = carry.continueTask(action, date);
            if (result?.moved) setOutcome({ kind: 'continued', slot: action.slot });
            else if (result?.conflict) setOutcome({ kind: 'clash', slot: action.slot, title: result.conflict.title });
          }}>{text}</button>}
        {action.unschedule && <button type="button" data-check-unschedule={action.unschedule} className={linkButton}
          aria-label={label(t(action.unschedule === 'project' ? 'jobo.check.moveToProject' : 'task.moveToInbox'))}
          onClick={() => { if (carry.unscheduleTask(task, date)?.moved) setOutcome({ kind: action.unschedule }); }}>
          {t(action.unschedule === 'project' ? 'jobo.check.moveToProject' : 'task.moveToInbox')}
        </button>}
        {carry.logMissed && carry.canLogMissed?.(task) && <button type="button" data-check-log-missed className={linkButton} aria-label={label(t('missedLog.action'))}
          onClick={() => carry.logMissed(task, date, () => setOutcome({ kind: 'missed' }))}>
          {t('missedLog.action')}
        </button>}
        {action.remove && <button type="button" data-check-delete className={linkButton} aria-label={label(t('common.delete'))}
          onClick={() => { if (carry.deleteTask(task, date)?.deleted) setOutcome({ kind: 'deleted' }); }}>
          {t('common.delete')}
        </button>}
      </p>
    </div>;
  }
  return <li data-check-not-started={item.id} className="py-3 first:pt-0 last:pb-0 space-y-1 min-w-0">
    <div className="flex items-start gap-2 min-w-0">
      <span aria-hidden="true" data-check-swatch className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <h4 className="font-semibold min-w-0 break-words">{renderTitleWithoutTags(task.title)}</h4>
    </div>
    <p data-check-plan className={`text-xs ${textSecondary}`}>{planned}</p>
    {body}
  </li>;
}

const SKIP_STATE_LABEL = { skipped: 'jobo.check.skipped', completed: 'jobo.check.completedLater', worked: 'jobo.check.workRecorded' };

// One row of the Skipped group (docs/jobo-skip-occurrence.md): the plan frozen
// when it was skipped, what it is now, and Restore, which puts it back on the
// timeline. A skip overtaken by later work keeps its row and Restore. A one-off
// task logged as missed (docs/missed-tasks-log.md) is listed as Missed, with
// what the timeline offers for it: Restore, or Add again once the Recycle Bin
// has let go of it. Restored, it is a task again and leaves this group for the
// one above, so it needs no confirmation here.
function SkippedItem({ row, date, carry, outcome, setOutcome, undoable, onUndo, formatTime, language, textSecondary }) {
  const { t } = useTranslation();
  const color = taskColorToHex(row.color || 'bg-purple-500', row.nativeCalendarColor);
  const planned = row.isAllDay ? t('task.allDay')
    : journalPlanRange({ date: row.date, startTime: row.startTime, duration: Number(row.duration) }, date, formatTime, language);
  const missed = row.missedKind === 'task';
  const offers = missed ? carry?.missed?.offers(row) : null;
  const named = text => `${text}: ${stripWikilinks(row.title)}`;
  const body = missed
    ? <p data-check-carry="missed" className="text-xs flex flex-wrap items-center gap-x-4 gap-y-1">
      <span data-check-skip-state="missed" className={textSecondary}>{t('missedLog.label')}</span>
      {offers?.restore && <button type="button" data-check-restore className={linkButton}
        aria-label={named(t('jobo.check.restore'))} onClick={() => carry.missed.restore(row)}>{t('jobo.check.restore')}</button>}
      {offers?.addAgain && <button type="button" data-check-add-again className={linkButton}
        aria-label={named(t('missedLog.addAgain'))} onClick={() => carry.missed.addAgain(row)}>{t('missedLog.addAgain')}</button>}
    </p>
    : outcome?.kind === 'restored'
    ? <p role="status" data-check-carry="restored" className="text-xs flex flex-wrap items-center gap-x-2">
      <span>{t('jobo.check.restored')}</span>
      {undoable && onUndo && <button type="button" data-check-undo onClick={onUndo} className={linkButton}>{t('shortcuts.undoAction')}</button>}
    </p>
    : <p data-check-carry="skipped" className="text-xs flex flex-wrap items-center gap-x-4 gap-y-1">
      <span data-check-skip-state={row.skipState} className={textSecondary}>{t(SKIP_STATE_LABEL[row.skipState] || SKIP_STATE_LABEL.skipped)}</span>
      {carry?.restoreSkip && <button type="button" data-check-restore className={linkButton}
        aria-label={`${t('jobo.check.restore')}: ${stripWikilinks(row.title)}`}
        onClick={() => { if (carry.restoreSkip(row)?.restored) setOutcome({ kind: 'restored' }); }}>
        {t('jobo.check.restore')}
      </button>}
    </p>;
  return <li data-check-skipped={row.id} className="py-3 first:pt-0 last:pb-0 space-y-1 min-w-0">
    <div className="flex items-start gap-2 min-w-0">
      <span aria-hidden="true" data-check-swatch className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <h4 className="font-semibold min-w-0 break-words">{renderTitleWithoutTags(row.title)}</h4>
    </div>
    <p data-check-plan className={`text-xs ${textSecondary}`}>{planned}</p>
    {body}
  </li>;
}

// The journal reads existing executions. Its actions are navigation to the
// task's native notes and, with `carry`, the task actions above; it never
// edits a Do.
export function CheckJournal({ model, date, loaded, error, onOpenNotes, formatTime = clock,
  textSecondary = '', borderClass = '', today, carry, onUndo, dayTasks = [] }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage || i18n.language || 'en';
  const entries = useMemo(() => loaded && model ? buildCheckJournal(model, date) : null, [loaded, model, date]);
  // The day's planned tasks never started, and how many tasks still need a
  // next step: both read from the tasks as they stand, never stored.
  const notStarted = useMemo(() => (entries && today ? notStartedTasks(model, { date, today, entries, dayTasks }) : []),
    [entries, model, date, today, dayTasks]);
  const summary = useMemo(() => (entries && today ? nextStepSummary(model, { date, today, entries, notStarted }) : null),
    [entries, model, date, today, notStarted]);
  // What each action did, by journal entry and by task not started. Only the
  // latest step can be undone from here: the app's undo takes the newest one.
  const [outcomes, setOutcomes] = useState({});
  const [notStartedOutcomes, setNotStartedOutcomes] = useState({});
  const [skippedOutcomes, setSkippedOutcomes] = useState({});
  const [lastAction, setLastAction] = useState(null);
  // Occurrences skipped on this date, read from the series as they stand, and
  // the one-off tasks logged as missed on it.
  const skips = entries && carry?.skippedOn ? carry.skippedOn(date) : [];
  if (error) return <p role="alert">{t('jobo.check.unavailable')}</p>;
  if (!entries) return <p role="status">{t('common.loading')}</p>;
  const invalid = model.invalidRecordCount > 0;
  // A task moved or deleted leaves the group; its row stays as the
  // confirmation, where it was, until the next action.
  // A skip or a restore moves an occurrence between the two groups; until the
  // next step its confirmation stands in the group it left, and only there.
  const present = new Set(notStarted.map(item => item.id));
  const restoredHere = new Set(Object.keys(skippedOutcomes));
  const notStartedRows = [...notStarted.filter(item => !restoredHere.has(item.id)), ...Object.values(notStartedOutcomes)
    .filter(({ item, outcome }) => !present.has(item.id) && outcome.kind !== 'clash').map(({ item }) => item)]
    .sort((a, b) => a.startMinute - b.startMinute || String(a.task.title).localeCompare(String(b.task.title)));
  const skippedHere = new Set(Object.entries(notStartedOutcomes)
    .filter(([, value]) => value.outcome.kind === 'skipped' || value.outcome.kind === 'missed').map(([id]) => id));
  const skipIds = new Set(skips.map(row => String(row.id)));
  const skippedRows = [...skips.filter(row => !skippedHere.has(String(row.missedKind === 'task' ? row.taskId : row.id))), ...Object.values(skippedOutcomes)
    .filter(({ row }) => !skipIds.has(String(row.id))).map(({ row }) => row)]
    .sort((a, b) => String(a.startTime || '').localeCompare(String(b.startTime || '')) || String(a.title).localeCompare(String(b.title)));
  return <article data-jobo-check-journal className="space-y-4 text-sm leading-relaxed break-words">
    {summary && <p role="status" data-check-next-steps={summary.pending} className={`text-xs font-medium ${summary.pending ? 'text-amber-700 dark:text-amber-400' : 'text-green-700 dark:text-green-400'}`}>
      {summary.pending ? t('jobo.check.pending', { count: summary.pending }) : t('jobo.check.allHandled')}
    </p>}
    {invalid && <p role="status" className="text-amber-600 dark:text-amber-400">{t('jobo.check.invalid')}</p>}
    {!invalid && !entries.length && <p role="status" className={textSecondary}>{t('jobo.check.noRecords')}</p>}
    <ol className={`divide-y ${borderClass}`}>
      {entries.map(entry => {
        const task = entry.sourceTask;
        const color = taskColorToHex(task?.color || entry.task?.color || 'bg-purple-500', task?.nativeCalendarColor);
        const planned = journalPlanRange(entry.plan, date, formatTime, language);
        const closing = new Set(entry.comparison?.closingCompletionIds || []);
        const numbered = entry.sessions.filter(record => !closing.has(record.id));
        // Reuse the card's vocabulary, including its incomplete/estimated rules.
        // Invalid ledger input cannot justify a complete timing comparison.
        const summaries = invalid ? [] : summaryRows(entry.labels, entry.comparison, t);
        const timings = invalid ? [] : timingRows(entry.comparison, t).filter(row => row.state);
        return <li key={entry.id} data-check-entry={entry.id} className="py-3 first:pt-0 last:pb-0 space-y-2 min-w-0">
          <div className="flex items-start justify-between gap-3 min-w-0">
            <div className="flex items-start gap-2 min-w-0">
              <span aria-hidden="true" data-check-swatch className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              <h3 className="font-semibold min-w-0 break-words">{renderTitleWithoutTags(entry.title)}</h3>
            </div>
            {task?.id != null && entry.noteKey && onOpenNotes && <button type="button" data-check-notes
              onClick={() => onOpenNotes(task)} aria-label={`${t('task.notes')}: ${stripWikilinks(entry.title)}`}
              className="inline-flex items-center gap-1 shrink-0 text-xs text-blue-600 dark:text-blue-400 underline underline-offset-2 rounded focus-visible:ring-2 focus-visible:ring-blue-500">
              <FileText size={13} aria-hidden="true" />{t('task.notes')}
            </button>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2">
            <div className="min-w-0">
              <p className={`text-xs ${textSecondary}`}>{t('jobo.view.plan')}</p>
              <p data-check-plan>{planned || t('jobo.view.noTimedPlan')}</p>
            </div>
            <div className="min-w-0">
              <p className={`text-xs ${textSecondary}`}>{t('jobo.check.actual')}</p>
              <ol className="space-y-1">
                {entry.sessions.map((record) => {
                  const moment = journalMoment(record);
                  const timed = record.timing === 'timed';
                  // A completion that closes the last timed session is that
                  // session's end, not a session: shown as when it was marked
                  // complete, unnumbered (core's closesLastSession).
                  if (closing.has(record.id)) {
                    return <li key={record.id} data-check-session={record.id} data-check-closing className="min-w-0">
                      {moment && <p className={`text-xs ${textSecondary}`} data-check-completion>
                        {t('jobo.view.completedAt', { time: `${moment.date !== date ? `${journalDate(moment.date, language, date)} ` : ''}${formatTime(moment.time)}` })}
                      </p>}
                    </li>;
                  }
                  const number = numbered.indexOf(record) + 1;
                  return <li key={record.id} data-check-session={record.id} className="min-w-0">
                    {numbered.length > 1 && <span className={`text-xs ${textSecondary}`}>{t('jobo.check.session', { number })}{' · '}</span>}
                    <span data-check-actual>{timed
                      ? journalRange(record.date, record.startTime, record.endDate, record.endTime, date, formatTime, language)
                      : t('jobo.check.untimed')}</span>
                    <span data-check-progress={record.progress} className="text-xs">{' · '}{progressText(record.progress, t)}</span>
                    {!timed && moment && <p className={`text-xs ${textSecondary}`} data-check-completion>
                      {t('jobo.view.completedAt', { time: `${moment.date !== date ? `${journalDate(moment.date, language, date)} ` : ''}${formatTime(moment.time)}` })}
                    </p>}
                    {record.timingBasis === 'planDuration' && <p className={`text-xs ${textSecondary}`}>{t('jobo.view.inferredPlanDuration')}</p>}
                  </li>;
                })}
              </ol>
            </div>
          </div>
          {entry.sessions.length > 1 && entry.latestAttempt && <p className="text-xs" data-check-latest>
            {t('jobo.view.latestShort')}: {progressText(entry.latestAttempt.progress, t)}
          </p>}
          {summaries.length > 0 && <p className="text-xs flex flex-wrap gap-x-2 gap-y-1" data-check-summary>
            {summaries.map(row => <span key={row.key} title={row.title}>{row.text}</span>)}
          </p>}
          {timings.length > 0 && <p className={`text-xs ${textSecondary}`} data-check-timing>{timings.map(row => row.text).join(' · ')}</p>}
          {carry && today && <EntryCarry {...{ entry, date, today, carry, formatTime, language, textSecondary, onUndo: onUndo && (() => {
            onUndo();
            setOutcomes(({ [entry.id]: _, ...rest }) => rest);
            setLastAction(null);
          }) }}
            outcome={outcomes[entry.id]} undoable={lastAction === `entry:${entry.id}`}
            setOutcome={outcome => {
              setOutcomes(prev => ({ ...prev, [entry.id]: outcome }));
              if (outcome.kind === 'continued') setLastAction(`entry:${entry.id}`);
            }} />}
        </li>;
      })}
    </ol>
    {notStartedRows.length > 0 && <section data-check-not-started-group aria-labelledby={`${date}-not-started`} className="space-y-2">
      <h3 id={`${date}-not-started`} className={`text-xs font-semibold uppercase tracking-wide ${textSecondary}`}>{t('jobo.check.notStarted')}</h3>
      <ol className={`divide-y ${borderClass}`}>
        {notStartedRows.map(item => <NotStartedItem key={item.id} {...{ item, date, formatTime, language, textSecondary }}
          carry={carry} outcome={notStartedOutcomes[item.id]?.outcome} undoable={lastAction === `task:${item.id}`}
          onUndo={onUndo && (() => {
            onUndo();
            setNotStartedOutcomes(({ [item.id]: _, ...rest }) => rest);
            setLastAction(null);
          })}
          setOutcome={outcome => {
            // A new step retires the earlier confirmations: only the latest
            // could be undone from here anyway. A clash only marks its row.
            setNotStartedOutcomes(prev => ({
              ...(outcome.kind === 'clash' ? prev : Object.fromEntries(Object.entries(prev).filter(([, value]) => value.outcome.kind === 'clash'))),
              [item.id]: { item, outcome },
            }));
            if (outcome.kind !== 'clash') { setSkippedOutcomes({}); setLastAction(`task:${item.id}`); }
          }} />)}
      </ol>
    </section>}
    {skippedRows.length > 0 && <section data-check-skipped-group aria-labelledby={`${date}-skipped`} className="space-y-2">
      <h3 id={`${date}-skipped`} className={`text-xs font-semibold uppercase tracking-wide ${textSecondary}`}>{t('jobo.check.skippedGroup')}</h3>
      <ol className={`divide-y ${borderClass}`}>
        {skippedRows.map(row => <SkippedItem key={row.id} {...{ row, date, formatTime, language, textSecondary }}
          carry={carry} outcome={skippedOutcomes[row.id]?.outcome} undoable={lastAction === `skip:${row.id}`}
          onUndo={onUndo && (() => {
            onUndo();
            setSkippedOutcomes(({ [row.id]: _, ...rest }) => rest);
            setLastAction(null);
          })}
          setOutcome={outcome => {
            setSkippedOutcomes({ [row.id]: { row, outcome } });
            setNotStartedOutcomes(prev => Object.fromEntries(Object.entries(prev).filter(([, value]) => value.outcome.kind === 'clash')));
            setLastAction(`skip:${row.id}`);
          }} />)}
      </ol>
    </section>}
  </article>;
}

export default function CheckPanel({ model, date, loaded, error, onClose, onOpenNotes, formatTime, today, carry, onUndo, dayTasks,
  cardBg = 'bg-white', textPrimary = '', textSecondary = '', borderClass = '', darkMode = false }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage || i18n.language || 'en';
  const titleId = useId();
  const dialog = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const root = dialog.current;
    root?.querySelector('button')?.focus();
    // Block application shortcuts while reading, but retain ordinary text
    // selection, copying and scrolling. Tab and Escape belong to this dialog.
    const keyboard = event => {
      // A dialog opened over the Check (Skip's and Log as missed's reason
      // prompt) has its own keys: Enter, Escape and Tab are its, not ours.
      const other = event.target?.closest?.('[role="dialog"][aria-modal="true"]');
      if (other && other !== root) return;
      event.stopImmediatePropagation();
      if (event.key === 'Escape') { event.preventDefault(); close.current(); }
      if (event.key !== 'Tab') return;
      const fields = [...root.querySelectorAll('button:not(:disabled),[tabindex="0"]')];
      const first = fields[0], last = fields.at(-1);
      if (!root.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault(); (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('keydown', keyboard, true);
      // Give focus back only if nothing else took it: an action that opens
      // the task form closes this dialog, and the form's title is focused.
      const active = document.activeElement;
      const unclaimed = !active || active === document.body || root?.contains(active);
      if (previous?.isConnected && unclaimed) previous.focus();
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-3 sm:p-6"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} data-jobo-check-panel
        className={`w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border shadow-xl ${cardBg} ${textPrimary} ${borderClass}`}>
        <header className={`px-5 py-3 border-b flex-shrink-0 flex items-center justify-between gap-3 ${borderClass}`}>
          <h2 id={titleId} className="font-semibold">{t('jobo.check.title')} <span className={`text-sm font-normal ${textSecondary}`}>{journalDate(date, language)}</span></h2>
          <button type="button" onClick={onClose} aria-label={t('common.close')}
            className={`p-2 rounded-lg ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/5'}`}><X size={18} /></button>
        </header>
        <div tabIndex={0} role="region" aria-label={t('jobo.check.title')} className="overflow-y-auto px-5 py-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500">
          <CheckJournal {...{ model, date, loaded, error, textSecondary, borderClass, onOpenNotes, formatTime, today, carry, onUndo, dayTasks }} />
        </div>
      </div>
    </div>, document.body,
  );
}
