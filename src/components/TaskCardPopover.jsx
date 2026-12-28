import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import TimelineTaskCardContent from './TimelineTaskCardContent.jsx';
import { PastDoDetails, pastDoChipStyle, pastDoColor } from './jobo/PastDoCard.jsx';
import { MissedDetails } from './MissedTask.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import useViewportResize from '../hooks/useViewportResize.js';

// A task's whole card in a popover beside `anchor` (a DOMRect): its title
// whole, its actions on a row of their own. WEEK opens it from a narrow card;
// a timeline's "+N" opens it from its list of the cards the column has no
// lane for (LaneOverflowChip.jsx). A recorded Do shows its details instead.

const TaskCardPopover = ({ task, anchor, onClose }) => {
  const { cardBg, borderClass, darkMode, getTaskCalendarStyle, expandedNotesTaskId } = useDayPlannerCtx();
  const popoverRef = useRef(null);
  const POPOVER_W = 300;
  const POPOVER_H = 220;

  // The card shows a long title whole here, with its actions on a row of
  // their own (#2368), so the popover can grow past POPOVER_H: it is placed
  // by the height it actually has.
  const [measuredH, setMeasuredH] = useState(POPOVER_H);
  useLayoutEffect(() => {
    const h = popoverRef.current?.offsetHeight;
    if (h && h !== measuredH) setMeasuredH(h);
  }, [task, measuredH]);
  // A recorded Do's notes open and grow inside it.
  useEffect(() => {
    const el = popoverRef.current;
    if (typeof ResizeObserver === 'undefined' || !el) return undefined;
    const observer = new ResizeObserver(() => setMeasuredH(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const popoverH = Math.max(POPOVER_H, measuredH);

  const isImported = task.imported;
  const isCalendarEvent = isImported && !task.isTaskCalendar;
  const taskCalStyle = getTaskCalendarStyle(task, darkMode);

  // A fold or a resize places the card again rather than closing it: its notes
  // may be half typed.
  const [, placeAgain] = useState(0);
  useViewportResize(true, () => placeAgain((n) => n + 1), { keyboard: true });

  let left = anchor.right + 8;
  if (left + POPOVER_W > window.innerWidth - 8) left = anchor.left - POPOVER_W - 8;
  let top = anchor.top;
  if (top + popoverH > window.innerHeight - 8) top = window.innerHeight - popoverH - 8;
  top = Math.max(8, top);
  left = Math.max(8, left);

  useEffect(() => {
    const onDown = (e) => {
      if (!popoverRef.current?.contains(e.target)) onClose();
    };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={popoverRef}
      className={`group/card fixed z-50 shadow-2xl rounded-xl border notes-panel-container ${task.missed ? `${cardBg} ${borderClass}` : 'text-white'}
        ${task.joboDo ? 'overflow-x-hidden overflow-y-auto' : expandedNotesTaskId === task.id ? 'overflow-visible' : 'overflow-hidden'}
        ${task.joboDo ? pastDoColor(task) : task.missed || task.isTaskCalendar ? '' : task.color}
        ${isCalendarEvent ? '' : ''}
      `}
      style={{
        left,
        top,
        width: POPOVER_W,
        minHeight: task.missed ? undefined : POPOVER_H,
        ...(isCalendarEvent || task.isTaskCalendar ? taskCalStyle : {}),
        ...(task.joboDo ? { ...pastDoChipStyle, maxHeight: 'calc(100vh - 16px)' } : {}),
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* A recorded Do shows what was recorded, read-only, and the way to
          JOBO where it can be edited; a missed task its reason and what can
          be done (#2261); a task shows its card as before. */}
      {task.joboDo ? (
        <PastDoDetails item={task} onClose={onClose} />
      ) : task.missed ? (
        <MissedDetails item={task} onClose={onClose} />
      ) : (
        <TimelineTaskCardContent
          task={task}
          height={POPOVER_H}
          isNarrowWidth={false}
          popover
          flipNotesPanel={top + popoverH > window.innerHeight / 2}
        />
      )}
    </div>
  );
};

export default TaskCardPopover;
