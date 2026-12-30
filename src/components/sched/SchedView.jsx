import React, { useEffect, useState } from 'react';
import { ChevronDown, Eye, EyeOff, ListFilter, Plus } from 'lucide-react';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useTranslation } from 'react-i18next';
import { dateToString } from '../../utils/taskUtils.js';
import { formatLocalizedDate } from '../../utils/localeFormatting.js';
import useSchedAgendaState, { LOAD_MORE_DAYS } from './useSchedAgendaState.js';
import SchedTaskCard from './SchedTaskCard.jsx';
import { MissedRow } from '../MissedTask.jsx';
import SchedFilterPopup from './SchedFilterPopup.jsx';
import { SchedDeadlineCard, SchedRoutinePills, SchedSeriesChips } from './SchedDayExtras.jsx';
import { DayHeaderActions } from '../DayHeader.jsx';

/**
 * SCHED — scrollable day-grouped agenda of scheduled tasks, starting at the
 * currently selected day. Third mobile/tablet view alongside GRID and LIST;
 * the desktop dashboard (SchedDashboard) shares the same agenda state.
 *
 * With `dateRange` ({ from, to }, YYYY-MM-DD) the agenda is scoped to those
 * days: the month view's day sheet, which renders this same view for one
 * date so the cards, toggles and edit affordances are the ones people know.
 * `embedded` says the view is inside a sheet rather than the calendar area:
 * it leaves the calendar's scroll alone and drops the window controls.
 */
