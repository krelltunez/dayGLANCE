import React, {
  useState, useRef, useEffect,
  useMemo, useCallback,
} from 'react';
import ReactDOM from 'react-dom';
import {
  Check, ChevronDown, ChevronRight, ChevronUp, Clock, Edit2, Inbox,
  LayoutGrid, RefreshCw, SkipForward, Zap,
} from 'lucide-react';
import * as LucideIcons from 'lucide-react';
import TaskPlanHistory from './TaskPlanHistory.jsx';
import TaskStarButton from './TaskStarButton.jsx';
import TimeRange from './TimeRange.jsx';
import SkippedEventOverlay from './SkippedEventOverlay.jsx';
import { renderTitle, isLinkOnlyTask, hasNotesOrSubtasks, isObsidianNoteOnlyTask, openNoteAction, noteIconFor } from '../utils/textFormatting.jsx';
import { dateToString, stripWikilinksAndTags } from '../utils/taskUtils.js';
import { isHeldByTaskCalendar } from '../utils/taskCalendarItems.js';
import { taskColorToHex } from '../utils/colorUtils.js';
import { formatDuration } from '../utils/formatDuration.js';
import { busySpans, splitAtBusy } from '../utils/busyFrames.js';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import { triggerHaptic } from '../native.js';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { getHGBarsForDate, isHGSessionReachable } from '../hooks/useHyperGlance.js';
import { useTranslation } from 'react-i18next';
import SeriesSummaryChip from './SeriesSummaryChip.jsx';
import { MissedChip, MissedRow, missedColor } from './MissedTask.jsx';
import useMissedRows from '../hooks/useMissedRows.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const SPINE_COL_W    = 32;   // w-8
const TIME_COL_W     = 56;   // w-14
const CONNECTOR_W    = 16;   // half of spine col — reaches spine centre
const TASK_H         = 72;
const ROUTINE_H      = 38;
const HG_SESSION_H   = TASK_H;
const FRAME_H        = 44;

// Frame notch/text colors, mirroring the GLANCE agenda's frame border map
// so a frame looks the same in LIST view as in the sidebar and the grid.
const frameBorderColor = (color, darkMode) => (darkMode ? {
  'bg-indigo-200': 'rgba(165,180,252,0.4)',
  'bg-amber-200': 'rgba(253,230,138,0.4)',
  'bg-green-200': 'rgba(167,243,208,0.4)',
  'bg-blue-200': 'rgba(191,219,254,0.4)',
  'bg-rose-200': 'rgba(254,205,211,0.4)',
  'bg-purple-200': 'rgba(221,214,254,0.4)',
  'bg-teal-200': 'rgba(153,246,228,0.4)',
  'bg-orange-200': 'rgba(254,215,170,0.4)',
} : {
  'bg-indigo-200': 'rgba(79,70,229,0.75)',
  'bg-amber-200': 'rgba(217,119,6,0.75)',
  'bg-green-200': 'rgba(22,163,74,0.75)',
  'bg-blue-200': 'rgba(37,99,235,0.75)',
  'bg-rose-200': 'rgba(225,29,72,0.75)',
  'bg-purple-200': 'rgba(147,51,234,0.75)',
  'bg-teal-200': 'rgba(13,148,136,0.75)',
  'bg-orange-200': 'rgba(234,88,12,0.75)',
})[color] || (darkMode ? 'rgba(165,180,252,0.4)' : 'rgba(79,70,229,0.75)');
const ALLDAY_H       = 44;

// ─── Spine colour gradient (orange→green→blue, 6 am→noon→6 pm) ───────────────

function lerpColour(a, b, t) {
  return [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t));
}
const C_ORANGE = [254, 139,   0];
const C_GREEN  = [ 34, 197,  94];
const C_BLUE   = [ 59, 130, 246];

function spineColorAt(timeMin) {
  let rgb;
  if      (timeMin <= 360)  rgb = C_ORANGE;
  else if (timeMin <= 720)  rgb = lerpColour(C_ORANGE, C_GREEN,  (timeMin - 360) / 360);
  else if (timeMin <= 1080) rgb = lerpColour(C_GREEN,  C_BLUE,   (timeMin - 720) / 360);
  else                      rgb = C_BLUE;
  return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
}

function dashedGradient(colour) {
  return `repeating-linear-gradient(to bottom,${colour} 0px,${colour} 4px,transparent 4px,transparent 9px)`;
}

// ─── Gap height (px) based on free-time duration ─────────────────────────────

function gapHeight(gapMin) {
  if (gapMin <  15) return 12;
  if (gapMin <  30) return 20;
  if (gapMin <  60) return 32;
  if (gapMin < 120) return 48;
  if (gapMin < 240) return 64;
  return 80;
}

// ─── Duration label ───────────────────────────────────────────────────────────

function durLabel(min, t) {
  if (!min) return '';
  return formatDuration(min, t);
}

// ─── Format countdown text ────────────────────────────────────────────────────

function countdownText(diffMin, t) {
  return formatDuration(diffMin, t);
}

// ─── SpineMarker ─────────────────────────────────────────────────────────────

function SpineMarker({ kind, completed, colour, pageBg }) {
  const base = {
    width: 16, height: 16, flexShrink: 0, position: 'relative', zIndex: 2,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  };

  if (kind === 'routine') {
    return (
      <div style={{ ...base, borderRadius: '50%', background: colour, opacity: completed ? 0.5 : 1 }} />
    );
  }
  if (kind === 'hg-session') {
    return (
      <div style={{ ...base, overflow: 'visible' }}>
        {/* Line from icon right edge to Col2/Col3 boundary — avoids drawing through hollow icon */}
        <div style={{
          position: 'absolute', left: 'calc(100% - 3px)', top: '50%', marginTop: -1,
          width: 11, height: 2, background: colour,
          opacity: completed ? 0.4 : 1, zIndex: 1,
        }} />
        <Zap size={20} strokeWidth={2.5}
          style={{ color: colour, opacity: completed ? 0.4 : 1, position: 'relative', zIndex: 2 }}
        />
      </div>
    );
  }
  if (kind === 'calendar-event' && !completed) {
    return (
      <div style={{ ...base, borderRadius: 2, background: colour }} />
    );
  }
  // task
  return (
    <div
      style={{
        ...base,
        borderRadius: 4,
        border: `2px solid ${colour}`,
        background: completed ? colour : pageBg,
      }}
    >
      {completed && <Check size={9} strokeWidth={3} color="#fff" />}
    </div>
  );
}

// ─── Connector (horizontal line from spine to card) ───────────────────────────

function Connector({ colour, opacity = 1 }) {
  return (
    <div
      style={{
        position: 'absolute',
        right: '100%',
        width: CONNECTOR_W,
        height: 2,
        top: '50%',
        marginTop: -1,
        background: colour,
        opacity,
        pointerEvents: 'none',
      }}
    />
  );
}

// ─── TaskCard ─────────────────────────────────────────────────────────────────

