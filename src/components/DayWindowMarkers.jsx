import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { useTranslation } from 'react-i18next';

// START/STOP day-window marker lines on the timeline grid. Render-only in
// phase A — the window is set and moved from the summary strip's day-window
// menu; making the lines themselves draggable is a later phase because it has
// to integrate with both the desktop and the phone drag systems.
//
// Dashed teal/indigo, deliberately distinct from the solid red current-time
// line and from the GTD frame bands. Labels sit centered on the line — both
// along it and straddling it — clear of the frame labels (top-left) and the
// current-time dot (left edge).

const START_COLOR = '#14b8a6'; // teal-500
const STOP_COLOR = '#6366f1'; // indigo-500

// Half a label's height: nearer the column's top than this, a label straddling
// the line would be cut by what is above the column, so it hangs below.
const LABEL_HALF_PX = 8;

function MarkerLine({ topPx, color, label, onOpenMenu, atFoot = false }) {
  const labelShift = atFoot ? '-translate-y-full' : topPx < LABEL_HALF_PX ? '' : '-translate-y-1/2';
  return (
    <div className={`absolute left-0 right-0 pointer-events-none z-[5] ${atFoot ? '-translate-y-full' : ''}`} style={{ top: `${topPx}px` }}>
      <div className="border-t-2 border-dashed" style={{ borderColor: color }} />
      {/* The chip (just the word, not the line) opens the day-window popover —
          the line itself stays click-transparent so blocks under it remain
          reachable. Dragging is deliberately not offered; the popover is the
          editor until real use proves drag is worth its integration cost. */}
      <button
        onClick={(e) => {
          // The chip sits inside a grid column whose own onClick opens the
          // new-task form at the tapped time — without stopping propagation a
          // chip tap opened BOTH the popover and that modal.
          e.stopPropagation();
          onOpenMenu();
        }}
        className={`absolute left-1/2 top-0 -translate-x-1/2 ${labelShift} px-1 rounded text-[9px] font-semibold uppercase tracking-wide text-white pointer-events-auto cursor-pointer`}
        style={{ backgroundColor: color }}
      >
        {label}
      </button>
    </div>
  );
}

/**
 * @param dateStr      Day this column renders ('YYYY-MM-DD').
 * @param minToTop     Optional minutes→px transform for views whose columns
 *                     cover a slice of the day (DayView's 8-hour blocks,
 *                     WEEK's hour range).
 *                     Defaults to the shared minutesToPosition.
 * @param clipStartMin Optional visible range: a marker outside it is simply
 * @param clipEndMin   not drawn in this column.
 * @param includeEnd   Draw a marker exactly at clipEndMin too, inside the
 *                     column's foot: for a view with no next column to have it.
 */
export default function DayWindowMarkers({ dateStr, minToTop, clipStartMin = 0, clipEndMin = 1440, includeEnd = false }) {
  const { minutesToPosition, timeToMinutes } = useDayPlannerCtx();
  const { getDayWindow, setDayWindowMenuOpen } = useFeaturesCtx();
  const { t } = useTranslation();

  const window = getDayWindow?.(dateStr);
  if (!window) return null;

  const toTop = minToTop ?? minutesToPosition;
  const lines = [];
  const shown = (min) => min >= clipStartMin && (min < clipEndMin || (includeEnd && min === clipEndMin));
  if (window.start) {
    const min = timeToMinutes(window.start);
    if (shown(min)) {
      lines.push(<MarkerLine key="start" topPx={Math.round(toTop(min))} atFoot={min === clipEndMin} color={START_COLOR} label={t('strip.markerStart')} onOpenMenu={() => setDayWindowMenuOpen?.(dateStr)} />);
    }
  }
  if (window.stop) {
    const min = timeToMinutes(window.stop);
    if (shown(min)) {
      lines.push(<MarkerLine key="stop" topPx={Math.round(toTop(min))} atFoot={min === clipEndMin} color={STOP_COLOR} label={t('strip.markerEnd')} onOpenMenu={() => setDayWindowMenuOpen?.(dateStr)} />);
    }
  }
  return lines.length > 0 ? <>{lines}</> : null;
}
