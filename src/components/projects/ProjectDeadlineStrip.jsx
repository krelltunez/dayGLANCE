import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { SchedDeadlineCard } from '../sched/SchedDayExtras.jsx';

/**
 * The Projects tab's "upcoming deadlines" strip: one row of SCHED's deadline
 * cards between the Open | On hold | Completed toggle and the board, soonest
 * first (utils/projectDeadlineStrip.js picks and orders them).
 *
 * One row, always: the cards have a fixed width and the row scrolls sideways
 * with the browser's own scrolling, so a swipe on a touch screen or a
 * trackpad works as it does anywhere. The row is inset from both edges of
 * the area (`insetClass`) by the board's own margin, so the cards start and
 * stop where the board's columns do instead of running into the window's
 * edge. On top of that:
 *   - a soft fade at an edge that has more beyond it (a mask, so it fades
 *     to whatever is behind the strip in either theme);
 *   - `arrows` (the desktop space): a small button at an edge that can still
 *     scroll, shown while the pointer is over the strip. They sit at the
 *     area's edges, in the margin, not at the row's;
 *   - a mouse wheel turned over the strip moves it sideways.
 *
 * With no tasks it renders nothing at all, so the board keeps the space.
 *
 * `scale` is the space's card size (utils/cardSize.js). The cards follow it,
 * but by half the step the project cards take (deadlineStripScale): the row
 * is pinned above the board and is height the board loses, and at the full
 * step a strip card's title came out as big as a project's own. Each card
 * is zoomed, not the row, so the row's margins stay the board's and its
 * scroll positions stay in plain pixels.
 *
 * A card's schedule button is SCHED's own (pick a time, the task lands on
 * the day). The day is the deadline's, as on SCHED's day group, except for a
 * deadline already behind us, which is scheduled into today, as SCHED's
 * Overdue list does it. A click on the rest of the card is `onOpenTask`.
 */

/** Width of a strip card on the desktop space, at the Normal card size: about 33 characters of title. */
export const DEADLINE_STRIP_CARD_WIDTH = 340;
/** …and on the phone, where a card that wide would fill the screen and hide that the row scrolls. */
export const DEADLINE_STRIP_PHONE_CARD_WIDTH = 300;
const CARD_GAP = 8;
// The row's height at the Normal card size: a card (60px) and the space
// above and below it.
const ROW_HEIGHT = 78;
// How much of the space's card-size step the strip takes: half. Larger
// (1.3 for the project cards) is 1.15 here, Small (0.9) is 0.95.
const CARD_SIZE_SHARE = 0.5;
/** The strip's own scale for the space's card scale. */
export const deadlineStripScale = (spaceScale = 1) => Math.round((1 + (spaceScale - 1) * CARD_SIZE_SHARE) * 1000) / 1000;
// How much of an edge fades, and how far the row has to be scrolled before
// that edge is fully faded (the fade grows with the first pixels scrolled,
// so it never pops in).
const FADE_PX = 40;

