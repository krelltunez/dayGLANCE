import React, { useEffect, useRef, useState } from 'react';
import { CalendarClock, Check, CheckCircle2, Circle, ExternalLink, Inbox, Minus, Plus, Target } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { stripWikilinks } from '../utils/taskUtils.js';
import { HabitRing } from './HabitRing.jsx';

// Watch-face complications for the Day Dial: up to four small readouts on
// the face itself, each one actionable.
//
// They sit at the corners of a square inscribed in the dial — the Apple
// Watch position — because every other candidate is already spoken for. The
// weather ring puts a temperature at r=250 on each diagonal and the hour
// labels put "03/09/15/21" at r=478 on the same four axes, so a complication
// has to clear both: inside the temperatures it collides with the hub's own
// typography, and between them there is no gap. Outside the labels there is
// nothing but dead corner.
//
// HTML rather than SVG, like the hub, so the habit rings can be the app's
// own HabitRing component instead of a second implementation of it that
// would drift. That means the slots are positioned in px off the dial's
// measured size, which the parent passes in.

// Slot radius as a fraction of the dial's radius, where 1.0 is the viewBox's
// half-height. The hour labels sit at 0.96, so a slot has to clear that:
// 1.2 puts it in the corner of the square the circle is inscribed in, which
// is the only part of the face nothing else uses. Mocked against the
// alternative (inside the ring, around the hub) — there the readouts crowd
// the clock and collide with the hub's own narration line.
const SLOT_R = 1.2;
const SLOT_DIAGONAL = Math.SQRT1_2;

// Where each slot sits, as a fraction of the dial's radius from centre.
export const COMPLICATION_SLOTS = [
  { key: 'tl', x: -SLOT_R * SLOT_DIAGONAL, y: -SLOT_R * SLOT_DIAGONAL },
  { key: 'tr', x: SLOT_R * SLOT_DIAGONAL, y: -SLOT_R * SLOT_DIAGONAL },
  { key: 'bl', x: -SLOT_R * SLOT_DIAGONAL, y: SLOT_R * SLOT_DIAGONAL },
  { key: 'br', x: SLOT_R * SLOT_DIAGONAL, y: SLOT_R * SLOT_DIAGONAL },
];

// Three sizes, chosen from the dial's measured diameter rather than from a
// viewport breakpoint — the dial is sized by the space the modal gives it,
// so the same window can produce very different faces (sidebar open, tray
// popup, rotated wall panel). A readout that reads well on a 13" laptop is
// a speck on a 27" display; each tier keeps the slot at roughly the same
// share of the face.
export const COMPLICATION_SIZES = [
  { key: 'sm', minDialPx: 520, dot: 46, icon: 15, count: 'text-lg', label: 'text-[10px]' },
  { key: 'md', minDialPx: 700, dot: 58, icon: 18, count: 'text-2xl', label: 'text-[11px]' },
  { key: 'lg', minDialPx: 860, dot: 74, icon: 22, count: 'text-3xl', label: 'text-xs' },
];

// Below the smallest tier the face has no room for readouts that must stay
// legible and tappable — a phone dial is ~385px across, and four corner
// slots on it would sit on top of the hub's own text.
export const COMPLICATION_MIN_DIAL_PX = COMPLICATION_SIZES[0].minDialPx;

/** The largest tier the measured face can carry, or null if it can carry none. */
export const complicationSize = (dialPx) => {
  if (!dialPx) return null;
  let found = null;
  for (const size of COMPLICATION_SIZES) if (dialPx >= size.minDialPx) found = size;
  return found;
};

// How long a press has to be held before it means "open the sheet" rather
// than "add one" — the same 500ms GLANCE's habit rings use, so the gesture
// is one habit, not two.
const HOLD_MS = 500;

const COUNT_KINDS = { inbox: Inbox, deadlines: CalendarClock };

/** The readouts drawn as a proportion ring rather than a number or a habit. */
const RING_KINDS = new Set(['done', 'aligned', 'project']);