const TaskCard = React.memo(({
  item, accentHex, isCalendarEvent, isInProgress, isPast, darkMode, textPrimary, textSecondary,
  formatTime, minutesToTime, timeToMinutes,
  setExpandedNotesTaskId, postponeTask, moveToInbox, openMobileEditTask,
  dateStr, continuation = null, isSkipped = false,
}) => {
  const { t } = useTranslation();
  // A continuation (#2278) is labelled as its piece: from 00:00 for the
  // minutes it runs into this date, and "from <day>" as the timelines say.
  const startTime = continuation ? '00:00' : item.startTime;
  const duration = continuation ? continuation.minutes : item.duration;
  // The end as a real clock time, "+1" on the next date (components/TimeRange.jsx).
  const timeStr = <><TimeRange startTime={startTime} duration={duration || 30} formatTime={formatTime} />{` · ${durLabel(duration, t)}`}</>;
  const fromDay = continuation?.fromDate
    ? formatLocalizedDate(new Date(`${continuation.fromDate}T12:00:00`), { weekday: 'short' })
    : '';
  const isRecurring = typeof item.id === 'string' && item.id.startsWith('recurring-');
  const notesLongPressTimer = useRef(null);
  const notesLongPressTriggered = useRef(false);

  const cardBg   = `${accentHex}30`;
  const barStyle = { width: 4, flexShrink: 0, background: accentHex, borderRadius: '6px 0 0 6px' };
  const cardStyle = {
    display: 'flex', borderRadius: 6, overflow: 'hidden', position: 'relative',
    border: `1px solid ${accentHex}44`,
    background: cardBg,
    minHeight: TASK_H,
  };

  const NoteIcon = noteIconFor(item);
  const hasNotes = hasNotesOrSubtasks(item) || isLinkOnlyTask(item) || isObsidianNoteOnlyTask(item);

  return (
    <div style={cardStyle} data-list-card={item.id}>
      {/* A skipped event (#2554): hatched and struck through, as on the
          timelines. */}
      {isSkipped && <SkippedEventOverlay task={item} />}
      {/* Left colour bar — pulses when item is currently in progress */}
      <div style={barStyle} className={isInProgress ? 'animate-pulse' : undefined} />
      {/* Text content */}
      <div style={{ flex: 1, minWidth: 0, padding: '7px 0 7px 8px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 3 }}>
        {/* Title, with the star ahead of it as in GLANCE. The star is a sibling
            rather than a child: the title clamps to two lines with -webkit-box,
            and a button inside that container is both clipped and counted as
            clamped content. items-start keeps it on the first line when the
            title wraps. */}
        <div className="flex items-start gap-1.5 min-w-0">
          {!isCalendarEvent && <TaskStarButton task={item} size={12} accent />}
          <div
            className={`text-sm font-medium leading-snug min-w-0 ${textPrimary} ${item.completed ? 'line-through opacity-50' : (isCalendarEvent && (isPast || isSkipped)) ? 'line-through' : ''}`}
            style={{ overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}
          >
            {renderTitle(item.title)}
          </div>
        </div>
        {/* Time, recurring indicator, and the plan history — which belongs beside
            the time it is about, the way SCHED places it, rather than beside the
            title like the star. Absent unless the task has actually moved. */}
        <div className={`text-[10px] leading-none ${textSecondary} flex items-center gap-1`}>
          {isSkipped && <span data-skipped-label className="font-bold uppercase tracking-wide mr-0.5">{t('timeline.skippedEvent')}</span>}
          {timeStr}
          {continuation && (
            <span data-continuation-from={continuation.fromDate || ''} className="flex items-center gap-0.5 flex-shrink-0 opacity-80">
              <ChevronUp size={9} aria-hidden="true" />
              {t('task.continuesFrom', { day: fromDay })}
            </span>
          )}
          {isRecurring && <RefreshCw size={9} className="flex-shrink-0 opacity-60" />}
          {!isCalendarEvent && <TaskPlanHistory task={item} size={11} />}
        </div>
        {/* Calendar name / location (calendar events only) */}
        {isCalendarEvent && (item.calendarName || item.location) && (
          <div className={`text-[10px] leading-none ${textSecondary} opacity-70 flex gap-2`}>
            {item.calendarName && <span className="truncate">{item.calendarName}</span>}
            {item.location && <span className="truncate">{item.location}</span>}
          </div>
        )}
      </div>
      {/* Full-height 2×2 action grid (tasks only) */}
      {!isCalendarEvent && (
        <div
          style={{
            display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr',
            flexShrink: 0, alignSelf: 'stretch', width: 72,
          }}
        >
          {/* Notes */}
          <button
            onMouseDown={() => {
              if (isLinkOnlyTask(item)) {
                notesLongPressTriggered.current = false;
                notesLongPressTimer.current = setTimeout(() => {
                  notesLongPressTriggered.current = true;
                  setExpandedNotesTaskId(prev => prev === item.id ? null : item.id);
                }, 500);
              }
            }}
            onMouseUp={() => clearTimeout(notesLongPressTimer.current)}
            onMouseLeave={() => clearTimeout(notesLongPressTimer.current)}
            onTouchStart={e => {
              e.stopPropagation();
              if (isLinkOnlyTask(item)) {
                notesLongPressTriggered.current = false;
                notesLongPressTimer.current = setTimeout(() => {
                  notesLongPressTriggered.current = true;
                  setExpandedNotesTaskId(prev => prev === item.id ? null : item.id);
                }, 500);
              }
            }}
            onTouchEnd={() => clearTimeout(notesLongPressTimer.current)}
            onClick={e => {
              e.stopPropagation();
              if (isLinkOnlyTask(item)) {
                if (!notesLongPressTriggered.current) openNoteAction(item);
                notesLongPressTriggered.current = false;
              } else {
                setExpandedNotesTaskId(prev => prev === item.id ? null : item.id);
              }
            }}
            className={`flex items-center justify-center transition-colors ${darkMode ? 'hover:bg-white/10 active:bg-white/20' : 'hover:bg-black/10 active:bg-black/15'}`}
            style={{ opacity: hasNotes ? 0.85 : 0.35 }}
            title={t('task.notesLinks', { defaultValue: 'Notes / links' })}
          >
            <NoteIcon size={14} style={{ color: accentHex }} />
          </button>
          {/* Postpone */}
          <button
            onClick={e => { e.stopPropagation(); postponeTask(item.id); }}
            className={`flex items-center justify-center transition-colors ${darkMode ? 'hover:bg-white/10 active:bg-white/20' : 'hover:bg-black/10 active:bg-black/15'}`}
            style={{ opacity: 0.7 }}
            title={t('common.postpone')}
          >
            <SkipForward size={14} style={{ color: accentHex }} />
          </button>
          {/* Move to inbox */}
          <button
            onClick={e => { e.stopPropagation(); moveToInbox(item.id, dateStr); }}
            className={`flex items-center justify-center transition-colors ${darkMode ? 'hover:bg-white/10 active:bg-white/20' : 'hover:bg-black/10 active:bg-black/15'}`}
            style={{ opacity: 0.7 }}
            title={t('task.moveToInbox')}
          >
            <Inbox size={14} style={{ color: accentHex }} />
          </button>
          {/* Edit */}
          <button
            onClick={e => { e.stopPropagation(); openMobileEditTask(item, false); }}
            className={`flex items-center justify-center transition-colors ${darkMode ? 'hover:bg-white/10 active:bg-white/20' : 'hover:bg-black/10 active:bg-black/15'}`}
            style={{ opacity: 0.7 }}
            title={t('common.edit')}
          >
            <Edit2 size={14} style={{ color: accentHex }} />
          </button>
        </div>
      )}
    </div>
  );
});
TaskCard.displayName = 'TaskCard';

// ─── RoutineChip ──────────────────────────────────────────────────────────────

function RoutineChip({ routine, completed, onToggle, darkMode, compact, stretch }) {
  const { t } = useTranslation();
  return (
    <button
      onClick={e => { e.stopPropagation(); onToggle(routine.id); }}
      className={`flex items-center rounded-full font-medium transition-colors
        ${compact ? 'gap-1 px-2 text-[10px]' : 'gap-1.5 px-3 text-xs'}
        ${darkMode ? 'bg-teal-700 text-teal-100 active:bg-teal-600' : 'bg-teal-600 text-white active:bg-teal-700'}
        ${completed ? 'opacity-50 line-through' : ''}`}
      style={{ height: compact ? 28 : ROUTINE_H, maxWidth: '100%', width: stretch ? '100%' : undefined }}
    >
      <span className="truncate">{routine.name}</span>
      {routine.duration ? (
        <span className="opacity-60 flex-shrink-0 text-[10px]">{durLabel(routine.duration, t)}</span>
      ) : null}
    </button>
  );
}

// ─── OverlapRow ────────────────────────────────────────────────────────────────

function OverlapRow({ overlapMin, textSecondary }) {
  const { t } = useTranslation();
  return (
    <div style={{ display: 'flex', height: 20, alignItems: 'center', justifyContent: 'center', gap: 5 }}>
      <span className={`text-[9px] ${textSecondary}`} style={{ opacity: 0.4 }}>↑</span>
      <span className={`text-[9px] ${textSecondary}`} style={{ opacity: 0.4 }}>
        {t('mobileList.overlapDuration', {
          duration: durLabel(overlapMin, t),
          defaultValue: '{{duration}} overlap',
        })}
      </span>
      <span className={`text-[9px] ${textSecondary}`} style={{ opacity: 0.4 }}>↓</span>
    </div>
  );
}


// ─── HGSessionCard ────────────────────────────────────────────────────────────

const HGSessionCard = React.memo(({
  bar, accentHex, isInProgress, darkMode, textPrimary, textSecondary,
  formatTime, canEnter, incompleteTaskCount,
  enterHyperGlanceMode, setPendingEditProjectId,
}) => {
  const { t } = useTranslation();
  const { project, date, isCompleted, isOverdue } = bar;
  const hg = project.hyperglance;
  const IconComp = LucideIcons[hg.icon] || LucideIcons.Sparkles;

  const effectiveTime = hg.scheduledTimeOverrides?.[date] || hg.scheduledTime || '0:0';
  const [startH, startM] = effectiveTime.split(':').map(Number);
  const durationMin = hg.scheduledDurationOverrides?.[date] || hg.scheduledDuration || 60;
  const normalizedTime = `${String(startH).padStart(2, '0')}:${String(startM || 0).padStart(2, '0')}`;
  const timeStr = <TimeRange startTime={normalizedTime} duration={durationMin} formatTime={formatTime} />;
  const taskLabel = incompleteTaskCount > 0
    ? t('reminders.taskCount', { count: incompleteTaskCount })
    : null;

  const cardStyle = {
    display: 'flex', borderRadius: 6, overflow: 'hidden',
    border: `1px solid ${accentHex}44`,
    background: `${accentHex}18`,
    minHeight: HG_SESSION_H,
    opacity: isCompleted ? 0.65 : 1,
  };
  const barStyle = { width: 4, flexShrink: 0, background: accentHex, borderRadius: '6px 0 0 6px' };

  const hgButton = isCompleted ? (
    <span className="text-[10px] font-semibold opacity-50" style={{ color: accentHex }}>✓</span>
  ) : canEnter ? (
    <button
      onClick={e => { e.stopPropagation(); enterHyperGlanceMode(project.id, date); }}
      className="flex items-center gap-0.5 px-2 py-1 rounded-full text-white text-[10px] font-bold animate-pulse"
      style={{ background: accentHex }}
    >
      <Zap size={10} />hG
    </button>
  ) : isOverdue ? (
    <button
      onClick={e => { e.stopPropagation(); enterHyperGlanceMode(project.id, date); }}
      className="flex items-center gap-0.5 px-2 py-1 rounded-full text-white text-[10px] font-bold opacity-80"
      style={{ background: accentHex }}
    >
      <Zap size={10} />{t('common.start')}
    </button>
  ) : (
    <span className="text-[10px] font-bold opacity-30" style={{ color: accentHex }}>hG</span>
  );

  return (
    <div style={cardStyle}>
      <div style={barStyle} className={isInProgress ? 'animate-pulse' : undefined} />
      {/* Left: icon + title, then time meta */}
      <div style={{ flex: 1, minWidth: 0, padding: '7px 0 7px 8px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 3 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <IconComp size={16} style={{ color: accentHex, flexShrink: 0 }} />
          <span
            className={`text-sm font-semibold flex-1 min-w-0 truncate ${isCompleted ? 'line-through opacity-60' : ''}`}
            style={{ color: accentHex }}
          >
            {project.title}
          </span>
        </div>
        <div className={`text-[10px] leading-none ${textSecondary}`}>
          {timeStr}
          {taskLabel && <span className="ml-1.5">· {taskLabel}</span>}
          {isOverdue && <span className="ml-1.5 text-orange-500 font-semibold">{t('common.overdue')}</span>}
        </div>
      </div>
      {/* Right column: pencil (top) + hG control (bottom) — mirrors task card action grid */}
      <div style={{ display: 'grid', gridTemplateRows: '1fr 1fr', flexShrink: 0, alignSelf: 'stretch', width: 72 }}>
        <button
          onClick={e => { e.stopPropagation(); setPendingEditProjectId(project.id); }}
          className={`flex items-center justify-center transition-colors ${darkMode ? 'hover:bg-white/10 active:bg-white/20' : 'hover:bg-black/10 active:bg-black/15'}`}
          title={t('goals.editProject', { defaultValue: 'Edit project' })}
        >
          <Edit2 size={14} style={{ color: accentHex, opacity: 0.7 }} />
        </button>
        <div className="flex items-center justify-center">
          {hgButton}
        </div>
      </div>
    </div>
  );
});
HGSessionCard.displayName = 'HGSessionCard';

// ─── MarkerHalo ───────────────────────────────────────────────────────────────
// A soft page-background strip rendered between the global spine line and a
// marker. The line runs unbroken behind every row; each marker locally erases
// it with a soft edge — so the "fade around markers" is positioned by the
// marker itself and can never drift out of sync with row layout.
//
// A narrow vertical strip, not a disc: the spine is only 2px wide, so the
// occluder needs no horizontal reach — a disc large enough for a gentle
// vertical fade was washing over card edges and time labels.

function MarkerHalo({ pageBg }) {
  return (
    <div
      style={{
        position: 'absolute', left: '50%', top: '50%',
        width: 10, height: 48, marginLeft: -5, marginTop: -24,
        background: `linear-gradient(to bottom, transparent 0%, ${pageBg} 38%, ${pageBg} 62%, transparent 100%)`,
        zIndex: 1, pointerEvents: 'none',
      }}
    />
  );
}

// ─── Row wrapper (3 columns) ──────────────────────────────────────────────────

function Row({ timeLabel, timeColour, spineColour, spineStyle, marker, cardHeight, accentHex, children, isNow, pageBg, onMarkerClick, noConnector, connectorOpacity }) {
  return (
    <div style={{ display: 'flex', minHeight: cardHeight }}>
      {/* Col 1 — time */}
      <div
        style={{
          width: TIME_COL_W, flexShrink: 0,
          display: 'flex', flexDirection: 'column', justifyContent: 'center',
          paddingRight: 8, textAlign: 'right',
        }}
      >
        {timeLabel && (
          <span
            className="text-[10px] font-semibold leading-none"
            style={{ color: timeColour || spineColour }}
          >
            {timeLabel}
          </span>
        )}
        {isNow && <Clock size={11} style={{ color: timeColour, marginLeft: 'auto', marginTop: 2 }} />}
      </div>

      {/* Col 2 — spine marker; tappable for completion when onMarkerClick is provided */}
      <div
        style={{ width: SPINE_COL_W, flexShrink: 0, position: 'relative', display: 'flex', justifyContent: 'center', alignItems: 'center', cursor: onMarkerClick ? 'pointer' : undefined }}
        onClick={onMarkerClick}
      >
        {marker && pageBg && <MarkerHalo pageBg={pageBg} />}
        {marker}
      </div>

      {/* Col 3 — card area */}
      <div style={{ flex: 1, minWidth: 0, position: 'relative', paddingRight: 8 }}>
        {accentHex && !noConnector && <Connector colour={accentHex} opacity={connectorOpacity} />}
        {children}
      </div>
    </div>
  );
}

// ─── GapRow ───────────────────────────────────────────────────────────────────

function GapRow({ fromMin, toMin, busy = false, spineColour, textSecondary, formatTime, minutesToTime, dragTargetMin, dragBlocked, darkMode, pageBg, eodMarkerMin }) {
  const { t } = useTranslation();
  const h = gapHeight(toMin - fromMin);
  const showLabel = (toMin - fromMin) >= 45;
  const isTarget = dragTargetMin !== null && dragTargetMin >= fromMin && dragTargetMin < toMin;
  const eodFrac = (eodMarkerMin != null && eodMarkerMin > fromMin && eodMarkerMin <= toMin)
    ? (eodMarkerMin - fromMin) / (toMin - fromMin)
    : null;

  return (
    <div
      data-gap-from={fromMin}
      data-gap-to={toMin}
      data-gap-busy={busy || undefined}
      style={{ display: 'flex', height: h }}
    >
      {/* Time col */}
      <div style={{ width: TIME_COL_W, flexShrink: 0, position: 'relative', paddingRight: 8 }}>
        {showLabel && (
          <span className={`text-[9px] leading-none ${textSecondary}`} style={{ opacity: 0.5, position: 'absolute', top: '50%', right: 8, transform: 'translateY(-50%)' }}>
            {formatTime(minutesToTime(fromMin))}
          </span>
        )}
        {eodFrac !== null && (
          <span className={`text-[9px] leading-none ${textSecondary}`} style={{ opacity: 0.4, position: 'absolute', top: `${eodFrac * 100}%`, right: 8, transform: 'translateY(-50%)', whiteSpace: 'nowrap' }}>
            {formatTime(eodMarkerMin === 1440 ? '00:00' : minutesToTime(eodMarkerMin))}
          </span>
        )}
      </div>
      {/* Spine col */}
      <div style={{ width: SPINE_COL_W, flexShrink: 0, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {/* Long gaps (≥30 min): cover solid spine then overlay dashes to show free time.
            Time in a busy frame is not free, and keeps the solid spine. */}
        {!busy && (toMin - fromMin) >= 30 && pageBg && (
          <>
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: '50%', marginLeft: -1, width: 2, background: pageBg, zIndex: 1, pointerEvents: 'none' }} />
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: '50%', marginLeft: -1, width: 2, background: dashedGradient(spineColour), zIndex: 2, pointerEvents: 'none' }} />
          </>
        )}
        {/* The spine ends AT the end-of-day line: occlude everything below it
            in this row (the global line runs unbroken behind all rows, and the
            trail deliberately extends past eod for breathing room — without
            this the tail reads as connecting to whatever sits below the list,
            e.g. the summary strip). Same local-erasure pattern as MarkerHalo. */}
        {eodFrac !== null && pageBg && (
          <div style={{ position: 'absolute', top: `${eodFrac * 100}%`, bottom: 0, left: '50%', marginLeft: -1, width: 2, background: pageBg, zIndex: 3, pointerEvents: 'none' }} />
        )}
        {eodFrac !== null && (
          <div style={{
            position: 'absolute', top: `${eodFrac * 100}%`, left: 0, right: 0,
            height: 1, background: darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)',
            transform: 'translateY(-50%)', zIndex: 4, pointerEvents: 'none',
          }} />
        )}
        {/* Drag preview indicator on spine */}
        {isTarget && (
          <div
            style={{
              position: 'absolute', top: '50%', transform: 'translateY(-50%)',
              left: '50%', marginLeft: -8,
              width: 16, height: 16, borderRadius: '50%',
              background: dragBlocked ? '#ef4444' : '#22c55e',
              border: '2px solid white',
              zIndex: 3,
            }}
          />
        )}
      </div>
      {/* Content col */}
      <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center', paddingLeft: 4 }}>
        {isTarget ? (
          <span
            className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
            style={{
              background: dragBlocked ? (darkMode ? '#7f1d1d' : '#fee2e2') : (darkMode ? '#14532d' : '#dcfce7'),
              color: dragBlocked ? (darkMode ? '#fca5a5' : '#991b1b') : (darkMode ? '#86efac' : '#166534'),
            }}
          >
            {dragBlocked ? t('common.blocked', { defaultValue: 'Blocked' }) : formatTime(minutesToTime(dragTargetMin))}
          </span>
        ) : (
          showLabel && (toMin - fromMin) >= 60 && (
            <span className={`text-[10px] ${textSecondary}`} style={{ opacity: 0.35 }}>
              {busy ? t('frames.busy') : t('mobileList.freeDuration', {
                duration: durLabel(toMin - fromMin, t),
                defaultValue: '{{duration}} free',
              })}
            </span>
          )
        )}
        {eodFrac !== null && (
          <div
            style={{
              position: 'absolute',
              top: `${eodFrac * 100}%`,
              left: 0, right: 8,
              display: 'flex', alignItems: 'center', gap: 6,
              transform: 'translateY(-50%)',
              pointerEvents: 'none',
            }}
          >
            <div style={{ flex: 1, height: 1, background: darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)' }} />
            <LucideIcons.Moon size={10} style={{ color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)', flexShrink: 0 }} />
            <span style={{ fontSize: 10, color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)', flexShrink: 0, whiteSpace: 'nowrap' }}>
              {t('mobileList.endOfDayMessage', { defaultValue: 'Good work · rest up' })}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── NowRow ───────────────────────────────────────────────────────────────────

function NowRow({ nowMin, nextItem, formatTime, textSecondary, darkMode, use24HourClock, pageBg }) {
  const { t } = useTranslation();
  const nowLabel = (() => {
    const h = Math.floor(nowMin / 60);
    const m = nowMin % 60;
    const pad = v => String(v).padStart(2, '0');
    if (use24HourClock) return `${pad(h)}:${pad(m)}`;
    const period = h >= 12
      ? t('common.pmShort', { defaultValue: 'p' })
      : t('common.amShort', { defaultValue: 'a' });
    const h12 = h % 12 || 12;
    return `${h12}:${pad(m)}${period}`;
  })();

  const diff = nextItem ? timeToMinutes_pure(nextItem.startTime) - nowMin : null;
  const rawTitle = nextItem?.title || nextItem?.name || nextItem?.label || '';
  const cleanTitle = stripWikilinksAndTags(rawTitle);
  const countdownStr = diff !== null && diff > 0
    ? t('mobileList.untilNext', {
      duration: countdownText(diff, t),
      title: cleanTitle,
      defaultValue: '{{duration}} until {{title}}',
    })
    : t('planner.nothingScheduledYet');

  return (
    <div style={{ display: 'flex', minHeight: 40, alignItems: 'center' }}>
      {/* Time col */}
      <div style={{ width: TIME_COL_W, flexShrink: 0, paddingRight: 8, textAlign: 'right', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
        <span className="text-[11px] font-bold" style={{ color: '#ef4444' }}>{nowLabel}</span>
      </div>
      {/* Spine col: bare Clock icon with line emerging from its right edge */}
      <div style={{ width: SPINE_COL_W, flexShrink: 0, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {pageBg && <MarkerHalo pageBg={pageBg} />}
        <div style={{ width: 16, height: 16, flexShrink: 0, position: 'relative', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'visible' }}>
          <div style={{
            position: 'absolute', left: 'calc(100% - 2px)', top: '50%', marginTop: -1,
            width: 10, height: 2, background: '#ef4444', zIndex: 1,
          }} />
          <Clock size={20} strokeWidth={2} color="#ef4444" style={{ position: 'relative', zIndex: 2 }} />
        </div>
      </div>
      {/* Countdown pill — no left padding so pill border meets the connector line */}
      <div style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
        <span
          className="text-xs font-medium px-2 py-0.5 rounded-full"
          style={{
            color: darkMode ? '#fca5a5' : '#991b1b',
            border: '2px solid #ef4444',
            background: darkMode ? '#ef444415' : '#fef2f2',
            display: 'inline-block',
            maxWidth: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            verticalAlign: 'middle',
          }}
        >
          {countdownStr}
        </span>
      </div>
    </div>
  );
}

// Pure helper (no hook) so NowRow can call it
function timeToMinutes_pure(t) {
  if (!t) return 0;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
}

// ─── AllDayCard ───────────────────────────────────────────────────────────────

function AllDayCard({ item, accentHex, darkMode, textPrimary, toggleComplete }) {
  return (
    <div
      style={{
        display: 'flex', borderRadius: 6, overflow: 'hidden', minHeight: ALLDAY_H,
        border: `1px solid ${accentHex}44`, background: `${accentHex}28`,
      }}
    >
      <div style={{ width: 4, flexShrink: 0, background: accentHex, borderRadius: '6px 0 0 6px' }} />
      <div style={{ flex: 1, minWidth: 0, padding: '6px 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
        <button
          onClick={e => { e.stopPropagation(); toggleComplete(item.id); }}
          style={{
            flexShrink: 0, width: 16, height: 16, borderRadius: '50%',
            border: `2px solid ${accentHex}`,
            background: item.completed ? accentHex : 'transparent',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          {item.completed && <Check size={8} strokeWidth={3} color="#fff" />}
        </button>
        <span className={`text-sm font-medium truncate ${textPrimary} ${item.completed ? 'line-through opacity-50' : ''}`}>
          {renderTitle(item.title)}
        </span>
      </div>
    </div>
  );
}

// ─── AllDayTaskPill ───────────────────────────────────────────────────────────

function AllDayTaskPill({ item, accentHex, textPrimary, toggleComplete }) {
  return (
    <button
      onClick={e => { e.stopPropagation(); toggleComplete(item.id); }}
      style={{
        display: 'inline-flex', alignItems: 'stretch', height: 26,
        borderRadius: 13, overflow: 'hidden',
        border: `1px solid ${accentHex}55`,
        background: `${accentHex}22`,
        maxWidth: 180, flexShrink: 0,
      }}
    >
      <div style={{ width: 4, flexShrink: 0, background: accentHex }} />
      <span
        className={`text-[11px] font-medium truncate ${textPrimary} ${item.completed ? 'line-through opacity-50' : ''}`}
        style={{ padding: '0 8px 0 5px', maxWidth: 164, display: 'flex', alignItems: 'center' }}
      >
        {renderTitle(item.title)}
      </span>
    </button>
  );
}

// ─── AllDayDeadlinePill ────────────────────────────────────────────────────────

// A deadline due this day, in the all-day row once its count is opened: the
// all-day pill's shape with a dashed edge, as deadlines wear everywhere. The
// ring completes the task (an Inbox task); the title opens it in the editor,
// as a deadline card does in the other views.
function AllDayDeadlinePill({ task, accentHex, textPrimary, onToggle, onOpen, t }) {
  return (
    <span
      data-list-deadline={task.id}
      style={{
        display: 'inline-flex', alignItems: 'center', height: 26,
        borderRadius: 13, overflow: 'hidden',
        border: `1px dashed ${accentHex}`,
        background: `${accentHex}14`,
        maxWidth: 200, flexShrink: 0,
      }}
    >
      <button
        type="button"
        data-list-deadline-complete={task.id}
        onClick={e => { e.stopPropagation(); onToggle(task.id); }}
        aria-label={t('sched.markComplete', 'Mark complete')}
        style={{ display: 'flex', alignItems: 'center', alignSelf: 'stretch', padding: '0 3px 0 6px', flexShrink: 0 }}
      >
        <span style={{
          width: 14, height: 14, borderRadius: '50%', border: `2px solid ${accentHex}`, display: 'block',
        }} />
      </button>
      <button
        type="button"
        data-list-deadline-open={task.id}
        onClick={e => { e.stopPropagation(); onOpen(task); }}
        className={`text-[11px] font-medium truncate ${textPrimary}`}
        style={{ padding: '0 9px 0 2px', maxWidth: 170, alignSelf: 'stretch', display: 'flex', alignItems: 'center' }}
        title={t('common.edit', 'Edit')}
      >
        <span className="truncate">{renderTitle(task.title)}</span>
      </button>
    </span>
  );
}

// ─── MobileListView ───────────────────────────────────────────────────────────

const MobileListView = ({ hideInboxHandle = false }) => {
  const {
    selectedDate, currentTime,
    tasks, setTasks, unscheduledTasks, setUnscheduledTasks,
    expandedRecurringTasks,
    calendarRef, mobileDateHeaderRef, use24HourClock,
    darkMode, cardBg, borderClass, textPrimary, textSecondary,
    formatTime, timeToMinutes, minutesToTime,
    getTasksForDate, getCalendarTasksForDate, getSeriesSummariesForDate, getContinuationsForDate, getTaskCalendarStyle,
    getDeadlineTasksForDate,
    toggleComplete, postponeTask, moveToInbox, openMobileEditTask,
    setExpandedNotesTaskId,
    pushUndo, playUISound,
    listEndOfDayTime,
    filteredUnscheduledTasks,
    isEventSkipped,
  } = useDayPlannerCtx();
  const { t } = useTranslation();

  const {
    routinesEnabled, todayRoutines, setTodayRoutines, routineCompletions, toggleRoutineCompletion,
    projects, hgVisibleProjects, enterHyperGlanceMode, setPendingEditProjectId, updateProject,
    getFrameInstancesForDate, computeAvailableSlots, setFrameContextMenu,
  } = useFeaturesCtx();

  // ── State ──────────────────────────────────────────────────────────────────
  const [showPast, setShowPast]       = useState(false);
  const [inboxOpen, setInboxOpen]     = useState(false);
  const [inboxPinned, setInboxPinned] = useState(false);
  const [dragTargetMin, setDragTargetMin] = useState(null);
  const [dragBlocked, setDragBlocked] = useState(false);
  const [activeDragTask, setActiveDragTask] = useState(null);
  const [listDragItem, setListDragItem]               = useState(null);
  const [listDragGhost, setListDragGhost]             = useState({ x: 0, y: 0 });
  const [listDragTargetAllDay, setListDragTargetAllDay] = useState(false);
  const [allDayExpanded, setAllDayExpanded] = useState(false);
  // The day's deadlines sit behind a count in the all-day row, as in the
  // collapsed desktop rows; a tap lays them out in the row.
  const [deadlinesOpen, setDeadlinesOpen] = useState(false);

  const nowRowRef       = useRef(null);
  const inboxPanelTop   = useRef(0);
  const listDragRef     = useRef({ active: false, item: null, startX: 0, startY: 0, timer: null, ignoreRoutineId: null, targetAllDay: false });
  const lastDragEndMs   = useRef(0); // suppress stale click after drag completes
  const dragRef         = useRef({ active: false, task: null, startX: 0, startY: 0 });
  const autoScrollRaf   = useRef(null);
  const dragTouchPos    = useRef({ x: 0, y: 0 });

  // ── Derived ────────────────────────────────────────────────────────────────
  const dateStr = dateToString(selectedDate);
  const isToday = dateStr === dateToString(new Date());
  const nowMin  = currentTime.getHours() * 60 + currentTime.getMinutes();

  // The day as the calendar filter leaves it (tags and hidden projects, #2307).
  // The read is in the deps, so toggling the filter redraws the list.
  const readDay = getCalendarTasksForDate || getTasksForDate;
  const allDayItems = useMemo(() =>
    readDay(selectedDate).filter(t => t.isAllDay && !t.isExample),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedDate, tasks, expandedRecurringTasks, readDay],
  );

  // A repeating project set to one chip a day (SeriesSummaryChip).
  // Inbox tasks due this day, as DAY's all-day row and MONTH read them: not
  // completed, and not for a day already past (those are overdue, in the Inbox).
  const deadlineTasks = useMemo(() =>
    getDeadlineTasksForDate ? getDeadlineTasksForDate(dateStr) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dateStr, unscheduledTasks, getDeadlineTasksForDate],
  );
  // Another day starts closed, and a count that reaches none closes.
  useEffect(() => { setDeadlinesOpen(false); }, [dateStr]);
  useEffect(() => { if (deadlineTasks.length === 0) setDeadlinesOpen(false); }, [deadlineTasks.length]);

  const allDaySeries = useMemo(() =>
    getSeriesSummariesForDate?.(selectedDate) || [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedDate, tasks, expandedRecurringTasks, getSeriesSummariesForDate],
  );

  // The tasks missed that day (#2261): records, listed among the day's own.
  // `missed` changes with what was missed, the filter and the project.
  const missed = useMissedRows();
  const allDayMissed = useMemo(() => missed.allDayOn(selectedDate), [missed, selectedDate]);
  const missedItems = useMemo(() => [
    ...missed.continuationsOn(selectedDate).map(c => ({
      _kind: 'missed', _row: c.task, _continuation: c,
      id: `continuation-${c.task.id}`, color: missedColor(c.task), startTime: '00:00', duration: c.minutes,
    })),
    ...missed.timedOn(selectedDate).map(row => ({
      _kind: 'missed', _row: row, id: row.id, color: missedColor(row), startTime: row.startTime, duration: row.duration,
    })),
  ], [missed, selectedDate]);

  const allDayRoutines = useMemo(() =>
    routinesEnabled && isToday
      ? todayRoutines.filter(r => r.isAllDay)
      : [],
    [routinesEnabled, isToday, todayRoutines],
  );

  const allDayAll = useMemo(() => [
    ...allDayItems.map(t => ({ ...t, _kind: t.imported && !t.isTaskCalendar ? 'calendar-event' : 'task' })),
    ...allDayRoutines.map(r => ({
      ...r,
      _kind: 'routine',
      _routineId: r.id,
      _completed: routineCompletions[r.id],
      id: `allday-routine-${r.id}`,
      title: r.name,
      isAllDay: true,
    })),
  ], [allDayItems, allDayRoutines, routineCompletions]);

  const scheduledTasks = useMemo(() =>
    readDay(selectedDate).filter(t => !t.isAllDay && !t.isExample),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedDate, tasks, expandedRecurringTasks, readDay],
  );

  const scheduledRoutines = useMemo(() =>
    routinesEnabled && isToday
      ? todayRoutines.filter(r => r.startTime && !r.isAllDay)
      : [],
    [routinesEnabled, isToday, todayRoutines],
  );

  const hgBars = useMemo(() => {
    const nowMin = isToday ? currentTime.getHours() * 60 + currentTime.getMinutes() : undefined;
    return getHGBarsForDate(hgVisibleProjects || [], dateStr, nowMin);
  }, [hgVisibleProjects, dateStr, isToday, currentTime]);

  // Frame range markers. Each renders as a compact header card at the frame's
  // start time; the tasks inside the frame stay ordinary list rows that simply
  // sort after it. duration spans the whole frame so past-hiding tracks the
  // frame's END (the segment builder never advances the cursor past the start).
  const dayFrames = useMemo(() => getFrameInstancesForDate(selectedDate), [getFrameInstancesForDate, selectedDate]);
  const frameItems = useMemo(() =>
    dayFrames.map(f => ({
      _kind: 'frame',
      id: `frame-${f.frameId}`,
      frame: f,
      label: f.label,
      startTime: f.start,
      duration: Math.max(0, timeToMinutes(f.end) - timeToMinutes(f.start)),
    })),
  [dayFrames, timeToMinutes]);

  // The previous date's tasks still running after midnight (#2278): drawn
  // from 00:00 for the minutes they run into this date, as the other
  // timelines draw them (App's getContinuationsForDate, the same filtered
  // read as the rest of this list). Each is busy time: the gaps and the Now
  // row step around it as around a task. Not this date's task: the item
  // carries the real row in `_continuation.task`, and every action takes it.
  const continuationItems = useMemo(() =>
    (getContinuationsForDate ? getContinuationsForDate(selectedDate) : [])
      .filter(c => !c.task.isExample)
      .map(c => ({
        _kind: 'continuation',
        _continuation: c,
        id: `continuation-${c.task.id}`,
        title: c.task.title,
        completed: !!c.task.completed,
        startTime: '00:00',
        duration: c.minutes,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedDate, tasks, expandedRecurringTasks, getContinuationsForDate],
  );

  // Combine and sort all scheduled items. Frames come first so the stable sort
  // places a frame header BEFORE tasks that start at the same minute; a
  // continuation began the day before, so it comes before both.
  const allItems = useMemo(() => {
    const items = [
      ...continuationItems,
      ...frameItems,
      ...missedItems,
      ...scheduledTasks.map(t => ({ ...t, _kind: t.imported && !t.isTaskCalendar ? 'calendar-event' : 'task' })),
      ...scheduledRoutines.map(r => ({ ...r, _kind: 'routine', _routineId: r.id, id: `routine-${r.id}`, title: r.name, startTime: r.startTime })),
      ...hgBars.map(bar => {
        const hg = bar.project.hyperglance;
        const rawTime = hg.scheduledTimeOverrides?.[bar.date] || hg.scheduledTime || '0:0';
        const [h, m] = rawTime.split(':').map(Number);
        const normalizedTime = `${String(h).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
        const duration = hg.scheduledDurationOverrides?.[bar.date] || hg.scheduledDuration || 60;
        return { ...bar, _kind: 'hg-session', id: `hg-${bar.project.id}`, startTime: normalizedTime, duration };
      }),
    ];
    return items.sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  }, [continuationItems, frameItems, missedItems, scheduledTasks, scheduledRoutines, hgBars, timeToMinutes]);

  // A skipped event (#2554) stays in the list, drawn as skipped, but it is
  // not busy time: it is never in progress or next, and the gaps and the
  // overlap count step over it as over a frame. A missed task likewise.
  const isSkippedItem = useCallback(
    (item) => item._kind === 'missed' || (item._kind === 'calendar-event' && !!isEventSkipped?.(item)),
    [isEventSkipped],
  );

  const isItemPast = useCallback((item) => {
    if (!isToday) return false;
    const endMin = timeToMinutes(item.startTime) + (item.duration || 30);
    return endMin <= nowMin;
  }, [isToday, nowMin, timeToMinutes]);

  const pastItems   = useMemo(() => allItems.filter(isItemPast),   [allItems, isItemPast]);
  const futureItems = useMemo(() => allItems.filter(i => !isItemPast(i)), [allItems, isItemPast]);
  const visibleItems = showPast ? allItems : futureItems;

  // Item currently in progress (overlaps nowMin). Frames span hours and would
  // otherwise shadow the actual in-progress task, so they're excluded.
  const inProgressItem = useMemo(() => {
    if (!isToday) return null;
    return allItems.find(item => {
      if (item._kind === 'frame') return false;
      if (isSkippedItem(item)) return false;
      const s = timeToMinutes(item.startTime);
      return nowMin >= s && nowMin < s + (item.duration || 30);
    });
  }, [allItems, isToday, nowMin, timeToMinutes, isSkippedItem]);

  // Next non-completed item starting after now
  const nextItem = useMemo(() => {
    return futureItems.find(i => {
      if (timeToMinutes(i.startTime) <= nowMin) return false; // skip in-progress
      if (i._kind === 'routine')        return !routineCompletions[i._routineId];
      // Frames are blocks of time, not events — the Now marker counts down to
      // the next actionable item, so frame headers are skipped.
      if (i._kind === 'frame')          return false;
      if (i._kind === 'missed')         return false;
      if (i._kind === 'calendar-event') return !isSkippedItem(i);
      return !i.completed;
    });
  }, [futureItems, routineCompletions, nowMin, timeToMinutes, isSkippedItem]);

  // Inbox tasks — mirror the same filtered/sorted list shown in the Inbox tab
  const inboxTasks = useMemo(() =>
    filteredUnscheduledTasks.filter(t => !t.isExample),
    [filteredUnscheduledTasks],
  );

  // ── Conflict helpers ───────────────────────────────────────────────────────
  const isBlockedByRoutine = useCallback((startMin, durMin, ignoreRoutineId = null) => {
    const endMin = startMin + durMin;
    return scheduledRoutines.some(r => {
      if (ignoreRoutineId && r.id === ignoreRoutineId) return false;
      const s = timeToMinutes(r.startTime);
      const e = s + (r.duration || 30);
      return startMin < e && endMin > s;
    });
  }, [scheduledRoutines, timeToMinutes]);

  const getSnapMin = useCallback((rawMin, durMin, ignoreRoutineId = null) => {
    const base = Math.round(rawMin / 15) * 15;
    for (let d = 0; d <= 24 * 60; d += 15) {
      const fwd = base + d;
      if (fwd >= 0 && fwd + durMin <= 24 * 60 && !isBlockedByRoutine(fwd, durMin, ignoreRoutineId)) return fwd;
      if (d > 0) {
        const bck = base - d;
        if (bck >= 0 && !isBlockedByRoutine(bck, durMin, ignoreRoutineId)) return bck;
      }
    }
    return base;
  }, [isBlockedByRoutine]);

  // ── Drag handlers ──────────────────────────────────────────────────────────
  const handleInboxTouchStart = useCallback((e, task) => {
    const t = e.touches[0];
    dragRef.current = { active: false, task, startX: t.clientX, startY: t.clientY };
  }, []);

  const handleInboxTouchMove = useCallback((e) => {
    const state = dragRef.current;
    if (!state.task) return;
    const t = e.touches[0];
    const dx = t.clientX - state.startX;
    const dy = t.clientY - state.startY;

    if (!state.active && Math.sqrt(dx * dx + dy * dy) > 8) {
      state.active = true;
      setActiveDragTask(state.task);
      setInboxPinned(true);
    }
    if (!state.active) return;
    e.preventDefault();

    // Find drop target — gap row preferred, item row fallback (tasks can conflict freely)
    const el = document.elementFromPoint(t.clientX, t.clientY);
    const gapEl = el?.closest('[data-gap-from]');
    if (gapEl) {
      const rect = gapEl.getBoundingClientRect();
      const fromMin = parseInt(gapEl.dataset.gapFrom, 10);
      const toMin   = parseInt(gapEl.dataset.gapTo, 10);
      const frac    = Math.max(0, Math.min(1, (t.clientY - rect.top) / rect.height));
      const rawMin  = fromMin + frac * (toMin - fromMin);
      const durMin  = state.task.duration || 30;
      const snapped = getSnapMin(rawMin, durMin);
      setDragTargetMin(snapped);
      setDragBlocked(isBlockedByRoutine(snapped, durMin));
    } else {
      const itemEl = el?.closest('[data-item-startmin]');
      if (itemEl) {
        setDragTargetMin(parseInt(itemEl.dataset.itemStartmin, 10));
        setDragBlocked(false); // tasks can conflict with any existing item
      } else {
        setDragTargetMin(null);
        setDragBlocked(false);
      }
    }
  }, [getSnapMin, isBlockedByRoutine]);

  const handleInboxTouchEnd = useCallback(() => {
    const state = dragRef.current;
    if (state.active && dragTargetMin !== null && !dragBlocked) {
      pushUndo({ key: 'scheduled', taskId: state.task.id });
      setTasks(prev => [...prev, {
        ...state.task,
        date: dateStr,
        startTime: minutesToTime(dragTargetMin),
        duration: state.task.duration || 30,
        color: state.task.color || 'bg-blue-500',
        isAllDay: false,
        transitionId: crypto.randomUUID(),
      }]);
      setUnscheduledTasks(prev => prev.filter(t => t.id !== state.task.id));
      playUISound('pop');
    }
    dragRef.current = { active: false, task: null };
    setActiveDragTask(null);
    setInboxPinned(false);
    setDragTargetMin(null);
    setDragBlocked(false);
    if (!inboxOpen) setInboxOpen(false);
  }, [dragTargetMin, dragBlocked, minutesToTime, dateStr, pushUndo,
      setTasks, setUnscheduledTasks, playUISound, inboxOpen]);

  // ── Auto-scroll during list-item drag ─────────────────────────────────────
  const stopAutoScroll = useCallback(() => {
    if (autoScrollRaf.current) {
      cancelAnimationFrame(autoScrollRaf.current);
      autoScrollRaf.current = null;
    }
  }, []);

  const startAutoScroll = useCallback(() => {
    if (autoScrollRaf.current) return;
    const ZONE = 80;      // px from edge where auto-scroll activates
    const MAX_SPEED = 14; // px per frame at the very edge
    const tick = () => {
      const container = calendarRef?.current;
      if (!container || !listDragRef.current.active) {
        autoScrollRaf.current = null;
        return;
      }
      const rect = container.getBoundingClientRect();
      const y = dragTouchPos.current.y;
      const distTop = y - rect.top;
      const distBot = rect.bottom - y;
      if (distTop >= 0 && distTop < ZONE) {
        container.scrollTop -= Math.round((1 - distTop / ZONE) * MAX_SPEED);
      } else if (distBot >= 0 && distBot < ZONE) {
        container.scrollTop += Math.round((1 - distBot / ZONE) * MAX_SPEED);
      }
      autoScrollRaf.current = requestAnimationFrame(tick);
    };
    autoScrollRaf.current = requestAnimationFrame(tick);
  }, [calendarRef]);

  // Stop auto-scroll if component unmounts mid-drag
  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);

  // Block native scroll during active list-item drag so the ghost and drop
  // targets stay stable. Auto-scroll handles reaching off-screen targets.
  useEffect(() => {
    const handler = (e) => {
      if (listDragRef.current.active) e.preventDefault();
    };
    document.addEventListener('touchmove', handler, { passive: false });
    return () => document.removeEventListener('touchmove', handler);
  }, []);

  // ── List-item drag handlers ────────────────────────────────────────────────
  const handleListItemTouchStart = useCallback((e, item) => {
    if (item._kind === 'calendar-event' || item._kind === 'frame' || item._kind === 'missed') return;
    if (isHeldByTaskCalendar(item)) return; // the server holds its time (#2661)
    const t = e.touches[0];
    const ref = listDragRef.current;
    ref.item = item;
    ref.startX = t.clientX;
    ref.startY = t.clientY;
    ref.active = false;
    ref.ignoreRoutineId = item._kind === 'routine' ? item._routineId : null;
    ref.timer = setTimeout(() => {
      triggerHaptic('light');
      ref.active = true;
      dragTouchPos.current = { x: t.clientX, y: t.clientY };
      setListDragItem(item);
      setListDragGhost({ x: t.clientX, y: t.clientY });
      startAutoScroll();
    }, 400);
  }, [startAutoScroll]);

  const handleListItemTouchMove = useCallback((e) => {
    const state = listDragRef.current;
    if (!state.item) return;
    const t = e.touches[0];
    const dx = t.clientX - state.startX;
    const dy = t.clientY - state.startY;

    if (!state.active) {
      // Cancel long-press if user scrolls before threshold
      if (Math.sqrt(dx * dx + dy * dy) > 6) {
        clearTimeout(state.timer);
        state.item = null;
      }
      return;
    }
    // Allow native scroll — auto-scroll loop handles edge scrolling during drag
    dragTouchPos.current = { x: t.clientX, y: t.clientY };
    setListDragGhost({ x: t.clientX, y: t.clientY });

    const el = document.elementFromPoint(t.clientX, t.clientY);
    const gapEl = el?.closest('[data-gap-from]');
    if (gapEl) {
      listDragRef.current.targetAllDay = false;
      setListDragTargetAllDay(false);
      const rect = gapEl.getBoundingClientRect();
      const fromMin = parseInt(gapEl.dataset.gapFrom, 10);
      const toMin   = parseInt(gapEl.dataset.gapTo, 10);
      const frac    = Math.max(0, Math.min(1, (t.clientY - rect.top) / rect.height));
      const rawMin  = fromMin + frac * (toMin - fromMin);
      const durMin  = state.item.duration || 30;
      const isDraggingRoutine = state.item._kind === 'routine';
      // Routines can overlap other routines — skip snap-away and conflict check
      const snapped = isDraggingRoutine
        ? Math.round(rawMin / 15) * 15
        : getSnapMin(rawMin, durMin, state.ignoreRoutineId);
      setDragTargetMin(snapped);
      setDragBlocked(!isDraggingRoutine && isBlockedByRoutine(snapped, durMin, state.ignoreRoutineId));
    } else {
      const itemEl = el?.closest('[data-item-startmin]');
      if (itemEl) {
        listDragRef.current.targetAllDay = false;
        setListDragTargetAllDay(false);
        const targetMin = parseInt(itemEl.dataset.itemStartmin, 10);
        const durMin = state.item.duration || 30;
        const isDraggingRoutine = state.item._kind === 'routine';
        setDragTargetMin(targetMin);
        setDragBlocked(!isDraggingRoutine && isBlockedByRoutine(targetMin, durMin, state.ignoreRoutineId));
      } else {
        // Check all-day drop zone — only for non-allday tasks and routines
        const allDayEl = el?.closest('[data-allday-drop]');
        const canDropAllDay = allDayEl
          && !state.item.isAllDay
          && (state.item._kind === 'task' || state.item._kind === 'routine');
        listDragRef.current.targetAllDay = !!canDropAllDay;
        setListDragTargetAllDay(!!canDropAllDay);
        setDragTargetMin(null);
        setDragBlocked(false);
      }
    }
  }, [getSnapMin, isBlockedByRoutine]);

  const handleListItemTouchEnd = useCallback(() => {
    stopAutoScroll();
    const state = listDragRef.current;
    clearTimeout(state.timer);

    if (state.active && state.targetAllDay) {
      // Timed item dropped onto all-day zone
      const item = state.item;
      // A routine is not in the undo snapshot, so only a task's drop is a
      // step (a routine's drag on desktop is not one either).
      if (item._kind === 'task') {
        pushUndo({ key: 'moved', taskId: item.id });
        setTasks(prev => prev.map(t => t.id === item.id
          ? { ...t, isAllDay: true, startTime: undefined, transitionId: crypto.randomUUID() }
          : t
        ));
      } else if (item._kind === 'routine') {
        setTodayRoutines(prev => prev.map(r =>
          r.id === item._routineId
            ? { ...r, isAllDay: true, startTime: undefined, lastModified: new Date().toISOString() }
            : r
        ));
      }
      playUISound('pop');
    } else if (state.active && dragTargetMin !== null && !dragBlocked) {
      // Item dropped onto a timed slot (from either timed or all-day)
      const item = state.item;
      const newTime = minutesToTime(dragTargetMin);
      if (item._kind === 'task') {
        pushUndo({ key: 'moved', taskId: item.id });
        setTasks(prev => prev.map(t => t.id === item.id
          ? { ...t, startTime: newTime, isAllDay: false, date: item.date || dateStr, transitionId: crypto.randomUUID() }
          : t
        ));
      } else if (item._kind === 'routine') {
        setTodayRoutines(prev => prev.map(r =>
          r.id === item._routineId
            ? { ...r, startTime: newTime, isAllDay: false, lastModified: new Date().toISOString() }
            : r
        ));
      } else if (item._kind === 'hg-session') {
        const hg = item.project.hyperglance;
        updateProject(item.project.id, {
          hyperglance: {
            ...hg,
            scheduledTimeOverrides: { ...(hg.scheduledTimeOverrides || {}), [dateStr]: newTime },
          },
        });
      }
      playUISound('pop');
      lastDragEndMs.current = Date.now();
    }

    listDragRef.current = { active: false, item: null, startX: 0, startY: 0, timer: null, ignoreRoutineId: null, targetAllDay: false };
    setListDragItem(null);
    setListDragTargetAllDay(false);
    setDragTargetMin(null);
    setDragBlocked(false);
  }, [stopAutoScroll, dragTargetMin, dragBlocked, minutesToTime, pushUndo,
      setTasks, setTodayRoutines, updateProject, dateStr, playUISound, setListDragTargetAllDay]);

  // ── Scroll to "now" on mount / date change ─────────────────────────────────
  // The scroll container is SHARED with the grid view, whose 24h canvas is far
  // taller than the list — a view switch inherits the grid's scrollTop, which
  // the shorter list clamps to its bottom. So this must always normalize, not
  // just when a dedicated now row exists: without one (a block is in progress,
  // so the list STARTS with it — or another day, which starts at its first
  // item), the top of the list already is "now" and 0 is the right target.
  // So it is while the earlier items are folded away: above the now row
  // there is only the ALL DAY row and the "Show N earlier" row, which
  // scrolling to now would tuck under the header. Read through a ref, so
  // unfolding them does not scroll the list.
  const showPastRef = useRef(showPast);
  showPastRef.current = showPast;
  useEffect(() => {
    if (!calendarRef?.current) return;
    const timer = setTimeout(() => {
      const container = calendarRef.current;
      if (!container) return;
      const nowEl = isToday && showPastRef.current ? nowRowRef.current : null;
      if (!nowEl) {
        container.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }
      const cRect  = container.getBoundingClientRect();
      const nRect  = nowEl.getBoundingClientRect();
      const target = container.scrollTop + (nRect.top - cRect.top) - 32;
      container.scrollTo({ top: Math.max(0, target), behavior: 'auto' });
    }, 60);
    return () => clearTimeout(timer);
  }, [dateStr, isToday, calendarRef]);


  // ── Segment builder ────────────────────────────────────────────────────────
  const segments = useMemo(() => {
    const segs = [];
    const items = visibleItems;

    // A gap is cut where busy time starts and ends, each piece still a drop
    // target. Not past the end-of-day line, which ends the list's last gap.
    const busy = busySpans(dayFrames);
    const pushGap = (id, fromMin, toMin, eodAt = null) => {
      const cut = eodAt !== null && eodAt > fromMin && eodAt < toMin ? eodAt : toMin;
      const pieces = splitAtBusy(fromMin, cut, busy);
      pieces.forEach((piece, i) => {
        const last = i === pieces.length - 1;
        segs.push({
          type: 'gap', id: last ? id : `${id}-${i}`,
          fromMin: piece.from, toMin: last ? toMin : piece.to, busy: piece.busy,
        });
      });
    };

    // '00:00' means midnight = end of day, treat as 1440 min
    const eodMin = listEndOfDayTime
      ? (listEndOfDayTime === '00:00' ? 1440 : timeToMinutes(listEndOfDayTime))
      : null;

    if (items.length === 0) {
      // Empty day: still emit a trailing gap so the EOD marker (and draggable
      // area) appears even when nothing is scheduled.
      const cursor = isToday ? nowMin : 0;
      const trailEnd = eodMin !== null && eodMin > cursor + 30
        ? (eodMin === 1440 ? eodMin : eodMin + 30)
        : cursor + 30;
      pushGap('gap-trail', cursor, trailEnd, eodMin);
      return segs;
    }

    let cursor = isToday ? Math.min(nowMin, timeToMinutes(items[0]?.startTime ?? '00:00')) : timeToMinutes(items[0]?.startTime ?? '00:00');
    let pendingMultiRoutine = null;

    const flushMultiRoutine = () => {
      if (!pendingMultiRoutine) return;
      const { startMin, items: rItems } = pendingMultiRoutine;
      const endMin = rItems.reduce((max, r) => Math.max(max, startMin + (r.duration || 30)), startMin);
      const rowCount = Math.ceil(rItems.length / 2);
      segs.push({ type: 'multi-routine', id: `mr-${startMin}`, startMin, items: rItems, rowCount });
      cursor = Math.max(cursor, endMin);
      pendingMultiRoutine = null;
    };

    items.forEach((item, idx) => {
      const startMin = timeToMinutes(item.startTime);
      const durMin   = item.duration || 30;
      const endMin   = startMin + durMin;

      // Same-time routine: accumulate into multi-routine group
      if (item._kind === 'routine' && pendingMultiRoutine && startMin === pendingMultiRoutine.startMin) {
        pendingMultiRoutine.items.push(item);
        return;
      }

      // Flush any pending multi-routine group before processing this item
      flushMultiRoutine();

      // Frame header: emit at its start but advance the cursor only TO the
      // start, never past it. The frame's interior must stay "unoccupied" so
      // its free spans keep rendering as schedulable gap/drag targets. No
      // overlap segment either — a frame doesn't occupy time. Nor does a
      // skipped event (#2554): its time reads as free, as on the timelines.
      if (item._kind === 'frame' || isSkippedItem(item)) {
        if (startMin - cursor >= 5) {
          pushGap(`gap-${idx}`, cursor, startMin);
        }
        segs.push({ type: 'item', id: item.id, item, startMin, endMin: startMin });
        cursor = Math.max(cursor, startMin);
        return;
      }

      const gapMin = startMin - cursor;
      if (gapMin >= 5) {
        pushGap(`gap-${idx}`, cursor, startMin);
      } else if (gapMin < 0) {
        const overlapMin = Math.round(-gapMin);
        if (overlapMin >= 1) segs.push({ type: 'overlap', id: `overlap-${idx}`, overlapMin });
      }

      if (item._kind === 'routine') {
        pendingMultiRoutine = { startMin, items: [item] };
      } else {
        segs.push({ type: 'item', id: item.id, item, startMin, endMin });
        cursor = Math.max(cursor, endMin);
      }
    });

    flushMultiRoutine();


    // Trailing gap: extend to end-of-day time if set, otherwise 30-min buffer.
    // Midnight (1440) gets no trailing buffer — nothing to schedule after midnight.
    const trailEnd = eodMin !== null && eodMin > cursor + 30
      ? (eodMin === 1440 ? eodMin : eodMin + 30)
      : cursor + 30;
    pushGap('gap-trail', cursor, trailEnd, eodMin);
    return segs;
  }, [visibleItems, dayFrames, isToday, nowMin, timeToMinutes, listEndOfDayTime, isSkippedItem]);

  // Page background colour — used behind markers (checkbox fill) and long-gap dashed overlays
  const pageBg = darkMode ? '#1f2937' : '#ffffff';

  // Single continuous background spine gradient covering the visible time range
  const bgSpineGradient = useMemo(() => {
    const startMin = isToday
      ? Math.min(nowMin, segments[0]?.fromMin ?? segments[0]?.startMin ?? nowMin)
      : (segments[0]?.fromMin ?? segments[0]?.startMin ?? 0);
    const lastSeg = segments[segments.length - 1];
    const endMin = lastSeg?.toMin ?? lastSeg?.endMin ?? (startMin + 120);
    const range = Math.max(endMin - startMin, 1);
    const stops = [0, 0.25, 0.5, 0.75, 1].map(t => {
      const min = startMin + t * range;
      return `${spineColorAt(min)} ${(t * 100).toFixed(0)}%`;
    });
    return `linear-gradient(to bottom, ${stops.join(', ')})`;
  }, [segments, isToday, nowMin]);

  // The fade around each marker is NOT computed here: every marker renders a
  // MarkerHalo (a soft pageBg disc) between the spine line and itself, so the
  // fade is positioned by the marker's own layout. No y-offset bookkeeping —
  // rows of any height, in any order, can't desync the spine.

  // ── Render helpers ─────────────────────────────────────────────────────────
  const getAccentHex = (item) => {
    if (item._kind === 'calendar-event') {
      const s = getTaskCalendarStyle(item, darkMode);
      return s?.backgroundColor || '#6b7280';
    }
    if (item._kind === 'routine')    return darkMode ? '#14b8a6' : '#0d9488';
    if (item._kind === 'hg-session') return item.project.hyperglance.color || '#4f46e5';
    return taskColorToHex(item.color) || '#3b82f6';
  };

  // Click guards — suppress the stale click event that fires after a drag completes
  const safeToggleComplete = useCallback((id) => {
    if (Date.now() - lastDragEndMs.current < 400) return;
    toggleComplete(id);
  }, [toggleComplete]);
  // A deadline task is an Inbox task: completed as one, opened as one.
  const safeToggleDeadline = useCallback((id) => {
    if (Date.now() - lastDragEndMs.current < 400) return;
    toggleComplete(id, true);
  }, [toggleComplete]);
  const openDeadline = useCallback((task) => openMobileEditTask(task, true), [openMobileEditTask]);
  const safeToggleRoutine = useCallback((id) => {
    if (Date.now() - lastDragEndMs.current < 400) return;
    toggleRoutineCompletion(id);
  }, [toggleRoutineCompletion]);

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div style={{ WebkitUserSelect: 'none', userSelect: 'none' }}>
      {/* ── All-day section ── */}
      {(allDayItems.length > 0 || allDaySeries.length > 0 || allDayRoutines.length > 0 || deadlineTasks.length > 0 || allDayMissed.length > 0 || listDragItem) && (() => {
        const VISIBLE = 5;
        const allItems = [
          ...allDayItems.map(t => ({ kind: 'task', data: t })),
          ...allDaySeries.map(s => ({ kind: 'series', data: s })),
          ...allDayMissed.map(row => ({ kind: 'missed', data: row })),
          ...allDayRoutines.map(r => ({ kind: 'routine', data: r })),
        ];
        const visible = allDayExpanded ? allItems : allItems.slice(0, VISIBLE);
        const overflow = allItems.length - VISIBLE;
        return (
          <div
            data-allday-drop="true"
            className={`border-b ${borderClass} px-3 py-2`}
            style={{
              outline: listDragTargetAllDay ? '2px solid #22c55e' : undefined,
              outlineOffset: '-2px',
              background: listDragTargetAllDay ? (darkMode ? '#14532d33' : '#dcfce7cc') : undefined,
              transition: 'background 0.15s',
            }}
          >
            {/* Single flex-wrap row: label + all pills/chips */}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
              <span className={`text-[9px] font-bold uppercase tracking-widest flex-shrink-0 ${textSecondary}`}
                style={{ marginRight: 2 }}>
                {t('task.allDay')}
              </span>
              {allItems.length === 0 && deadlineTasks.length === 0 && listDragItem && (
                <span className={`text-[10px] ${textSecondary} opacity-50`}>{t('task.dropToAllDay')}</span>
              )}
              {/* The day's deadlines: a count first, like the collapsed desktop
                  rows; opened, each one as a pill to tick off or open. They do
                  not count toward the row's own "+N". */}
              {deadlineTasks.length > 0 && (
                <button
                  type="button"
                  data-list-deadline-count
                  aria-expanded={deadlinesOpen}
                  onClick={() => setDeadlinesOpen(open => !open)}
                  className={`flex items-center gap-0.5 text-[11px] font-semibold px-2 rounded-full flex-shrink-0
                    ${darkMode ? 'bg-red-800/60 text-red-200' : 'bg-red-100 text-red-700'}`}
                  style={{ height: 26 }}
                >
                  {t('sched.deadlineCount', { count: deadlineTasks.length })}
                  {deadlinesOpen ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                </button>
              )}
              {deadlinesOpen && deadlineTasks.map(task => (
                <AllDayDeadlinePill
                  key={`deadline-${task.id}`}
                  task={task}
                  accentHex={taskColorToHex(task.color) || '#ef4444'}
                  textPrimary={textPrimary}
                  onToggle={safeToggleDeadline}
                  onOpen={openDeadline}
                  t={t}
                />
              ))}
              {visible.map(({ kind, data }) => {
                if (kind === 'task') {
                  const draggable = { ...data, _kind: data.imported && !data.isTaskCalendar ? 'calendar-event' : 'task' };
                  const isDragging = listDragItem?.id === data.id;
                  return (
                    <div
                      key={data.id}
                      onTouchStart={e => handleListItemTouchStart(e, draggable)}
                      onTouchMove={handleListItemTouchMove}
                      onTouchEnd={handleListItemTouchEnd}
                      style={{ opacity: isDragging ? 0.25 : 1, transition: 'opacity 0.15s', display: 'inline-flex' }}
                    >
                      <AllDayTaskPill
                        item={data}
                        accentHex={taskColorToHex(data.color) || '#3b82f6'}
                        textPrimary={textPrimary}
                        toggleComplete={safeToggleComplete}
                      />
                    </div>
                  );
                }
                if (kind === 'series') {
                  return <SeriesSummaryChip key={`series-${data.projectId}`} summary={data} />;
                }
                if (kind === 'missed') return <MissedChip key={data.id} item={data} />;
                // routine
                const item = { ...data, _kind: 'routine', _routineId: data.id, _completed: routineCompletions[data.id], id: `allday-routine-${data.id}`, title: data.name, isAllDay: true };
                const isDragging = listDragItem?.id === item.id;
                return (
                  <div
                    key={item.id}
                    onTouchStart={e => handleListItemTouchStart(e, item)}
                    onTouchMove={handleListItemTouchMove}
                    onTouchEnd={handleListItemTouchEnd}
                    style={{ opacity: isDragging ? 0.25 : 1, transition: 'opacity 0.15s', display: 'inline-flex' }}
                  >
                    <RoutineChip
                      routine={data}
                      completed={!!routineCompletions[data.id]}
                      onToggle={safeToggleRoutine}
                      darkMode={darkMode}
                      compact
                    />
                  </div>
                );
              })}
              {!allDayExpanded && overflow > 0 && (
                <button
                  onClick={() => setAllDayExpanded(true)}
                  className={`flex items-center gap-0.5 text-[11px] font-medium px-2 rounded-full flex-shrink-0
                    ${darkMode ? 'bg-white/15 text-white/70' : 'bg-black/[0.09] text-black/60'}`}
                  style={{ height: 26 }}
                >
                  +{overflow} <ChevronDown size={10} />
                </button>
              )}
              {allDayExpanded && allItems.length > VISIBLE && (
                <button
                  onClick={() => setAllDayExpanded(false)}
                  className={`flex items-center text-[11px] font-medium px-2 rounded-full flex-shrink-0
                    ${darkMode ? 'bg-white/15 text-white/70' : 'bg-black/[0.09] text-black/60'}`}
                  style={{ height: 26 }}
                >
                  <ChevronUp size={10} />
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── Expand-past row ── */}
      {isToday && pastItems.length > 0 && (
        <button
          onClick={() => setShowPast(v => !v)}
          className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium ${textSecondary} border-b ${borderClass} ${darkMode ? 'hover:bg-white/5 active:bg-white/10' : 'hover:bg-black/5 active:bg-black/8'} transition-colors`}
        >
          {showPast ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          {showPast
            ? t('mobileList.hideEarlierItems', { defaultValue: 'Hide earlier items' })
            : t('mobileList.showEarlierItems', {
              count: pastItems.length,
              defaultValue_one: 'Show {{count}} earlier item',
              defaultValue_other: 'Show {{count}} earlier items',
            })}
        </button>
      )}

      {/* ── Timed body — single continuous background spine ── */}
      <div style={{ position: 'relative' }}>
        {/* One unbroken spine line behind all rows */}
        {(visibleItems.length > 0 || (isToday && !inProgressItem)) && (
          <div
            style={{
              position: 'absolute', top: 0, bottom: 0, zIndex: 0, pointerEvents: 'none',
              left: TIME_COL_W + SPINE_COL_W / 2 - 1,
              width: 2,
              background: bgSpineGradient,
            }}
          />
        )}

        {/* Padding above "now" */}
        {isToday && !inProgressItem && <div style={{ height: 16 }} />}

        {/* Now row */}
        {isToday && !inProgressItem && (
          <div ref={nowRowRef}>
            <NowRow
              nowMin={nowMin}
              nextItem={nextItem}
              formatTime={formatTime}
              textSecondary={textSecondary}
              darkMode={darkMode}
              use24HourClock={use24HourClock}
              pageBg={pageBg}
            />
          </div>
        )}

        {/* Padding below "now" */}
        {isToday && !inProgressItem && visibleItems.length > 0 && <div style={{ height: 12 }} />}

        {/* Empty state */}
        {visibleItems.length === 0 && (
          <div className={`flex flex-col items-center justify-center py-16 ${textSecondary}`}>
            {isToday && pastItems.length > 0 ? (
              <>
                <p className="text-sm font-medium">{t('app.nothingLeftToday')}</p>
                <p className="text-xs mt-1 opacity-60">{t('mobileList.allDoneHint', { defaultValue: 'All done — or tap + to add more' })}</p>
              </>
            ) : (
              <>
                <p className="text-sm">{t('app.noItemsScheduled')}</p>
                {isToday && <p className="text-xs mt-1 opacity-60">{t('mobileList.addTaskHint', { defaultValue: 'Tap + to add a task' })}</p>}
              </>
            )}
          </div>
        )}

        {/* Segment list */}
        {(() => {
          const eodMin = listEndOfDayTime
            ? (listEndOfDayTime === '00:00' ? 1440 : timeToMinutes(listEndOfDayTime))
            : null;
          return segments.map(seg => {
        if (seg.type === 'gap') {
          const midMin = Math.round((seg.fromMin + seg.toMin) / 2);
          return (
            <GapRow
              key={seg.id}
              fromMin={seg.fromMin}
              toMin={seg.toMin}
              busy={seg.busy}
              spineColour={spineColorAt(midMin)}
              textSecondary={textSecondary}
              formatTime={formatTime}
              minutesToTime={minutesToTime}
              dragTargetMin={dragTargetMin}
              dragBlocked={dragBlocked}
              darkMode={darkMode}
              pageBg={pageBg}
              eodMarkerMin={seg.id === 'gap-trail' ? eodMin : null}
            />
          );
        }

        if (seg.type === 'overlap') {
          return <OverlapRow key={seg.id} overlapMin={seg.overlapMin} textSecondary={textSecondary} />;
        }

        if (seg.type === 'multi-routine') {
          const { startMin, items: rItems } = seg;
          const sc = spineColorAt(startMin);
          // Split into rows of 2; each row gets its own spine dot + connector
          const rows = [];
          for (let i = 0; i < rItems.length; i += 2) rows.push(rItems.slice(i, i + 2));
          return (
            <div key={seg.id}>
              {rows.map((rowItems, rowIdx) => {
                const rowCompleted = rowItems.every(r => !!routineCompletions[r._routineId]);
                return (
                  <Row
                    key={rowIdx}
                    timeLabel={rowIdx === 0 ? formatTime(rItems[0].startTime) : null}
                    spineColour={sc}
                    spineStyle="solid"
                    marker={<SpineMarker kind="routine" colour="#14b8a6" completed={rowCompleted} pageBg={pageBg} />}
                    cardHeight={ROUTINE_H}
                    accentHex="#14b8a6"
                    pageBg={pageBg}
                    noConnector={rowCompleted}
                  >
                    <div style={{ display: 'flex', gap: 4, marginTop: 4, marginBottom: 4, minWidth: 0 }}>
                      {rowItems.map(item => {
                        const isDragging = listDragItem?.id === item.id;
                        return (
                          <div
                            key={item.id}
                            data-item-startmin={startMin}
                            data-item-dur={item.duration || 30}
                            onTouchStart={e => handleListItemTouchStart(e, item)}
                            onTouchMove={handleListItemTouchMove}
                            onTouchEnd={handleListItemTouchEnd}
                            style={{ flex: 1, minWidth: 0, opacity: isDragging ? 0.25 : 1, transition: 'opacity 0.15s' }}
                          >
                            <RoutineChip
                              routine={item}
                              completed={!!routineCompletions[item._routineId]}
                              onToggle={() => safeToggleRoutine(item._routineId)}
                              darkMode={darkMode}
                              stretch
                            />
                          </div>
                        );
                      })}
                    </div>
                  </Row>
                );
              })}
            </div>
          );
        }


        if (seg.type === 'item') {
          const { item, startMin } = seg;

          if (item._kind === 'frame') {
            const frame = item.frame;
            const borderColor = frameBorderColor(frame.color, darkMode);
            const availableSlots = computeAvailableSlots(frame, selectedDate);
            const totalAvail = availableSlots.reduce((sum, s) => sum + s.minutes, 0);
            const availStr = durLabel(totalAvail, t);
            const frameStartMin = timeToMinutes(frame.start);
            const frameEndMin = timeToMinutes(frame.end);
            const taskCount = scheduledTasks.filter(t => {
              const s = timeToMinutes(t.startTime);
              return s >= frameStartMin && s < frameEndMin;
            }).length;
            const isPast = isItemPast(item);
            // Same menu as GRID's long-press. Tap opens it too — frames aren't
            // editable or draggable here, so tap is otherwise dead, and
            // long-press alone is undiscoverable.
            const openMenu = (e) => {
              e.preventDefault();
              setFrameContextMenu({ x: e.clientX, y: e.clientY, frameId: frame.frameId, dateStr });
            };
            return (
              <div key={seg.id}>
                <Row
                  timeLabel={formatTime(item.startTime)}
                  spineColour={spineColorAt(startMin)}
                  spineStyle="solid"
                  marker={null}
                  cardHeight={FRAME_H}
                  pageBg={pageBg}
                  noConnector
                >
                  <div
                    onClick={openMenu}
                    onContextMenu={openMenu}
                    className="cursor-pointer rounded-md"
                    style={{
                      marginTop: 4, marginBottom: 4, padding: '5px 10px',
                      border: `1px solid ${borderColor}`,
                      borderLeft: `4px solid ${borderColor}`,
                      opacity: isPast ? 0.5 : 1,
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <LayoutGrid size={12} style={{ color: borderColor, flexShrink: 0 }} />
                      <span className="text-xs font-semibold truncate" style={{ color: borderColor }}>{frame.label}</span>
                      <span className={`text-[10px] ${textSecondary} flex-shrink-0`}>
                        {formatTime(frame.start)} – {formatTime(frame.end)}
                      </span>
                    </div>
                    <div className={`text-[10px] ${textSecondary} mt-1`}>
                      {frame.busy ? t('frames.busy') : t('mobileList.frameSummary', {
                        count: taskCount,
                        available: availStr,
                        defaultValue_one: '{{count}} task scheduled · {{available}} available',
                        defaultValue_other: '{{count}} tasks scheduled · {{available}} available',
                      })}
                    </div>
                  </div>
                </Row>
              </div>
            );
          }

          const accentHex = getAccentHex(item);
          const sc = spineColorAt(startMin);

          if (item._kind === 'routine') {
            const completed = !!routineCompletions[item._routineId];
            const isPast = isItemPast(item);
            const isDragging = listDragItem?.id === item.id;
            const isDropTarget = !isDragging && dragTargetMin === startMin;
            return (
              <div
                key={seg.id}
                data-item-startmin={startMin}
                data-item-dur={item.duration || 30}
                onTouchStart={e => handleListItemTouchStart(e, item)}
                onTouchMove={handleListItemTouchMove}
                onTouchEnd={handleListItemTouchEnd}
                style={{ opacity: isDragging ? 0.25 : 1, outline: isDragging ? '2px dashed rgba(100,100,100,0.4)' : isDropTarget ? '2px solid #22c55e' : undefined, transition: 'opacity 0.15s' }}
              >
                <Row
                  timeLabel={formatTime(item.startTime)}
                  spineColour={sc}
                  spineStyle="solid"
                  marker={<SpineMarker kind="routine" colour="#14b8a6" completed={completed} pageBg={pageBg} />}
                  cardHeight={ROUTINE_H}
                  accentHex="#14b8a6"
                  pageBg={pageBg}
                  onMarkerClick={e => { e.stopPropagation(); toggleRoutineCompletion(item._routineId); }}
                  noConnector={completed}
                >
                  <div style={{ opacity: isPast ? 0.45 : 1, marginTop: 4, marginBottom: 4, transition: 'opacity 0.15s' }}>
                    <RoutineChip
                      routine={item}
                      completed={completed}
                      onToggle={() => toggleRoutineCompletion(item._routineId)}
                      darkMode={darkMode}
                    />
                  </div>
                </Row>
              </div>
            );
          }

          if (item._kind === 'hg-session') {
            const hg = item.project.hyperglance;
            const allProjectTasks = [...(tasks || []), ...(unscheduledTasks || [])];
            const alreadyInstantiated = allProjectTasks.some(
              t => t.projectId === item.project.id && t.hyperglanceSessionDate === item.date,
            );
            const incompleteTaskCount =
              allProjectTasks.filter(t => t.projectId === item.project.id && !t.archived && !t.completed).length
              + (alreadyInstantiated ? 0 : (hg.templateTasks?.length || 0));
            const canEnter = !item.isCompleted && isHGSessionReachable(
              { date: item.date, isOverdue: item.isOverdue },
              hg, currentTime,
            );
            const isPast = isItemPast(item);
            const isInProgress = item.id === inProgressItem?.id;
            const remainingMin = isInProgress ? Math.max(0, (startMin + (item.duration || 60)) - nowMin) : 0;
            const isDragging = listDragItem?.id === item.id;
            const isDropTarget = !isDragging && dragTargetMin === startMin;
            return (
              <div
                key={seg.id}
                data-item-startmin={startMin}
                data-item-dur={item.duration || 60}
                onTouchStart={e => handleListItemTouchStart(e, item)}
                onTouchMove={handleListItemTouchMove}
                onTouchEnd={handleListItemTouchEnd}
                style={{ opacity: isDragging ? 0.25 : 1, outline: isDragging ? '2px dashed rgba(100,100,100,0.4)' : isDropTarget ? '2px solid #22c55e' : undefined, transition: 'opacity 0.15s' }}
              >
                <Row
                  timeLabel={isInProgress
                    ? t('dial.timeLeft', {
                      left: remainingMin > 0
                        ? durLabel(remainingMin, t)
                        : `<${t('common.minutesShort', { count: 1 })}`,
                    })
                    : formatTime(item.startTime)}
                  timeColour={isInProgress ? accentHex : undefined}
                  spineColour={sc}
                  spineStyle="solid"
                  marker={<SpineMarker kind="hg-session" colour={accentHex} completed={item.isCompleted} pageBg={pageBg} />}
                  cardHeight={HG_SESSION_H}
                  accentHex={accentHex}
                  pageBg={pageBg}
                  noConnector
                >
                  <div style={{ opacity: isPast && !item.isCompleted ? 0.5 : 1, marginTop: 4, marginBottom: 4 }}>
                    <HGSessionCard
                      bar={item}
                      accentHex={accentHex}
                      isInProgress={isInProgress}
                      darkMode={darkMode}
                      textPrimary={textPrimary}
                      textSecondary={textSecondary}
                      formatTime={formatTime}
                      canEnter={canEnter}
                      incompleteTaskCount={incompleteTaskCount}
                      enterHyperGlanceMode={enterHyperGlanceMode}
                      setPendingEditProjectId={setPendingEditProjectId}
                    />
                  </div>
                </Row>
              </div>
            );
          }

          // A missed task (#2261), or the part of one after midnight: its row
          // struck through, with nothing to tick, drag or count down to.
          if (item._kind === 'missed') {
            return (
              <div key={seg.id} data-item-startmin={startMin} data-item-dur={item.duration || 30}>
                <Row
                  timeLabel={formatTime(item.startTime)}
                  spineColour={spineColorAt(startMin)}
                  spineStyle="solid"
                  marker={<SpineMarker kind="task" completed={false} colour={accentHex} pageBg={pageBg} />}
                  cardHeight={TASK_H}
                  accentHex={accentHex}
                  pageBg={pageBg}
                  connectorOpacity={0.5}
                >
                  <div style={{ marginTop: 4, marginBottom: 4, opacity: isItemPast(item) ? 0.6 : 1 }}>
                    <MissedRow item={item._row} continued={item._continuation} />
                  </div>
                </Row>
              </div>
            );
          }

          // The night before's task, from 00:00 (#2278): the list's own task
          // card, marked "from <day>", acting on the real row. In progress, it
          // shows its time left as a running task does. Not dragged from here.
          if (item._kind === 'continuation') {
            const c = item._continuation;
            const task = c.task;
            const isCalendarEvent = !!task.imported && !task.isTaskCalendar;
            const accent = getAccentHex({ ...task, _kind: isCalendarEvent ? 'calendar-event' : 'task' });
            const isPast = isItemPast(item);
            const isInProgress = item.id === inProgressItem?.id;
            const remainingMin = isInProgress ? Math.max(0, c.minutes - nowMin) : 0;
            return (
              <div
                key={seg.id}
                data-item-startmin={startMin}
                data-item-dur={c.minutes}
                data-continuation-row={c.fromDate || ''}
              >
                <Row
                  timeLabel={isInProgress
                    ? t('dial.timeLeft', {
                      left: remainingMin > 0
                        ? durLabel(remainingMin, t)
                        : `<${t('common.minutesShort', { count: 1 })}`,
                    })
                    : formatTime('00:00')}
                  timeColour={isInProgress ? accent : undefined}
                  spineColour={spineColorAt(startMin)}
                  spineStyle="solid"
                  marker={
                    <SpineMarker
                      kind={isCalendarEvent ? 'calendar-event' : 'task'}
                      completed={isCalendarEvent ? isPast : task.completed}
                      colour={accent}
                      pageBg={pageBg}
                    />
                  }
                  cardHeight={TASK_H}
                  accentHex={accent}
                  pageBg={pageBg}
                  onMarkerClick={isCalendarEvent ? undefined : e => { e.stopPropagation(); toggleComplete(task.id); }}
                >
                  <div style={{ opacity: isPast ? 0.5 : 1, marginTop: 4, marginBottom: 4 }}>
                    <TaskCard
                      item={task}
                      continuation={c}
                      accentHex={accent}
                      isCalendarEvent={isCalendarEvent}
                      isInProgress={isInProgress}
                      isPast={isPast}
                      darkMode={darkMode}
                      textPrimary={textPrimary}
                      textSecondary={textSecondary}
                      formatTime={formatTime}
                      minutesToTime={minutesToTime}
                      timeToMinutes={timeToMinutes}
                      setExpandedNotesTaskId={setExpandedNotesTaskId}
                      postponeTask={postponeTask}
                      moveToInbox={moveToInbox}
                      openMobileEditTask={openMobileEditTask}
                      dateStr={c.fromDate}
                    />
                  </div>
                </Row>
              </div>
            );
          }

          // task or calendar-event
          const isCalendarEvent = item._kind === 'calendar-event';
          const isPast = isItemPast(item) || (isCalendarEvent && dateStr < dateToString(new Date()));
          const isInProgress = item.id === inProgressItem?.id;
          const remainingMin = isInProgress ? Math.max(0, (startMin + (item.duration || 30)) - nowMin) : 0;
          const isDragging = listDragItem?.id === item.id;
          const isDropTarget = !isDragging && dragTargetMin === startMin;
          return (
            <div
              key={seg.id}
              data-item-startmin={startMin}
              data-item-dur={item.duration || 30}
              onTouchStart={e => handleListItemTouchStart(e, item)}
              onTouchMove={handleListItemTouchMove}
              onTouchEnd={handleListItemTouchEnd}
              style={{ opacity: isDragging ? 0.25 : 1, outline: isDragging ? '2px dashed rgba(100,100,100,0.4)' : isDropTarget ? '2px solid #22c55e' : undefined, transition: 'opacity 0.15s' }}
            >
              <Row
                timeLabel={isInProgress
                  ? t('dial.timeLeft', {
                    left: remainingMin > 0
                      ? durLabel(remainingMin, t)
                      : `<${t('common.minutesShort', { count: 1 })}`,
                  })
                  : formatTime(item.startTime)}
                timeColour={isInProgress ? accentHex : undefined}
                spineColour={sc}
                spineStyle="solid"
                marker={
                  <SpineMarker
                    kind={isCalendarEvent ? 'calendar-event' : 'task'}
                    completed={isCalendarEvent ? isPast : item.completed}
                    colour={accentHex}
                    pageBg={pageBg}
                  />
                }
                cardHeight={TASK_H}
                accentHex={accentHex}
                pageBg={pageBg}
                onMarkerClick={isCalendarEvent ? undefined : e => { e.stopPropagation(); toggleComplete(item.id); }}
              >
                <div style={{ opacity: isPast ? 0.5 : 1, marginTop: 4, marginBottom: 4 }}>
                  <TaskCard
                    item={item}
                    accentHex={accentHex}
                    isCalendarEvent={isCalendarEvent}
                    isInProgress={isInProgress}
                    isPast={isPast}
                    darkMode={darkMode}
                    textPrimary={textPrimary}
                    textSecondary={textSecondary}
                    formatTime={formatTime}
                    minutesToTime={minutesToTime}
                    timeToMinutes={timeToMinutes}
                    setExpandedNotesTaskId={setExpandedNotesTaskId}
                    postponeTask={postponeTask}
                    moveToInbox={moveToInbox}
                    openMobileEditTask={openMobileEditTask}
                    dateStr={dateStr}
                    isSkipped={isCalendarEvent && isSkippedItem(item)}
                  />
                </div>
              </Row>
            </div>
          );
        }

        return null;
      });
        })()}
      </div>{/* end timed body */}

      {/* ── Ghost card (follows touch during list-item drag) ── */}
      {listDragItem && ReactDOM.createPortal(
        <div
          style={{
            position: 'fixed',
            left: listDragGhost.x - 90,
            top: listDragGhost.y - 36,
            width: 180,
            pointerEvents: 'none',
            zIndex: 9999,
            transform: 'scale(1.03)',
            filter: 'drop-shadow(0 8px 16px rgba(0,0,0,0.35))',
            opacity: 0.9,
          }}
        >
          {(() => {
            const acc = getAccentHex(listDragItem);
            const h = listDragItem._kind === 'routine' ? ROUTINE_H : TASK_H;
            return (
              <div style={{
                borderRadius: 6, overflow: 'hidden', display: 'flex', minHeight: h,
                border: `1px solid ${acc}66`, background: `${acc}30`,
              }}>
                <div style={{ width: 4, flexShrink: 0, background: acc, borderRadius: '6px 0 0 6px' }} />
                <div style={{ flex: 1, minWidth: 0, padding: '7px 8px', display: 'flex', alignItems: 'center' }}>
                  <span className={`text-sm font-medium truncate ${textPrimary}`}>
                    {renderTitle(listDragItem.title || listDragItem.name || '')}
                  </span>
                </div>
              </div>
            );
          })()}
        </div>,
        document.body
      )}

      {/* ── Inbox drawer ── */}
      {/* Collapsed handle — portalled into the sticky date header so it sits
          flush with it without any JS measurement */}
      {!hideInboxHandle && !inboxOpen && !inboxPinned && mobileDateHeaderRef?.current && ReactDOM.createPortal(
        <button
          onClick={() => {
            inboxPanelTop.current = mobileDateHeaderRef.current?.getBoundingClientRect().bottom ?? 0;
            setInboxOpen(true);
          }}
          className={`absolute right-0 flex flex-col items-center justify-center gap-1 py-3 px-1.5 transition-colors z-50
            ${darkMode ? 'bg-gray-700 hover:bg-gray-600 active:bg-gray-600' : 'bg-white hover:bg-stone-50 active:bg-stone-100'}
            border-l border-b ${borderClass} rounded-bl-xl shadow-md`}
          style={{ top: '100%', width: 32 }}
          title={t('mobileList.openInbox', { defaultValue: 'Open inbox' })}
        >
          <Inbox size={14} className={textSecondary} />
          <span
            className="font-semibold"
            style={{
              writingMode: 'vertical-rl',
              textOrientation: 'mixed',
              fontSize: 9,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
            }}
          >
            <span className={textSecondary}>{t('settings.inbox')}</span>
          </span>
        </button>,
        mobileDateHeaderRef.current
      )}

      {/* Tap-outside backdrop — hidden during active drag so elementFromPoint can reach the timeline */}
      {(inboxOpen || inboxPinned) && !activeDragTask && !listDragItem && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 39 }}
          onClick={() => { setInboxOpen(false); setInboxPinned(false); }}
        />
      )}

      {/* Expanded panel — fixed to viewport; top captured at open time */}
      {(inboxOpen || inboxPinned) && (
        <div
          style={{
            position: 'fixed',
            right: 0,
            top: inboxPanelTop.current,
            bottom: 'calc(3.5rem + env(safe-area-inset-bottom, 0px))',
            width: 160,
            zIndex: 40,
            display: 'flex',
            flexDirection: 'column',
          }}
          className={`shadow-xl border-l ${borderClass} rounded-tl-xl overflow-hidden ${darkMode ? 'bg-gray-800' : 'bg-white'}`}
        >
          {/* Panel header */}
          <div className={`flex items-center justify-between px-3 py-2 border-b ${borderClass} flex-shrink-0`}>
            <div className="flex items-center gap-1.5">
              <Inbox size={13} className={textSecondary} />
              <span className={`text-xs font-semibold ${textSecondary}`}>{t('settings.inbox')}</span>
            </div>
            <button
              onClick={() => { setInboxOpen(false); setInboxPinned(false); }}
              className={`p-0.5 rounded transition-colors ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/10'}`}
            >
              <ChevronRight size={14} className={textSecondary} />
            </button>
          </div>

          {/* Task list — vertical scroll */}
          <div className="flex-1 overflow-y-auto py-2 px-2 space-y-1.5">
            {inboxTasks.length === 0 ? (
              <p className={`text-[10px] ${textSecondary} text-center py-4`}>{t('common.empty')}</p>
            ) : (
              inboxTasks.map(task => {
                const hex = taskColorToHex(task.color) || '#3b82f6';
                const isDragging = activeDragTask?.id === task.id;
                return (
                  <div
                    key={task.id}
                    style={{
                      borderRadius: 6,
                      border: `1px solid ${hex}44`,
                      borderLeft: `3px solid ${hex}`,
                      background: `${hex}25`,
                      padding: '6px 8px',
                      touchAction: 'none',
                      opacity: isDragging ? 0.3 : 1,
                      transition: 'opacity 0.12s',
                      cursor: 'grab',
                    }}
                    onTouchStart={e => handleInboxTouchStart(e, task)}
                    onTouchMove={handleInboxTouchMove}
                    onTouchEnd={handleInboxTouchEnd}
                  >
                    <div className={`text-[11px] font-medium leading-snug ${textPrimary} overflow-hidden`}
                      style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                      {renderTitle(task.title)}
                    </div>
                    <div className={`text-[9px] mt-0.5 ${textSecondary}`}>{durLabel(task.duration, t)}</div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default MobileListView;
