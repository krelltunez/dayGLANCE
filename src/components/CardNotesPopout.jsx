import React, { useLayoutEffect, useRef, useState } from 'react';
import { placeNotesPanel } from '../utils/notesPanelPlacement.js';

/** The gap to the card. The panel's own top margin is this gap elsewhere; inside a scroller it would be a band of colour. */
const GAP_PX = 8;

/**
 * The notes panel hung from a timeline card. With `room` (the column's space
 * above and below the card) it is placed by the height it has when it opens
 * and scrolls past what the column can show (utils/notesPanelPlacement.js);
 * the side is then kept, so it does not jump while a note is typed. Without,
 * the caller says which side (`above`), at `offset`.
 */
export default function CardNotesPopout({ room, cardHeight, above, offset, color, darkMode, children }) {
  const ref = useRef(null);
  const [natural, setNatural] = useState(0);
  useLayoutEffect(() => { setNatural(ref.current.offsetHeight + GAP_PX); }, []);
  const placed = room ? placeNotesPanel(natural, room, cardHeight) : { above, offset };
  return (
    <div className="notes-panel-container absolute left-0 right-0 z-40" style={{ [placed.above ? 'bottom' : 'top']: placed.offset }}>
      <div
        ref={ref}
        data-card-notes
        className={`${color} rounded-lg shadow-lg ${room ? `${placed.above ? 'mb-2' : 'mt-2'} [&>*]:!mt-0 overflow-y-auto ${darkMode ? 'dark-scrollbar' : ''}` : placed.above ? 'mb-1' : 'mt-1'}`}
        // Uncapped until it has been measured.
        style={room && natural ? { maxHeight: placed.maxHeight - GAP_PX } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