/** Ring props per kind: what it is a proportion OF, and what it calls itself. */
const ringProps = (item, t) => {
  const pct = Math.round(item.fraction * 100);
  if (item.kind === 'aligned') {
    return {
      fraction: item.fraction, value: pct,
      // Only a day with time in it can be fully aligned; an empty day is 0%,
      // not a quiet win.
      met: item.totalMinutes > 0 && item.alignedMinutes >= item.totalMinutes,
      label: t('dial.aligned', 'Aligned'),
      ariaLabel: t('dial.alignedLabel',
        'Aligned: {{percent}}%, {{aligned}} of {{total}} minutes on a project',
        { percent: pct, aligned: item.alignedMinutes, total: item.totalMinutes }),
    };
  }
  if (item.kind === 'project') {
    return {
      fraction: item.fraction, value: pct,
      met: item.total > 0 && item.done >= item.total,
      label: item.project.title,
      ariaLabel: t('dial.projectLabel', '{{name}}: {{percent}}%, {{done}} of {{total}} tasks',
        { name: item.project.title, percent: pct, done: item.done, total: item.total }),
    };
  }
  return {
    fraction: item.fraction, value: pct,
    met: item.totalMinutes > 0 && item.doneMinutes >= item.totalMinutes,
    label: t('dial.done', 'Done'),
    ariaLabel: t('dial.doneLabel', 'Done: {{percent}}%, {{done}} of {{total}} minutes',
      { percent: pct, done: item.doneMinutes, total: item.totalMinutes }),
  };
};

/** What the open sheet calls itself, for its accessible name. */
const sheetTitle = (item, t) => {
  if (item.kind === 'habit') return item.habit.name;
  if (item.kind === 'project') return item.project.title;
  if (item.kind === 'aligned') return t('dial.aligned', 'Aligned');
  if (item.kind === 'done') return t('dial.done', 'Done');
  return item.kind === 'inbox' ? t('dial.inbox', 'Inbox') : t('dial.deadlines', 'Deadlines');
};

// The completion ring turns green at target, the same signal HabitRing
// gives when a habit's goal is met — one vocabulary for "you're there".
const DONE_COLOR = '#ffffff';
const DONE_MET_COLOR = '#22c55e';

/**
 * A habit's own ring, wired the way GLANCE wires it: a tap adds one, a hold
 * (or a right-click / context-menu key) opens the sheet. The dimming is the
 * point of the wrapper — HabitRing paints a saturated brand colour that is
 * right in a sidebar but wrong on the face, where the orange now-line has to
 * stay the brightest thing on screen. Hovering restores it.
 */
function HabitSlot({ item, size, onOpen, onIncrement, t }) {
  const timer = useRef(null);
  const held = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  // A health-synced habit's count is not ours to add to (GLANCE disables the
  // tap for exactly this reason), so there a tap opens the sheet instead.
  const canIncrement = !item.habit.source;

  const startHold = () => {
    held.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { held.current = true; onOpen(); }, HOLD_MS);
  };
  const cancelHold = () => clearTimeout(timer.current);

  return (
    <div className="opacity-65 saturate-[.45] transition-[opacity,filter] duration-200 hover:opacity-100 hover:saturate-100">
      <HabitRing
        size={size.dot}
        habit={item.habit}
        count={item.count}
        darkMode
        // Match the count subdials' caption, so "5/8" and "INBOX" sit at the
        // same weight on the same baseline instead of one tier apart.
        countClassName={size.label}
        ariaLabel={t('dial.habitLabel', '{{name}}: {{count}} of {{target}}', {
          name: item.habit.name, count: item.count, target: item.habit.target,
        })}
        onClick={() => {
          // The hold already did something; don't also count the click it
          // leaves behind.
          if (held.current) { held.current = false; return; }
          if (canIncrement) onIncrement(); else onOpen();
        }}
        onContextMenu={(e) => { e.preventDefault(); cancelHold(); onOpen(); }}
        onMouseDown={startHold}
        onMouseUp={cancelHold}
        onMouseLeave={cancelHold}
        onTouchStart={startHold}
        onTouchEnd={cancelHold}
      />
    </div>
  );
}

/**
 * How much of the day's planned work is done, as a ring around the same
 * recessed disc the counts use.
 *
 * A subdial rather than an arc on the ring: angle means time of day
 * everywhere else on this face, so a sweep encoding a fraction would read
 * as a span of hours. Out here nothing is claiming to be a clock.
 */