const SchedView = ({ dateRange, embedded = false } = {}) => {
  const { borderClass, textSecondary, hoverBg, calendarRef } = useDayPlannerCtx();
  const { t } = useTranslation();
  const [showFilters, setShowFilters] = useState(false);

  // The shared scroll container keeps GRID/LIST's scroll offset (e.g. the
  // timeline's scroll-to-now); SCHED starts at the top of the agenda.
  useEffect(() => {
    if (!embedded) calendarRef?.current?.scrollTo?.({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const {
    visibleDays, filtersActive,
    overdueTasks, rescheduleToToday,
    filters, setFilters,
    filterPresets, saveFilterPreset, deleteFilterPreset, applyFilterPreset,
    availableColors, availableTags,
    showEmptyDays, toggleEmptyDays,
    nextInstanceOnly, toggleNextInstanceOnly,
    hideCompleted, toggleHideCompleted,
    hidePastEvents, toggleHidePastEvents,
    showMoreDays,
    addTaskOnDay,
    scoped,
  } = useSchedAgendaState({ dateRange });

  const todayStr = dateToString(new Date());
  const tomorrowStr = dateToString(new Date(Date.now() + 86400000));

  const dayLabel = (day) => {
    const base = formatLocalizedDate(day.date, { weekday: 'long', month: 'short', day: 'numeric' });
    if (day.dateStr === todayStr) return `${t('common.today', 'Today')} · ${base}`;
    if (day.dateStr === tomorrowStr) return `${t('common.tomorrow', 'Tomorrow')} · ${base}`;
    return base;
  };

  return (
    <div data-sched-view={scoped ? 'scoped' : 'rolling'} className={`flex flex-col gap-3 px-3 ${embedded ? 'pb-6' : 'pb-24'} pt-2`}>
      {/* Controls */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => setShowFilters(true)}
          className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border transition-colors ${
            filtersActive
              ? 'bg-blue-600 text-white border-blue-600'
              : `${borderClass} ${textSecondary} ${hoverBg}`
          }`}
        >
          <ListFilter size={13} />
          {t('sched.filter', 'Filter')}{filtersActive ? ` · ${filters.colors.length + filters.tags.length + filters.projectIds.length}` : ''}
        </button>
        {!scoped && (
          <button
            onClick={toggleEmptyDays}
            className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border ${borderClass} ${textSecondary} ${hoverBg} transition-colors`}
            title={showEmptyDays ? t('sched.hideEmptyDays', 'Hide empty days') : t('sched.showEmptyDays', 'Show empty days')}
          >
            {showEmptyDays ? <Eye size={13} /> : <EyeOff size={13} />}
            {t('sched.emptyDays', 'Empty days')}
          </button>
        )}
      </div>

      {/* Overdue — incomplete tasks from before the visible window */}
      {overdueTasks.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-amber-500 pt-1">
            {t('common.overdue', 'Overdue')} · {overdueTasks.length}
          </div>
          {overdueTasks.map(task => (
            <SchedTaskCard
              key={task.id}
              task={task}
              showProject
              showOverdueDate
              // An Inbox deadline row is an inbox task wearing the overdue
              // marker: it opens as one, and its deadline button stays live.
              isInbox={task._overdueType === 'deadline'}
              onSchedule={rescheduleToToday}
            />
          ))}
        </div>
      )}

      {/* Day groups */}
      {visibleDays.map(day => (
        <div key={day.dateStr} className="flex flex-col gap-1.5">
          <div className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${day.dateStr === todayStr ? 'text-blue-500' : textSecondary} pt-1`}>
            <span>{dayLabel(day)}</span>
            <DayHeaderActions dateStr={day.dateStr} size={12} energyIcon={false} />
          </div>
          {/* A repeating project's chip sits right under the date, above the
              deadlines: it stands for the day's all-day tasks, read first. */}
          <SchedSeriesChips summaries={day.seriesSummaries} />
          {day.deadlineTasks.map(task => (
            <SchedDeadlineCard key={`deadline-${task.id}`} task={task} dateStr={day.dateStr} />
          ))}
          {day.dateStr === todayStr && <SchedRoutinePills />}
          {/* The day before's tasks still running past midnight (#2278): shown
              first, as their piece from 00:00, and not counted as this day's. */}
          {day.continuations.map(c => (c.task.missed
            ? <MissedRow key={`continuation-${c.task.id}`} item={c.task} continued={c} />
            : <SchedTaskCard key={`continuation-${c.task.id}`} task={c.task} continuation={c} showProject />
          ))}
          {day.rows.length > 0 ? (
            day.rows.map(task => (task.missed
              ? <MissedRow key={task.id} item={task} />
              : <SchedTaskCard key={task.id} task={task} showProject />))
          ) : (
            <button
              onClick={() => addTaskOnDay(day.dateStr)}
              className={`flex items-center justify-center gap-1.5 rounded-xl border border-dashed ${borderClass} py-2.5 text-xs ${textSecondary} ${hoverBg} transition-colors`}
            >
              <Plus size={13} />
              {t('task.addTask', 'Add task')}
            </button>
          )}
        </div>
      ))}

      {visibleDays.length === 0 && (
        <p className={`text-sm ${textSecondary} text-center py-8`}>
          {filtersActive ? t('sched.noMatchingTasks', 'No tasks match the current filters.') : t('sched.nothingScheduled', 'Nothing scheduled in this window.')}
        </p>
      )}

      {/* Extend window (the rolling agenda only; a scoped range is what it is) */}
      {!scoped && (
        <button
          onClick={showMoreDays}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium ${textSecondary} ${hoverBg} rounded-xl border ${borderClass} transition-colors`}
        >
          <ChevronDown size={13} />
          {t('sched.showMoreDays', 'Show {{days}} more days', { days: LOAD_MORE_DAYS })}
        </button>
      )}

      {showFilters && (
        <SchedFilterPopup
          filters={filters}
          setFilters={setFilters}
          filterPresets={filterPresets}
          saveFilterPreset={saveFilterPreset}
          deleteFilterPreset={deleteFilterPreset}
          applyFilterPreset={applyFilterPreset}
          availableColors={availableColors}
          availableTags={availableTags}
          nextInstanceOnly={nextInstanceOnly}
          toggleNextInstanceOnly={toggleNextInstanceOnly}
          hideCompleted={hideCompleted}
          toggleHideCompleted={toggleHideCompleted}
          hidePastEvents={hidePastEvents}
          toggleHidePastEvents={toggleHidePastEvents}
          onClose={() => setShowFilters(false)}
        />
      )}
    </div>
  );
};

export default SchedView;
