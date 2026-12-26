import { useEffect, useRef } from 'react';
import { isNativeIOS } from '../native.js';

/**
 * Call `onResize` when the viewport changes size (a fold, a turned device, a
 * resized window) while `active`. For anything placed from a measurement taken
 * once: a popover pinned to where its button was measures again, or closes.
 *
 * In the iOS app the page also shrinks for the keyboard (ContentView.swift): a
 * change of height alone, which moves no button. It is passed on only with
 * `keyboard`, or a menu opened as the keyboard went down would close at once.
 */
export default function useViewportResize(active, onResize, { keyboard = false } = {}) {
  const latest = useRef(onResize);
  useEffect(() => { latest.current = onResize; });
  useEffect(() => {
    if (!active || typeof window === 'undefined' || !window.addEventListener) return undefined;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const onChange = () => {
      if (window.innerWidth === width && window.innerHeight === height) return;
      const keyboardOnly = window.innerWidth === width && isNativeIOS();
      width = window.innerWidth;
      height = window.innerHeight;
      if (keyboard || !keyboardOnly) latest.current();
    };
    window.addEventListener('resize', onChange);
    return () => window.removeEventListener?.('resize', onChange);
  }, [active, keyboard]);
}