// Every readout measured as a proportion draws the same object: Done,
// Aligned and a project's progress are three questions with one shape, and a
// second ring implementation would drift from this one. HabitRing's exact
// proportions (radius 0.38 of the box, stroke 3), so the rings on the face
// are all the same weight. Flush with the disc's edge instead — which is
// where this started — the ring crowds the caption underneath it.
function RingSlot({ size, onOpen, fraction, value, met, label, ariaLabel }) {
  const stroke = 3;
  const r = size.dot * 0.38;
  const circumference = 2 * Math.PI * r;
  return (
    <button
      onClick={onOpen}
      aria-label={ariaLabel}
      className="flex flex-col items-center gap-0.5 transition-transform active:scale-95"
    >
      <span
        className="relative flex items-center justify-center rounded-full"
        style={{
          width: size.dot,
          height: size.dot,
          background: 'radial-gradient(circle at 50% 28%, rgba(255,255,255,0.06), rgba(255,255,255,0.015) 72%)',
          boxShadow: 'inset 0 1px 1px rgba(0,0,0,0.35)',
        }}
      >
        <svg
          width={size.dot} height={size.dot} viewBox={`0 0 ${size.dot} ${size.dot}`}
          className="absolute inset-0 -rotate-90" aria-hidden="true"
        >
          <circle
            cx={size.dot / 2} cy={size.dot / 2} r={r}
            fill="none" stroke="#ffffff" strokeOpacity={0.1} strokeWidth={stroke}
          />
          <circle
            cx={size.dot / 2} cy={size.dot / 2} r={r}
            fill="none" stroke={met ? DONE_MET_COLOR : DONE_COLOR}
            strokeOpacity={met ? 0.75 : 0.55}
            strokeWidth={stroke} strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - Math.min(1, fraction))}
            className="transition-all duration-500"
          />
        </svg>
        {/* "100" is the one three-digit value, and it measures 50px inside a
            53px ring — jammed against the stroke. It is also the only value
            worth a mark rather than a number, and HabitRing already says
            "goal met" with a check, so the face keeps one vocabulary. */}
        {met ? (
          <Check
            size={Math.round(size.dot * 0.34)} strokeWidth={2.5}
            style={{ color: DONE_MET_COLOR }} aria-hidden="true"
          />
        ) : (
          <span className={`text-white/85 ${size.count} font-medium leading-none tabular-nums`}>
            {value}
          </span>
        )}
      </span>
      {/* Two lines, because a project's title is the caption here and real
          ones run long — "Billing Integration" truncates to "BILLING INTEGR…"
          on one. Slightly tighter tracking buys most of a word back, and the
          slots sit in dead corner so the second line costs nothing. */}
      <span
        className={`text-white/35 ${size.label} uppercase tracking-[0.1em] leading-tight max-w-[8.5rem] text-center line-clamp-2`}
      >
        {label}
      </span>
    </button>
  );
}

/**
 * A count readout, dressed as a chronograph subdial: a recessed disc with a
 * hairline rim, the icon and figure inside it, the name printed underneath —
 * which is also where HabitRing prints its own "5/8", so the two kinds of
 * complication sit on the same baseline.
 */
function CountSlot({ item, size, onOpen, t }) {
  const Icon = COUNT_KINDS[item.kind] || Inbox;
  const label = item.kind === 'inbox'
    ? t('dial.inbox', 'Inbox')
    : t('dial.deadlines', 'Deadlines');
  return (
    <button
      onClick={onOpen}
      aria-label={`${label}: ${item.count}`}
      className="flex flex-col items-center gap-0.5 transition-transform active:scale-95"
    >
      <span
        className="flex flex-col items-center justify-center rounded-full border border-white/10 hover:border-white/20 transition-colors"
        style={{
          width: size.dot,
          height: size.dot,
          // Lit from above, like the face's other recessed elements.
          background: 'radial-gradient(circle at 50% 28%, rgba(255,255,255,0.06), rgba(255,255,255,0.015) 72%)',
          boxShadow: 'inset 0 1px 1px rgba(0,0,0,0.35)',
        }}
      >
        <Icon size={size.icon} strokeWidth={1.75} className="text-white/45" aria-hidden="true" />
        <span className={`text-white/85 ${size.count} font-medium leading-none tabular-nums mt-0.5`}>
          {item.count}
        </span>
      </span>
      <span className={`text-white/35 ${size.label} uppercase tracking-[0.14em] leading-none`}>{label}</span>
    </button>
  );
}

