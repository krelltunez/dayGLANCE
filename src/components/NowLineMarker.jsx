// The current-time indicator every timeline draws: a dot at the gutter edge,
// then a line across the event area (#2467).
//
// The red is the same `bg-red-500` as the task palette's Red swatch, and the
// marker is drawn above the cards, so over a Red block it vanished entirely.
// A 1px ring in the panel's own background colour knocks the marker out of
// whatever it crosses: unseen on the empty grid, a clear edge over any card.
//
// Every timeline uses this (DAY, multi-day, week, JOBO, the phone grids), so
// the contrast treatment cannot drift between them.

const EDGE = 'ring-1 ring-white dark:ring-gray-800';

export const NOW_DOT_CLASS = `w-2 h-2 bg-red-500 rounded-full ${EDGE}`;
export const NOW_LINE_CLASS = `flex-1 h-0.5 bg-red-500 ${EDGE}`;

// `dot`: true draws the dot; 'spacer' keeps its width without drawing it, so
// a line that meets another side's (dotted) line starts at the same x.
export default function NowLineMarker({ dot = true }) {
  return (
    <div className="flex items-center" data-now-line>
      {dot === 'spacer'
        ? <div className="w-2 h-2 -ml-1 flex-shrink-0" />
        : dot && <div className={`${NOW_DOT_CLASS} -ml-1 flex-shrink-0`} data-now-dot />}
      <div className={NOW_LINE_CLASS} />
    </div>
  );
}
