import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The height of the header that sticks at the top of a scrolling timeline, in
 * px, kept as it changes (the all-day strip under the dates opens and closes).
 * A timeline hands it to its cards as `--timeline-head`, so a card's title
 * stops under the header, not behind it (`.card-head` in index.css).
 */
export default function useStickyHeadHeight(headerRef) {
  const [height, setHeight] = useState(0);
  const watched = useRef({ el: null, observer: null });
  // Looked at on every render: a view that waits for its data draws the header
  // later than its first render. The element is watched once.
  useLayoutEffect(() => {
    const el = headerRef?.current ?? null;
    if (el === watched.current.el) return;
    watched.current.observer?.disconnect();
    watched.current = { el, observer: null };
    if (!el) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    watched.current.observer = new ResizeObserver(measure);
    watched.current.observer.observe(el);
  });
  useLayoutEffect(() => () => {
    watched.current.observer?.disconnect();
    watched.current = { el: null, observer: null };
  }, []);
  return height;
}