const DialComplications = ({ items, dialPx, onOpenTask, onSetHabitCount, onIncrementHabit, onToggleComplete, onToggleTaskComplete }) => {
  const { t } = useTranslation();
  const [openKey, setOpenKey] = useState(null);
  const sheetRef = useRef(null);
  const open = items.find((i) => i?.key === openKey) || null;

  // Esc closes this sheet before anything above it — the same capture-phase
  // rung the block sheet and the layers panel already use.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setOpenKey(null);
    };
    document.addEventListener('keydown', onKeyDown, true);
    // A habit sheet exists to add one, so the keyboard lands on "+", not on
    // the minus that happens to come first in the row.
    const buttons = sheetRef.current?.querySelectorAll('button');
    const first = open.kind === 'habit' ? buttons?.[buttons.length - 1] : buttons?.[0];
    first?.focus();
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  const size = complicationSize(dialPx);
  // `items` is slot-indexed and may hold nulls: a readout that means nothing
  // on the date being viewed keeps its corner rather than letting the rest
  // shuffle along. So "nothing to draw" is about content, not length.
  if (!items.some(Boolean) || !size) return null;
  const r = dialPx / 2;

  return (
    <>
      {items.map((item, i) => {
        const slot = COMPLICATION_SLOTS[i];
        if (!item || !slot) return null;
        return (
          <div
            key={item.key}
            className="absolute z-10 flex items-center justify-center"
            style={{
              left: `calc(50% + ${slot.x * r}px)`,
              top: `calc(50% + ${slot.y * r}px)`,
              transform: 'translate(-50%, -50%)',
            }}
          >
            {RING_KINDS.has(item.kind) ? (
              <RingSlot size={size} onOpen={() => setOpenKey(item.key)} {...ringProps(item, t)} />
            ) : item.kind === 'habit' ? (
              <HabitSlot
                item={item}
                size={size}
                t={t}
                onOpen={() => setOpenKey(item.key)}
                onIncrement={() => onIncrementHabit?.(item.habit)}
              />
            ) : (
              <CountSlot item={item} size={size} t={t} onOpen={() => setOpenKey(item.key)} />
            )}
          </div>
        );
      })}

      {open && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center"
          onClick={() => setOpenKey(null)}
        >
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label={sheetTitle(open, t)}
            className="w-[min(86%,360px)] rounded-2xl border border-white/10 bg-[#12151c] px-5 py-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {open.kind === 'aligned' ? (
              <>
                <div className="flex items-center gap-2">
                  <Target size={15} strokeWidth={1.75} className="text-white/45" aria-hidden="true" />
                  <span className="text-white/90 text-base font-medium">{t('dial.aligned', 'Aligned')}</span>
                  <span className="text-white/35 text-sm tabular-nums ml-auto">
                    {t('dial.alignedOf', '{{aligned}} of {{total}} min', {
                      aligned: open.alignedMinutes, total: open.totalMinutes,
                    })}
                  </span>
                </div>
                {open.totalMinutes === 0 ? (
                  <div className="mt-3 text-white/35 text-sm">{t('dial.nothingHere', 'Nothing here')}</div>
                ) : (
                  <div className="mt-3 space-y-1 max-h-[46vh] overflow-y-auto">
                    {/* Where the aligned time went, heaviest first. Read-only:
                        a project is not something you tick off from here. */}
                    {open.byProject.map((row) => (
                      <div
                        key={row.id}
                        className="w-full flex items-center gap-2.5 rounded-lg bg-white/5 px-3 py-2"
                      >
                        <Target size={14} className="text-white/30 flex-shrink-0" aria-hidden="true" />
                        <span className="flex-1 min-w-0 truncate text-white/85 text-sm">{row.title}</span>
                        <span className="text-white/30 text-xs tabular-nums flex-shrink-0">{row.minutes}m</span>
                      </div>
                    ))}
                    {/* The readout's own action: the unfiled blocks, each one
                        a tap from the editor that can give it a project. This
                        is the thing you would do about a low number. */}
                    {open.unaligned.slice(0, 12).map((task) => (
                      <button
                        key={task.id}
                        onClick={() => { setOpenKey(null); onOpenTask(task); }}
                        className="w-full flex items-center gap-2.5 rounded-lg bg-white/[0.02] hover:bg-white/10 active:bg-white/15 px-3 py-2 text-left transition-colors"
                      >
                        <Circle size={14} className="text-white/20 flex-shrink-0" aria-hidden="true" />
                        <span className="flex-1 min-w-0 truncate text-white/55 text-sm">
                          {stripWikilinks(task.title)}
                        </span>
                        <ExternalLink size={14} className="text-white/25 flex-shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                    {open.unaligned.length > 12 && (
                      <div className="pt-1 text-center text-white/35 text-xs">
                        {t('dial.allDayMore', '{{count}} more', { count: open.unaligned.length - 12 })}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : open.kind === 'project' ? (
              <>
                <div className="flex items-center gap-2">
                  <Target size={15} strokeWidth={1.75} className="text-white/45" aria-hidden="true" />
                  <span className="flex-1 min-w-0 truncate text-white/90 text-base font-medium">
                    {open.project.title}
                  </span>
                  <span className="text-white/35 text-sm tabular-nums flex-shrink-0">
                    {open.done}/{open.total}
                  </span>
                </div>
                {open.remaining.length === 0 ? (
                  <div className="mt-3 text-white/35 text-sm">
                    {open.total > 0
                      ? t('dial.projectClear', 'Every task on this project is done')
                      : t('dial.nothingHere', 'Nothing here')}
                  </div>
                ) : (
                  /* What is left on the project, wherever it is scheduled —
                     most of a backlog is unscheduled, so this is the only
                     place on the face it shows up at all. */
                  <div className="mt-3 space-y-1 max-h-[46vh] overflow-y-auto">
                    {open.remaining.slice(0, 12).map((task) => (
                      <div
                        key={task.id}
                        className="w-full flex items-center rounded-lg bg-white/5 hover:bg-white/10 transition-colors"
                      >
                        <button
                          onClick={() => onToggleTaskComplete?.(task)}
                          aria-label={t('dial.markComplete', 'Mark complete')}
                          aria-pressed={false}
                          className="flex-shrink-0 pl-3 pr-2 py-2 active:scale-90 transition-transform"
                        >
                          <Circle size={16} className="text-white/30" />
                        </button>
                        <button
                          onClick={() => { setOpenKey(null); onOpenTask(task); }}
                          className="flex-1 min-w-0 flex items-center gap-2.5 pr-3 py-2 text-left active:bg-white/10 rounded-r-lg transition-colors"
                        >
                          <span className="flex-1 min-w-0 truncate text-white/85 text-sm">
                            {stripWikilinks(task.title)}
                          </span>
                          <span className="text-white/30 text-xs tabular-nums flex-shrink-0">
                            {/* A scheduled task's own day; its deadline is hidden while it is scheduled (#2553). */}
                            {task.date || task.deadline || ''}
                          </span>
                          <ExternalLink size={14} className="text-white/30 flex-shrink-0" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    {open.remaining.length > 12 && (
                      <div className="pt-1 text-center text-white/35 text-xs">
                        {t('dial.allDayMore', '{{count}} more', { count: open.remaining.length - 12 })}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : open.kind === 'done' ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-white/90 text-base font-medium">{t('dial.done', 'Done')}</span>
                  <span className="text-white/35 text-sm tabular-nums ml-auto">
                    {Math.round(open.fraction * 100)}%
                  </span>
                </div>
                {open.remaining.length === 0 ? (
                  <div className="mt-3 text-white/35 text-sm">
                    {open.totalMinutes > 0
                      ? t('dial.allDone', 'Everything scheduled is done')
                      : t('dial.nothingHere', 'Nothing here')}
                  </div>
                ) : (
                  /* What's left, and the readout's own action: ticking one
                     off here moves the ring you just tapped. */
                  <div className="mt-3 space-y-1 max-h-[46vh] overflow-y-auto">
                    {open.remaining.slice(0, 12).map((task) => (
                      <button
                        key={task.id}
                        onClick={() => onToggleComplete?.(task)}
                        className="w-full flex items-center gap-2.5 rounded-lg bg-white/5 hover:bg-white/10 active:bg-white/15 px-3 py-2 text-left transition-colors"
                      >
                        <Check size={14} className="text-white/30 flex-shrink-0" aria-hidden="true" />
                        <span className="flex-1 min-w-0 truncate text-white/85 text-sm">
                          {stripWikilinks(task.title)}
                        </span>
                        <span className="text-white/30 text-xs tabular-nums flex-shrink-0">{task.startTime}</span>
                      </button>
                    ))}
                    {open.remaining.length > 12 && (
                      <div className="pt-1 text-center text-white/35 text-xs">
                        {t('dial.allDayMore', '{{count}} more', { count: open.remaining.length - 12 })}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : open.kind === 'habit' ? (
              <>
                <div className="text-white/90 text-base font-medium text-center">{open.habit.name}</div>
                {/* The whole point of a habit on the face: put one more in
                    without going anywhere. */}
                <div className="mt-3.5 flex items-center justify-center gap-5">
                  <button
                    onClick={() => onSetHabitCount(open.habit, Math.max(0, open.count - 1))}
                    aria-label={t('dial.habitRemove', 'Remove one')}
                    className="w-11 h-11 rounded-full bg-white/5 hover:bg-white/10 active:bg-white/15 flex items-center justify-center text-white/70 transition-colors"
                  >
                    <Minus size={18} />
                  </button>
                  <span className="text-white text-3xl font-semibold tabular-nums min-w-[2ch] text-center">
                    {open.count}
                  </span>
                  <button
                    onClick={() => onSetHabitCount(open.habit, open.count + 1)}
                    aria-label={t('dial.habitAdd', 'Add one')}
                    className="w-11 h-11 rounded-full bg-white/5 hover:bg-white/10 active:bg-white/15 flex items-center justify-center text-white/70 transition-colors"
                  >
                    <Plus size={18} />
                  </button>
                </div>
                <div className="mt-2 text-center text-white/35 text-xs">
                  {t('dial.habitTarget', 'of {{target}}', { target: open.habit.target })}
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  {React.createElement(COUNT_KINDS[open.kind] || Inbox, {
                    size: 15, strokeWidth: 1.75, className: 'text-white/45', 'aria-hidden': 'true',
                  })}
                  <span className="text-white/90 text-base font-medium">
                    {open.kind === 'inbox' ? t('dial.inbox', 'Inbox') : t('dial.deadlines', 'Deadlines')}
                  </span>
                  <span className="text-white/35 text-sm tabular-nums ml-auto">{open.count}</span>
                </div>
                {open.items.length === 0 ? (
                  <div className="mt-3 text-white/35 text-sm">{t('dial.nothingHere', 'Nothing here')}</div>
                ) : (
                  <div className="mt-3 space-y-1 max-h-[46vh] overflow-y-auto">
                    {/* Two actions, both visible: the circle ticks it off
                        without leaving the dial, the rest of the row still
                        opens the editor — which is the only way to give a
                        deadline a time, so it could not just be replaced. A
                        button cannot nest inside a button, hence the row is
                        a div holding two. */}
                    {open.items.slice(0, 12).map((task) => (
                      <div
                        key={task.id}
                        className="w-full flex items-center rounded-lg bg-white/5 hover:bg-white/10 transition-colors"
                      >
                        <button
                          onClick={() => onToggleTaskComplete?.(task)}
                          aria-label={task.completed
                            ? t('dial.markNotComplete', 'Mark not complete')
                            : t('dial.markComplete', 'Mark complete')}
                          aria-pressed={!!task.completed}
                          className="flex-shrink-0 pl-3 pr-2 py-2 active:scale-90 transition-transform"
                        >
                          {task.completed
                            ? <CheckCircle2 size={16} className="text-green-500/80" />
                            : <Circle size={16} className="text-white/30" />}
                        </button>
                        <button
                          onClick={() => { setOpenKey(null); onOpenTask(task); }}
                          className="flex-1 min-w-0 flex items-center gap-2.5 pr-3 py-2 text-left active:bg-white/10 rounded-r-lg transition-colors"
                        >
                          <span className={`flex-1 min-w-0 truncate text-sm ${
                            task.completed ? 'text-white/35 line-through' : 'text-white/85'}`}
                          >
                            {stripWikilinks(task.title)}
                          </span>
                          <ExternalLink size={14} className="text-white/30 flex-shrink-0" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    {open.items.length > 12 && (
                      <div className="pt-1 text-center text-white/35 text-xs">
                        {t('dial.allDayMore', '{{count}} more', { count: open.items.length - 12 })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default DialComplications;