const ProjectDeadlineStrip = ({
  tasks, todayStr, onOpenTask, arrows = false, className = '', insetClass = 'mx-6',
  cardWidth = DEADLINE_STRIP_CARD_WIDTH, scale: spaceScale = 1,
}) => {
  const scale = deadlineStripScale(spaceScale);
  const { borderClass, cardBg, textSecondary, hoverBg } = useDayPlannerCtx();
  const { t } = useTranslation();
  const stripRef = useRef(null);
  const scrollerRef = useRef(null);
  // Whether there is more to the left / right: what the arrow buttons follow.
  const [more, setMore] = useState({ left: false, right: false });

  const shown = tasks.length > 0;
  const taskKey = tasks.map((task) => task.id).join('|');

  // The edges, read from the scroller. The fade is written straight to the
  // element: it follows every scrolled pixel near an edge, and going through
  // state would re-render every card for each of them.
  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const before = el.scrollLeft;
    const after = el.scrollWidth - el.clientWidth - el.scrollLeft;
    const alpha = (hidden) => (1 - Math.max(0, Math.min(1, hidden / FADE_PX))).toFixed(2);
    const mask = before > 0.5 || after > 0.5
      ? `linear-gradient(to right, rgba(0,0,0,${alpha(before)}) 0, #000 ${FADE_PX}px, #000 calc(100% - ${FADE_PX}px), rgba(0,0,0,${alpha(after)}) 100%)`
      : '';
    el.style.maskImage = mask;
    el.style.webkitMaskImage = mask;
    const left = before > 1;
    const right = after > 1;
    setMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  // When the cards change (one added, scheduled, completed, re-dated)…
  useEffect(() => { measure(); }, [measure, taskKey]);
  // …when the cards' size does (the card-size setting)…
  useEffect(() => { measure(); }, [measure, scale, cardWidth]);
  // …and when the strip's own width does (the window, the side panel).
  useEffect(() => {
    const el = scrollerRef.current;
    if (!shown || !el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown, measure]);

  // A wheel turned over the strip scrolls it sideways. A native listener,
  // because React's wheel handler is passive and cannot stop the page from
  // taking the same turn. A sideways swipe (a trackpad, a tilting wheel) and
  // Shift+wheel already scroll the row natively and are left alone, as is
  // Ctrl+wheel (zoom). The listener is on the whole strip, so the wheel also
  // works with the pointer on an arrow button, which sits over the row
  // rather than in it (there a sideways swipe is passed on by hand too).
  useEffect(() => {
    const strip = stripRef.current;
    const el = scrollerRef.current;
    if (!shown || !strip || !el) return undefined;
    const onWheel = (e) => {
      if (e.ctrlKey || e.shiftKey) return;
      if (el.scrollWidth <= el.clientWidth) return;
      // deltaMode: pixels, lines or pages.
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      const sideways = Math.abs(e.deltaY) <= Math.abs(e.deltaX);
      if (sideways && el.contains(e.target)) return;
      e.preventDefault();
      el.scrollLeft += (sideways ? e.deltaX : e.deltaY) * unit;
    };
    strip.addEventListener('wheel', onWheel, { passive: false });
    return () => strip.removeEventListener('wheel', onWheel);
  }, [shown]);

  if (!shown) return null;

  // An arrow moves the row by what is on screen, less one card, so the card
  // that was cut off at the edge is the first whole one after the move.
  const page = (direction) => {
    const el = scrollerRef.current;
    if (!el) return;
    const card = cardWidth * scale;
    const step = Math.max(card + CARD_GAP, el.clientWidth - card);
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };
  const arrowClass = `absolute top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full border ${borderClass} ${cardBg} ${textSecondary} ${hoverBg} shadow-md items-center justify-center hidden group-hover:flex`;

  return (
    <div
      ref={stripRef}
      role="region"
      aria-label={t('goals.upcomingDeadlines')}
      data-deadline-strip
      className={`group relative flex-shrink-0 ${className}`}
    >
      <div
        ref={scrollerRef}
        data-deadline-strip-scroller
        onScroll={measure}
        data-card-scale={scale}
        className={`deadline-strip-scroll flex items-center overflow-x-auto overflow-y-hidden ${insetClass}`}
        style={{
          gap: `${CARD_GAP}px`,
          height: `${Math.round(ROW_HEIGHT * scale)}px`,
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          WebkitOverflowScrolling: 'touch',
          // The end of the row is the end of the gesture: no page swipe.
          overscrollBehaviorX: 'contain',
        }}
      >
        {tasks.map((task) => (
          <div key={task.id} className="flex-shrink-0" style={scale === 1 ? undefined : { zoom: scale }}>
            <SchedDeadlineCard
              task={task}
              dateStr={task.deadline < todayStr ? todayStr : task.deadline}
              relativeTo={todayStr}
              onOpen={onOpenTask}
              fixedWidth={cardWidth}
            />
          </div>
        ))}
      </div>
      {arrows && more.left && (
        <button
          type="button"
          data-deadline-strip-arrow="left"
          onClick={() => page(-1)}
          className={`${arrowClass} left-1.5`}
          aria-label={t('goals.deadlinesScrollBack')}
          title={t('goals.deadlinesScrollBack')}
        >
          <ChevronLeft size={16} />
        </button>
      )}
      {arrows && more.right && (
        <button
          type="button"
          data-deadline-strip-arrow="right"
          onClick={() => page(1)}
          className={`${arrowClass} right-1.5`}
          aria-label={t('goals.deadlinesScrollForward')}
          title={t('goals.deadlinesScrollForward')}
        >
          <ChevronRight size={16} />
        </button>
      )}
    </div>
  );
};

export default ProjectDeadlineStrip;
