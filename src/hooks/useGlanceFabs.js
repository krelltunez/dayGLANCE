import { useState } from 'react';
import useMediaQuery from './useMediaQuery.js';
import { SHORT_QUERY } from '../utils/viewport.js';
import { readGlanceFabsCollapsed, writeGlanceFabsCollapsed } from '../utils/glanceFabs.js';

/**
 * Collapsed state for a layout's GLANCE action buttons.
 *
 * MobileLayout and DesktopLayout never render together (App picks one on
 * isMobile), so an instance per layout is not a split source of truth — they
 * read and write the same key, so whichever layout a device lands in, the
 * choice is the one it was left in. Deliberately not lifted into context: no
 * other surface needs to know, and the buttons are self-contained.
 *
 * Until the user has chosen, the buttons start open, except on a short
 * viewport, where three of them cover most of the list.
 */
export default function useGlanceFabs() {
  const [choice, setChoice] = useState(readGlanceFabsCollapsed);
  const short = useMediaQuery(SHORT_QUERY);
  const collapsed = choice ?? short;

  const toggle = () => {
    writeGlanceFabsCollapsed(!collapsed);
    setChoice(!collapsed);
  };

  return { collapsed, toggle };
}
