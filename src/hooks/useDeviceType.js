import { useState, useEffect } from 'react';
import { layoutHeld, onLayoutReleased } from '../utils/layoutHold.js';

// Hook to detect device type using touch-primary detection + viewport width.
// Touch-primary (pointer: coarse + hover: none) distinguishes tablets from
// small desktop/laptop screens that happen to be under 1200px wide.
const useDeviceType = () => {
  const compute = () => {
    if (typeof window === 'undefined') return { isPhone: false, isMobile: false, isTablet: false, touchPrimary: false };
    const w = window.innerWidth;
    const touchPrimary = window.matchMedia('(pointer: coarse) and (hover: none)').matches
      || (navigator.maxTouchPoints > 0 && !window.matchMedia('(pointer: fine)').matches);
    // Use screen dimensions for phone detection — Math.min gives the
    // physical short side regardless of current orientation.
    const shortSide = Math.min(screen.width, screen.height);
    const isPhone = touchPrimary && shortSide < 600;
    const isMobile = isPhone || w < 721;
    const isTablet = !isPhone && touchPrimary && w >= 721 && w < 1200;
    // touchPrimary is the input, not the layout: a touch screen 1200px or
    // wider is laid out as a desktop but still has no mouse to drag with
    // (utils/touchDragBridge.js).
    return { isPhone, isMobile, isTablet, touchPrimary };
  };

  const [device, setDevice] = useState(compute);

  useEffect(() => {
    // Use a functional update so we can return the previous state object unchanged
    // when the computed values haven't actually changed (e.g. keyboard show/hide
    // on Android adjustResize fires resize events without changing isMobile/isTablet).
    // Returning the same reference lets React bail out and avoids a full app re-render
    // on every keyboard open/close.
    // While a form inside the layout is open the answer waits (layoutHold.js).
    const update = () => !layoutHeld() && setDevice(prev => {
      const next = compute();
      if (prev.isPhone === next.isPhone && prev.isMobile === next.isMobile && prev.isTablet === next.isTablet && prev.touchPrimary === next.touchPrimary) {
        return prev;
      }
      return next;
    });
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    // Also listen for pointer/hover changes (e.g. tablet keyboard attached/detached)
    const mq = window.matchMedia('(pointer: coarse) and (hover: none)');
    mq.addEventListener('change', update);
    const stopWaiting = onLayoutReleased(update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      mq.removeEventListener('change', update);
      stopWaiting();
    };
  }, []);

  return device;
};

export default useDeviceType;
