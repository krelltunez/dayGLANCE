import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp, Clock, Plus, Undo2, X, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { renderTitleWithoutTags } from '../utils/textFormatting.jsx';
import { taskColorToHex } from '../utils/colorUtils.js';
import { isTrayMode } from '../utils/trayMode.js';
import useViewportResize from '../hooks/useViewportResize.js';

// A task that was missed, drawn on the day it was planned for
// (docs/missed-tasks-log.md, "Staying on the timeline"; #2261). The row comes
// from getMissedForDate: task-shaped, so each view's own layout places it, and
// marked `missed`. It is a RECORD, not the task: no checkbox, no drag, no
// resizing, and no handler here ever takes it for one.
//
// Every look follows a skipped event's (#2554): hatched in the page's colour
// and struck through, with "Missed" where that says "Skipped". Pressed, or
// right-clicked, it opens one small panel: when it was planned, why it was
// missed, and what can be done about it.

const NEUTRAL = 'bg-gray-500';
export const missedColor = (item) => item.color || NEUTRAL;

const minuteOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clock = (minute) => `${String(Math.floor((minute % 1440) / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** When it was planned, in words: "9:00 – 9:30", or "All day". */
function useMissedText(item) {
  const { t } = useTranslation();
  const { formatTime } = useDayPlannerCtx() || {};
  const show = (time) => (typeof formatTime === 'function' ? formatTime(time) : time);
  const planned = item.isAllDay || !item.startTime
    ? t('task.allDay')
    : `${show(item.startTime)} – ${show(clock(minuteOf(item.startTime) + (Number(item.duration) || 0)))}`;
  return { t, planned, label: t('missedLog.label') };
}

/** The hatch over a card. `neutral` for a card in the page's own colour. */
export function MissedOverlay({ neutral = false, style }) {
  return (
    <div
      data-missed-overlay
      aria-hidden="true"
      style={style}
      className={`skipped-event-overlay${neutral ? ' skipped-event-overlay--neutral' : ''} pointer-events-none absolute inset-0 rounded-[inherit]`}
    />
  );
}

/**
 * The panel's content: also what WEEK's popover and the "+N" list open
 * (TaskCardPopover). In the tray it only tells: the bin, the form and Undo
 * live in the main window.
 */
export function MissedDetails({ item, onClose }) {
  const { t, planned, label } = useMissedText(item);
  const { darkMode, missedActions, textPrimary = '', textSecondary = '' } = useDayPlannerCtx() || {};
  const offers = !isTrayMode && missedActions ? missedActions.offers(item) : {};
  const act = (run) => (event) => { event.stopPropagation(); onClose?.(); run(item); };
  const button = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium ${darkMode ? 'bg-gray-700 hover:bg-gray-600 text-gray-100' : 'bg-stone-100 hover:bg-stone-200 text-stone-800'}`;
  return (
    <div data-missed-details={item.id} className={`p-4 flex flex-col gap-2 ${textPrimary}`}>
      <div className="flex items-start gap-2">
        <span className={`mt-1 h-3 w-3 shrink-0 rounded-sm opacity-60 ${missedColor(item)}`} aria-hidden="true" />
        <div className="font-semibold leading-tight break-words min-w-0">{renderTitleWithoutTags(item.title)}</div>
      </div>
      <div className={`text-sm flex items-center gap-1.5 ${textSecondary}`}>
        <Clock size={14} aria-hidden="true" className="flex-shrink-0" />
        <span><span className="font-semibold">{label}</span> · {planned}</span>
      </div>
      {item.missedReason && <div data-missed-reason className="text-sm break-words whitespace-pre-wrap">{item.missedReason}</div>}
      {(offers.restore || offers.addAgain || offers.remove) && (
        <div className="flex flex-wrap gap-2 pt-1">
          {offers.restore && (
            <button type="button" data-missed-restore className={button} onClick={act(missedActions.restore)}>
              <Undo2 size={14} aria-hidden="true" />{t('common.restore')}
            </button>
          )}
          {offers.addAgain && (
            <button type="button" data-missed-add-again className={button} onClick={act(missedActions.addAgain)}>
              <Plus size={14} aria-hidden="true" />{t('missedLog.addAgain')}
            </button>
          )}
          {offers.remove && (
            <button type="button" data-missed-remove className={button} onClick={act(missedActions.remove)}>
              <X size={14} aria-hidden="true" />{t('missedLog.remove')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const PANEL_W = 300;

/** The panel beside its card. A press outside, Escape or a scroll closes it. */
function MissedPanel({ item, anchorRef, onClose }) {
  const { cardBg = '', borderClass = '' } = useDayPlannerCtx() || {};
  const { t } = useTranslation();
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  // Placed before paint, by the height it has, so it never flashes at a corner.
  useLayoutEffect(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(PANEL_W, window.innerWidth - 16);
    const height = ref.current?.offsetHeight || 140;
    const beside = rect.right + 8 + width <= window.innerWidth - 8 ? rect.right + 8
      : rect.left - width - 8 >= 8 ? rect.left - width - 8 : null;
    // No room on either side (a phone): under the card, or over it.
    const top = beside !== null ? rect.top
      : rect.bottom + 4 + height <= window.innerHeight - 8 ? rect.bottom + 4 : rect.top - height - 4;
    setPos({
      width,
      left: Math.max(8, Math.min(beside ?? rect.left, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(top, window.innerHeight - height - 8)),
    });
  }, [anchorRef]);
  useViewportResize(true, onClose);
  useEffect(() => {
    const outside = (event) => {
      if (ref.current?.contains(event.target) || anchorRef.current?.contains(event.target)) return;
      onClose();
    };
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    const onScroll = (event) => { if (!ref.current?.contains(event.target)) onClose(); };
    // Capture: the cards stop their own presses from bubbling.
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [anchorRef, onClose]);
  const stop = (event) => event.stopPropagation();
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={t('missedLog.label')}
      data-missed-panel={item.id}
      className={`fixed z-[70] shadow-2xl rounded-xl border max-h-[80vh] overflow-y-auto ${cardBg} ${borderClass}`}
      style={pos || { left: -9999, top: 0, width: PANEL_W }}
      onClick={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
    >
      <MissedDetails item={item} onClose={onClose} />
    </div>,
    document.body,
  );
}

/**
 * What every form of a miss shares: it opens its panel on a press or a right
 * click, and keeps every gesture of the view under it (add on click, drag,
 * swipe, the task menu) from starting on it.
 */
function useMissedHost(item) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  const stop = (event) => event.stopPropagation();
  return {
    host: {
      ref,
      'data-missed': item.id,
      role: 'button',
      tabIndex: 0,
      'aria-expanded': open,
      draggable: false,
      onClick: (event) => { event.stopPropagation(); setOpen((was) => !was); },
      onDoubleClick: stop,
      onKeyDown: (event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen((was) => !was);
      },
      onMouseDown: stop,
      onPointerDown: stop,
      onTouchStart: stop,
      onDragStart: (event) => event.preventDefault(),
      onContextMenu: (event) => { event.preventDefault(); event.stopPropagation(); setOpen(true); },
    },
    panel: open ? <MissedPanel item={item} anchorRef={ref} onClose={close} /> : null,
  };
}

/**
 * The timelines' card, placed by the column's own layout (`style`). With
 * `continued`, the part of it that runs past midnight, on the next day.
 */
export default function MissedCard({ item, style, showTime = true, zoom = 1, continued = false }) {
  const { planned, label } = useMissedText(item);
  const { host, panel } = useMissedHost(item);
  return (
    <>
      <div
        {...host}
        data-missed-card
        title={`${label} · ${planned}`}
        className={`absolute pointer-events-auto shadow-sm clip-box text-white cursor-pointer hover:brightness-95 ${continued ? 'rounded-b-lg' : 'rounded-lg'} ${missedColor(item)}`}
        style={style}
      >
        <MissedOverlay />
        <div data-card-head className="card-head px-2 py-1 min-w-0" style={zoom !== 1 ? { zoom, '--card-zoom': zoom } : undefined}>
          <div className="font-semibold text-sm leading-tight truncate">
            {continued && <ChevronUp size={12} className="inline -mt-0.5 mr-0.5" aria-hidden="true" />}
            <span className="line-through">{renderTitleWithoutTags(item.title)}</span>
          </div>
          {showTime && (
            <div className="text-xs opacity-90 flex items-center gap-1 min-w-0 whitespace-nowrap">
              <span data-missed-label className="font-bold uppercase tracking-wide">{label}</span>
              <span className="truncate">{planned}</span>
            </div>
          )}
        </div>
      </div>
      {panel}
    </>
  );
}

/** An all-day miss in an all-day strip. */
export function MissedChip({ item, compact = false, className = '' }) {
  const { label } = useMissedText(item);
  const { host, panel } = useMissedHost(item);
  return (
    <>
      <div
        {...host}
        data-missed-chip
        title={`${label} · ${item.title}`}
        className={`relative inline-flex items-center gap-1 max-w-full overflow-hidden rounded-full text-white font-medium cursor-pointer hover:brightness-95 ${compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'} ${missedColor(item)} ${className}`}
      >
        <MissedOverlay />
        <XCircle size={compact ? 10 : 12} className="relative flex-shrink-0" aria-hidden="true" />
        <span className="relative truncate min-w-0 line-through">{renderTitleWithoutTags(item.title)}</span>
        <span data-missed-label className="sr-only">{label}</span>
      </div>
      {panel}
    </>
  );
}

/**
 * A miss in a list of cards in the page's colour: SCHED, the phone's LIST, a
 * day's sheet, GLANCE. `faded` draws it at half strength, as GLANCE fades a
 * skipped event; `continued` is the part after midnight, listed first.
 */
export function MissedRow({ item, continued = null, faded = false, compact = false, className = '', style }) {
  const { planned, label } = useMissedText(item);
  const { cardBg = '', borderClass = '', textPrimary = '', textSecondary = '', formatTime = (s) => s } = useDayPlannerCtx() || {};
  const { host, panel } = useMissedHost(item);
  return (
    <>
      <div
        {...host}
        data-missed-row
        title={label}
        className={`relative flex items-center gap-3 rounded-xl border ${borderClass} ${cardBg} ${compact ? 'px-2.5 py-1.5' : 'px-3 py-2.5'} cursor-pointer hover:brightness-95 ${faded ? 'opacity-50' : ''} ${className}`}
        style={{ borderLeft: `4px solid ${taskColorToHex(missedColor(item))}`, ...style }}
      >
        <MissedOverlay neutral style={{ left: -4 }} />
        <XCircle size={compact ? 16 : 22} aria-hidden="true" className={`flex-shrink-0 opacity-50 ${textSecondary}`} />
        <div className="flex flex-col min-w-0 flex-1 gap-0.5">
          <span className={`${compact ? 'text-sm' : 'text-base'} font-medium ${textPrimary} truncate line-through`}>
            {renderTitleWithoutTags(item.title)}
          </span>
          <span className={`text-xs ${textSecondary} flex items-center gap-1.5 min-w-0`}>
            <span data-missed-label className="font-bold uppercase tracking-wide flex-shrink-0">{label}</span>
            <span className="truncate">
              {continued ? `${formatTime('00:00')} – ${formatTime(clock(continued.minutes))}` : planned}
              {item.missedReason ? ` · ${item.missedReason}` : ''}
            </span>
          </span>
        </div>
      </div>
      {panel}
    </>
  );
}

/** A date's all-day misses, for an all-day strip. */
export function MissedAllDayChips({ rows, compact = false }) {
  return rows.map((row) => <MissedChip key={row.id} item={row} compact={compact} className={compact ? '' : 'mr-1 mb-1'} />);
}
