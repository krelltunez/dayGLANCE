import { useEffect, useRef } from 'react';

/**
 * Call `onResize` when the viewport changes size (a fold, a turned device, a
 * resized window) while `active`. For anything placed from a measurement taken
 * once: a popover pinned to where its button was measures again, or closes.
 */
export default function useViewportResize(active, onResize) {
  const latest = useRef(onResize);
  useEffect(() => { latest.current = onResize; });
  useEffect(() => {
    if (!active || typeof window === 'undefined' || !window.addEventListener) return undefined;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const onChange = () => {
      if (window.innerWidth === width && window.innerHeight === height) return;
      width = window.innerWidth;
      height = window.innerHeight;
      latest.current();
    };
    window.addEventListener('resize', onChange);
    return () => window.removeEventListener?.('resize', onChange);
  }, [active]);
}
