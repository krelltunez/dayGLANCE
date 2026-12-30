import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

// The widest first. The Energy icon goes last of what is drawn: without it the
// number reads as the count of the target it stands beside. Only then does a
// long weekday (Portuguese) give way.
export const STEPS = [
  { dateFormat: { month: 'short', day: 'numeric' }, textClass: '', weekdayClass: '', energyIcon: true },
  { dateFormat: { month: 'numeric', day: 'numeric' }, textClass: '', weekdayClass: '', energyIcon: true },
  { dateFormat: { day: 'numeric' }, textClass: 'text-sm', weekdayClass: '', energyIcon: true },
  { dateFormat: { day: 'numeric' }, textClass: 'text-sm min-w-0', weekdayClass: 'min-w-0 truncate', energyIcon: false },
];

/**
 * How a seven-day strip writes its days (WEEK's header, SCHED's): "Sep 16"
 * where every day's line fits its column, else "9/16", else the day alone in
 * smaller type (the title above names the month), and last without the Energy
 * score's icon; the same for the whole row. Decided from the drawn widths,
 * never by the view, the language or the screen: a day's line also holds two
 * buttons and, some days, its key tasks and its Energy score, and a column
 * that grew to hold them would leave its lane.
 *
 * `content` names everything else the lines are drawn from. When it or the
 * column's width changes the widest is drawn and measured again, before the
 * browser paints. Put `ref` on the first day's cell; every cell holds one
 * element, its line.
 */
export default function useStripDateFormat(content) {
  const [cell, setCell] = useState(null);
  const [width, setWidth] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);
  // What the step was measured for; `settled` once it is the one to keep.
  const [{ step, forDrawn, settled }, setState] = useState({ step: 0, forDrawn: null, settled: false });
  const ref = useCallback((el) => setCell(el), []);
  const drawn = `${content}|${width}|${fontsReady}`;

  useEffect(() => {
    if (!cell || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setWidth(Math.round(cell.getBoundingClientRect().width)));
    observer.observe(cell);
    return () => observer.disconnect();
  }, [cell]);

  useEffect(() => {
    let live = true;
    document.fonts?.ready?.then(() => { if (live) setFontsReady(true); });
    return () => { live = false; };
  }, []);

  useLayoutEffect(() => {
    if (!cell || (settled && forDrawn === drawn)) return;
    if (forDrawn !== drawn) { setState({ step: 0, forDrawn: drawn, settled: false }); return; }
    const cells = [...cell.parentElement.querySelectorAll('[data-strip-day]')];
    const fits = cells.every((c) => c.firstElementChild.getBoundingClientRect().width <= c.clientWidth);
    if (fits || step === STEPS.length - 1) setState({ step, forDrawn, settled: true });
    else setState({ step: step + 1, forDrawn, settled: false });
  }, [cell, drawn, step, forDrawn, settled]);

  return { ref, ...STEPS[step] };
}
