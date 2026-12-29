import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { stripWikilinks } from '../utils/taskUtils.js';
import { laneCapacity } from '../utils/conflictPosition.js';
import { FABS_WIDTH_PX } from '../utils/timelineFabs.js';
import TaskCardPopover from './TaskCardPopover.jsx';
import { findLiveTask } from '../utils/liveTask.js';
import { pastDoColor } from './jobo/PastDoCard.jsx';
import useViewportResize from '../hooks/useViewportResize.js';

// The "+N" a timeline column draws where it has no lane for more cards
// (#2598; laneOverflows in utils/conflictPosition.js): a dashed block in the
// overflow slot over the time those cards take, its count at the top.
// Pressed, it lists them, each with its time and its title whole; a row opens
// that card in full (TaskCardPopover), with its tick and its actions. DAY,
// JOBO's Plan side, MULTI and WEEK draw it; a wide enough column, as ONE's,
// never needs it.

const LIST_W = 280;

/**
 * The lanes a column holds, from its measured width: attach `ref` to the area
 * the cards are positioned in. With `parts`, that area holds that many equal
 * columns side by side (MULTI's days), and the capacity is one column's;
 * `minLanePx` is the view's narrowest lane (laneCapacity). No limit until it
 * is measured, or where ResizeObserver is missing. The third value is what is
 * left beside the Add buttons (utils/timelineFabs.js).
 */
export function useLaneCapacity({ parts = 1, minLanePx } = {}) {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const next = el.getBoundingClientRect().width;
      setWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const each = width / Math.max(1, parts);
  return [ref, laneCapacity(each, minLanePx), each > 0 ? laneCapacity(Math.max(1, each - FABS_WIDTH_PX), minLanePx) : Infinity];
}

const minutesOf = (time) => {
  const [h, m] = String(time || '0:00').split(':').map(Number);
  return h * 60 + (m || 0);
};
const clock = (minutes) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/**
 * @param {object} p
 * @param {{key, startMin, endMin, rows, position}} p.overflow One entry of laneOverflows.
 * @param {number} p.top The block's top in the column, px.
 * @param {number} p.height Its height, px.
 * @param {(row: object) => object} [p.taskFor] The task a row was drawn from
 *   (a continuation's row starts at midnight; its card is the task's own).
 * @param {object} [p.style] Overrides the position (DAY's HyperGLANCE half).
 */
export default function LaneOverflowChip({ overflow, top, height, taskFor = (row) => row, style }) {
  const { t } = useTranslation();
  const { darkMode, cardBg, borderClass, formatTime = (s) => s, getTaskCalendarStyle, isEventSkipped } = useDayPlannerCtx() ?? {};
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(null); // the task whose card is shown, as it was when opened
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const { rows, position } = overflow;
  const count = rows.length;
  const label = t('timeline.laneOverflowLabel', { count });
  // Its card draws the task as it is now (#2614), from the rows this column
  // drew this render; once it is no longer among them, the card closes.
  const liveOpen = open ? findLiveTask(rows.map(taskFor), open.id) : null;
  useEffect(() => {
    if (open && !liveOpen) { setOpen(null); setAnchor(null); }
  }, [open, liveOpen]);

  useEffect(() => {
    if (!anchor || open) return undefined;
    const onDown = (e) => {
      if (listRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      setAnchor(null);
    };
    const onKey = (e) => { if (e.key === 'Escape') setAnchor(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchor, open]);
  // Pinned to where the chip was: a fold or a resize closes the list. An
  // open card stays, since it may hold notes being typed, and places itself.
  useViewportResize(!!anchor && !open, () => setAnchor(null));

  const toggle = (e) => {
    e.stopPropagation();
    if (anchor) { setAnchor(null); return; }
    setOpen(null);
    setAnchor(e.currentTarget.getBoundingClientRect());
  };

  const placement = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(LIST_W, vw - 16);
    let left = anchor.right + 8;
    if (left + width > vw - 8) left = anchor.left - width - 8;
    left = Math.max(8, left);
    const topPx = Math.max(8, Math.min(anchor.top, vh - 120));
    return { left, top: topPx, width, maxHeight: vh - topPx - 8 };
  };

  const swatch = (task) => {
    const isEvent = task.imported && !task.isTaskCalendar;
    if (task.joboDo) return { className: pastDoColor(task) };
    if (isEvent || task.isTaskCalendar) return { style: getTaskCalendarStyle?.(task, darkMode) };
    return { className: task.color || 'bg-gray-500' };
  };

  const block = {
    top: `${top}px`,
    height: `${height}px`,
    left: position.left,
    right: position.right,
    ...(position.width ? { width: position.width } : {}),
    ...style,
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-lane-overflow={count}
        aria-label={label}
        title={label}
        aria-expanded={!!anchor}
        onClick={toggle}
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        className={`absolute pointer-events-auto z-[5] rounded-lg border border-dashed flex justify-center items-start pt-1 cursor-pointer
          ${darkMode ? 'border-gray-500 bg-gray-700/40 hover:bg-gray-700/70' : 'border-gray-400 bg-gray-100/70 hover:bg-gray-200/80'}`}
        style={block}
      >
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${darkMode ? 'bg-gray-600 text-gray-100' : 'bg-gray-500 text-white'}`}>
          +{count}
        </span>
      </button>

      {anchor && !open && typeof document !== 'undefined' && createPortal(
        <div
          ref={listRef}
          data-lane-overflow-list
          role="dialog"
          aria-label={t('timeline.laneOverflowTitle')}
          className={`fixed z-50 shadow-xl rounded-xl border p-2 overflow-y-auto ${cardBg} ${borderClass}`}
          style={placement()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={`px-1 pb-1 text-xs font-semibold ${darkMode ? 'text-gray-300' : 'text-gray-600'}`}>
            {t('timeline.laneOverflowTitle')}
          </div>
          {rows.map((row) => {
            const task = taskFor(row);
            const start = minutesOf(row.startTime);
            const { className = '', style: swatchStyle } = swatch(task);
            const skipped = task.missed || !!isEventSkipped?.(task); // #2261, #2554
            return (
              <button
                key={`${row.id}-${row.startTime}`}
                type="button"
                data-lane-overflow-row={row.id}
                data-skipped={skipped ? 'true' : undefined}
                onClick={(e) => { e.stopPropagation(); setOpen(task); }}
                className={`w-full flex items-start gap-2 text-left rounded-lg px-1.5 py-1 ${darkMode ? 'hover:bg-gray-700' : 'hover:bg-gray-100'}`}
              >
                <span className={`mt-1 h-3 w-3 shrink-0 rounded-sm ${skipped ? 'opacity-50' : ''} ${className}`} style={swatchStyle} />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm leading-snug break-words ${task.completed || skipped ? 'line-through opacity-60' : ''}`}>
                    {stripWikilinks(task.title || task.name || '')}
                  </span>
                  <span className={`block text-xs ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                    {skipped && <span data-skipped-label className="font-bold uppercase tracking-wide mr-1">{t(task.missed ? 'missedLog.label' : 'timeline.skippedEvent')}</span>}
                    {formatTime(clock(start))} – {formatTime(clock(start + (row.duration || 0)))}
                  </span>
                </span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}

      {anchor && liveOpen && (
        <TaskCardPopover task={liveOpen} anchor={anchor} onClose={() => { setOpen(null); setAnchor(null); }} />
      )}
    </>
  );
}
