import { useState, useEffect } from 'react';
import { isSideways } from '../utils/viewport.js';
import { isTextEntry } from '../utils/keyboardInset.js';

// Landscape means the viewport is wider than tall AND the device itself is not
// held upright (#2258). The viewport alone is not enough: where the on-screen
// keyboard shrinks the page (a WebView-based browser such as Fulguris, whose
// window resizes for the keyboard), a phone held in portrait gets a short,
// wide viewport and the landscape blocker covered the note being typed. The
// device's own orientation does not change for the keyboard, so it vetoes that
// case. Where the browser does not report one, the viewport decides, as before.
// Requiring both also keeps a tablet's layout from flipping while it types.
export function isLandscapeNow(win = typeof window !== 'undefined' ? window : undefined) {
  if (!win) return false;
  if (!(win.innerWidth > win.innerHeight)) return false;
  const type = win.screen?.orientation?.type;
  if (typeof type === 'string') return !type.startsWith('portrait');
  // Older WebKit: window.orientation is 0 or 180 when upright.
  if (typeof win.orientation === 'number') return Math.abs(win.orientation) === 90;
  return true;
}

// Whether a phone is on its side, which is what the "rotate your device" cover
// asks about: landscape by the rule above, and clearly wider than tall. A
// near-square screen (a flip phone's cover) is wider than tall the right way
// up, and the cover used to lock its owner out. The screen has to have that
// shape too: an unfolded iPhone Duo is truly in landscape, and the keyboard
// leaves a page of 867 x 337 on a screen that is nearly square.
export const isSidewaysNow = (win = typeof window !== 'undefined' ? window : undefined) => {
  if (!isLandscapeNow(win) || !isSideways(win.innerWidth, win.innerHeight)) return false;
  const { width, height } = win.screen ?? {};
  // Either way round: iOS gives the upright figures whichever way it is held.
  return !(width > 0 && height > 0) || isSideways(Math.max(width, height), Math.min(width, height));
};

// Hook to detect landscape orientation
const useIsLandscape = (read = isLandscapeNow) => {
  const [isLandscape, setIsLandscape] = useState(() => read());

  useEffect(() => {
    let width = window.innerWidth;
    const handleChange = () => {
      const sameWidth = window.innerWidth === width;
      width = window.innerWidth;
      const next = read();
      // A page that only lost height while a field has the focus lost it to the
      // keyboard. An iPad window taller than wide, on an iPad held sideways,
      // would otherwise change layout under the typing.
      if (next && sameWidth && isTextEntry(document.activeElement)) return;
      setIsLandscape(next);
    };
    const orientation = window.screen?.orientation;
    window.addEventListener('resize', handleChange);
    window.addEventListener('orientationchange', handleChange);
    orientation?.addEventListener?.('change', handleChange);
    return () => {
      window.removeEventListener('resize', handleChange);
      window.removeEventListener('orientationchange', handleChange);
      orientation?.removeEventListener?.('change', handleChange);
    };
  }, [read]);

  return isLandscape;
};

export default useIsLandscape;
