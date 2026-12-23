import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, CircleCheckBig, Compass } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';
import { TAILWIND_TO_HEX, getProjectColor } from '../../utils/colorUtils.js';
import { buildFan, fanFocusSet, ribbonPath, NO_WISH } from '../../utils/aspireFan.js';

/**
 * The Aspire fan (#1686): the Goals space's third view, beside List and
 * Roadmap, behind the Aspire switch. Wishes on the left; the goals that
 * answer them in bands by how far off their target date is; each goal's
 * projects beside it; a thread from every wish to its goals and from every
 * goal to its projects. What is drawn is `buildFan`'s (utils/aspireFan.js):
 * this file measures and draws, and decides nothing.
 *
 * Two shapes, one model. Where the view is at least FAN_MIN_PX wide it is
 * the fan, threads and all; narrower (a phone) it is the same wishes, goals
 * and projects as an outline, wish by wish, with no threads to draw. The
 * width is the view's own, measured, never the screen's: the desktop's
 * sidebar and a resized window change it.
 *
 * The threads are drawn from where the boxes are measured to be, after
 * layout, and measured again when the view's size changes. Never from an
 * assumed row height: a wish wraps, a goal holds five projects, and a
 * thread that misses its box says something false.
 */
export const FAN_MIN_PX = 640;

const NEUTRAL = '#a8a29e';
const goalHex = (goal) => TAILWIND_TO_HEX[goal.color] || '#3b82f6';

function useFanDate() {
  const { i18n } = useTranslation();
  return (dateStr) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(i18n.language, { month: 'short', year: 'numeric' });
  };
}

function WishNode({ wish, count, lit, focused, onFocus, nodeRef, none = false, palette }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      ref={nodeRef}
      onClick={onFocus}
      aria-pressed={focused}
      data-fan-wish={wish.id}
      data-fan-lit={lit ? '1' : '0'}
      className={`w-full min-w-0 text-left rounded-lg px-3 py-2 flex items-start gap-2 transition-opacity border ${
        none ? `border-dashed ${palette.noneBorder}` : palette.wishBorder
      } ${focused ? palette.focused : palette.wishBg} ${lit ? '' : 'opacity-35'}`}
    >
      {!none && <Compass size={13} className={`flex-shrink-0 mt-1 ${palette.compass}`} aria-hidden="true" />}
      <span className={`flex-1 min-w-0 break-words ${none ? `text-xs ${palette.muted}` : `font-brand text-[15px] leading-snug ${palette.ink}`}`}>
        {none ? t('aspire.noWishYet') : wish.text}
      </span>
      <span className={`flex-shrink-0 text-xs tabular-nums mt-0.5 ${palette.muted}`} aria-label={t('aspire.linkedGoals', { count })} data-fan-wish-count={count}>
        {count}
      </span>
    </button>
  );
}

function GoalNode({ goal, bandLabel = null, lit, focused, onFocus, onOpen, nodeRef, palette }) {
  const { t } = useTranslation();
  const fanDate = useFanDate();
  const done = goal.status === 'completed';
  return (
    <div
      ref={nodeRef}
      data-fan-goal={goal.id}
      data-fan-lit={lit ? '1' : '0'}
      className={`min-w-0 rounded-lg border flex items-stretch overflow-hidden transition-opacity ${palette.cardBorder} ${focused ? palette.focused : palette.card} ${lit ? '' : 'opacity-35'}`}
    >
      <span className="w-1 flex-shrink-0" style={{ background: goalHex(goal) }} />
      <button type="button" onClick={onFocus} aria-pressed={focused} className="flex-1 min-w-0 text-left px-2.5 py-2">
        <span className={`flex items-start gap-1.5 text-sm font-semibold leading-snug ${palette.ink}`}>
          {done && <CircleCheckBig size={13} className="flex-shrink-0 mt-0.5 text-emerald-500" aria-hidden="true" />}
          <span className="min-w-0 break-words" data-fan-goal-title>{goal.title}</span>
        </span>
        {(goal.targetDate || bandLabel) && (
          <span className={`block text-[11px] mt-0.5 ${palette.muted}`}>
            {[bandLabel, goal.targetDate ? fanDate(goal.targetDate) : null].filter(Boolean).join(' · ')}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${t('aspire.openGoal')}: ${goal.title}`}
        title={t('aspire.openGoal')}
        data-fan-open-goal={goal.id}
        className={`flex-shrink-0 px-2 flex items-center ${palette.muted} ${palette.hover}`}
      >
        <ArrowUpRight size={15} />
      </button>
    </div>
  );
}

function ProjectNode({ project, goal, lit, onOpen, nodeRef, palette }) {
  const done = project.status === 'completed';
  return (
    <button
      type="button"
      ref={nodeRef}
      onClick={onOpen}
      data-fan-project={project.id}
      data-fan-lit={lit ? '1' : '0'}
      className={`w-full min-w-0 text-left rounded-md border px-2 py-1.5 flex items-start gap-2 transition-opacity ${palette.cardBorder} ${palette.card} ${palette.hover} ${lit ? '' : 'opacity-35'}`}
    >
      <span className="w-2 h-2 rounded-full flex-shrink-0 mt-1.5" style={{ background: TAILWIND_TO_HEX[getProjectColor(project, goal)] || NEUTRAL }} />
      <span className={`min-w-0 break-words text-xs leading-snug ${done ? `line-through ${palette.muted}` : palette.ink}`}>{project.title}</span>
    </button>
  );
}

export default function AspireFan({ goals, projects, todayStr, focus = null, onFocus, onOpenGoal, onOpenProject, onOpenNotebook, stacked: forceStacked = false }) {
  const { darkMode } = useDayPlannerCtx();
  const { wishes = [] } = useFeaturesCtx();
  const { t } = useTranslation();

  const fan = useMemo(() => buildFan({ wishes, goals, projects, todayStr }), [wishes, goals, projects, todayStr]);
  const lit = useMemo(() => fanFocusSet(fan, focus), [fan, focus]);
  const isLit = (set, id) => !lit || lit[set].has(id);
  const toggle = (kind, id) => onFocus?.(focus && focus.kind === kind && focus.id === id ? null : { kind, id });

  const palette = darkMode
    ? {
        ink: 'text-stone-100', muted: 'text-stone-400', compass: 'text-amber-300',
        wishBg: 'bg-stone-800/60', wishBorder: 'border-stone-700', noneBorder: 'border-stone-600',
        card: 'bg-gray-800', cardBorder: 'border-gray-700', focused: 'bg-amber-900/30', hover: 'hover:bg-gray-700',
        rule: 'border-gray-700',
      }
    : {
        ink: 'text-stone-900', muted: 'text-stone-500', compass: 'text-amber-600',
        wishBg: 'bg-[#fdfbf5]', wishBorder: 'border-[#e9e3d2]', noneBorder: 'border-stone-300',
        card: 'bg-white', cardBorder: 'border-stone-200', focused: 'bg-amber-50', hover: 'hover:bg-stone-100',
        rule: 'border-stone-200',
      };

  // The view's own width decides its shape, and the measured boxes its threads.
  const rootRef = useRef(null);
  const nodes = useRef(new Map());
  const [width, setWidth] = useState(null);
  const [threads, setThreads] = useState([]);
  const stacked = forceStacked || (width !== null && width < FAN_MIN_PX);
  const setNode = (key) => (el) => { if (el) nodes.current.set(key, el); else nodes.current.delete(key); };

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const measure = () => {
      const base = root.getBoundingClientRect();
      setWidth((w) => (w === base.width ? w : base.width));
      if (stacked) { setThreads((cur) => (cur.length ? [] : cur)); return; }
      const box = (key) => {
        const el = nodes.current.get(key);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left - base.left, right: r.right - base.left, top: r.top - base.top, bottom: r.bottom - base.top };
      };
      const next = [];
      for (const link of fan.links) {
        const from = box(`${link.kind === 'wish' ? 'wish' : 'goal'}:${link.from}`);
        const to = box(`${link.kind === 'wish' ? 'goal' : 'project'}:${link.to}`);
        if (from && to) next.push({ key: `${link.from}>${link.to}`, kind: link.kind, goalId: link.goalId, from: link.from, to: link.to, d: ribbonPath(from, to) });
      }
      setThreads((cur) => (cur.length === next.length && cur.every((c, i) => c.key === next[i].key && c.d === next[i].d) ? cur : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [fan, stacked]);

  const goalById = useMemo(() => new Map(fan.bands.flatMap((b) => b.goals).map((r) => [r.goal.id, r.goal])), [fan]);
  const bandLabel = (key) => t(`aspire.band.${key}`);
  const heading = `text-[11px] font-semibold uppercase tracking-wider ${palette.muted}`;
  const notebookButton = (
    <button type="button" onClick={onOpenNotebook} data-fan-open-notebook className={`flex items-center gap-1.5 text-xs font-medium rounded px-1.5 py-1 ${palette.compass} ${palette.hover}`}>
      <BookOpen size={13} aria-hidden="true" /> {t('aspire.openNotebook')}
    </button>
  );
  const noWishes = wishes.length === 0 && (
    <p className={`text-xs leading-relaxed ${palette.muted}`} data-fan-no-wishes>{t('aspire.fanNoWishes')}</p>
  );
  const wishNodes = [
    ...fan.wishes.map((w) => ({ wish: w, count: w.goalIds.length, none: false })),
    ...(fan.unlinkedGoalIds.length ? [{ wish: { id: NO_WISH }, count: fan.unlinkedGoalIds.length, none: true }] : []),
  ];

  if (stacked) {
    const rows = fan.bands.flatMap((b) => b.goals.map((r) => ({ ...r, band: b.key })));
    return (
      <div ref={rootRef} data-aspire-fan="outline" className="flex flex-col gap-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className={heading}>{t('aspire.wishes')}</h3>
          {notebookButton}
        </div>
        {noWishes}
        {wishNodes.map(({ wish, count, none }) => (
          <section key={wish.id} data-fan-outline-wish={wish.id} className="flex flex-col gap-2">
            <WishNode wish={wish} count={count} none={none} lit focused={false} onFocus={none ? undefined : onOpenNotebook} palette={palette} />
            <div className={`ml-3 pl-3 border-l-2 flex flex-col gap-2 ${palette.rule}`}>
              {rows.filter((r) => r.wishId === wish.id).map((r) => (
                <div key={r.goal.id} className="flex flex-col gap-1.5 min-w-0">
                  <GoalNode goal={r.goal} bandLabel={bandLabel(r.band)} lit focused={false} onFocus={() => onOpenGoal?.(r.goal)} onOpen={() => onOpenGoal?.(r.goal)} palette={palette} />
                  {r.projects.length > 0 && (
                    <div className="ml-4 flex flex-col gap-1">
                      {r.projects.map((p) => <ProjectNode key={p.id} project={p} goal={r.goal} lit onOpen={() => onOpenProject?.(p)} palette={palette} />)}
                    </div>
                  )}
                </div>
              ))}
              {count === 0 && <p className={`text-xs ${palette.muted}`}>{t('aspire.wishNoGoals')}</p>}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div ref={rootRef} data-aspire-fan="fan" className="relative">
      <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true" data-fan-threads>
        {threads.map((thread) => {
          const on = thread.kind === 'wish'
            ? isLit('goals', thread.to)
            : isLit('projects', thread.to);
          const none = thread.from === NO_WISH;
          return (
            <path
              key={thread.key}
              d={thread.d}
              fill="none"
              data-fan-thread={thread.key}
              data-fan-thread-kind={thread.kind}
              stroke={none ? NEUTRAL : goalHex(goalById.get(thread.goalId) || {})}
              strokeWidth={thread.kind === 'wish' ? 3 : 2}
              strokeDasharray={none ? '4 5' : undefined}
              strokeLinecap="round"
              opacity={on ? (lit ? 0.85 : 0.5) : 0.1}
            />
          );
        })}
      </svg>
      <div className="relative grid" style={{ gridTemplateColumns: 'minmax(180px, 3fr) minmax(0, 8fr)', columnGap: 72 }}>
        <div data-fan-column="wishes" className="flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-1 min-h-[28px]">
            <h3 className={heading}>{t('aspire.wishes')}</h3>
            {notebookButton}
          </div>
          {noWishes}
          {wishNodes.map(({ wish, count, none }) => (
            <WishNode
              key={wish.id}
              wish={wish}
              count={count}
              none={none}
              lit={isLit('wishes', wish.id)}
              focused={focus?.kind === 'wish' && focus.id === wish.id}
              onFocus={() => toggle('wish', wish.id)}
              nodeRef={setNode(`wish:${wish.id}`)}
              palette={palette}
            />
          ))}
        </div>
        <div className="flex flex-col gap-5 min-w-0">
          {fan.bands.map((band) => (
            <section key={band.key} data-fan-band={band.key} className="min-w-0">
              <div className={`flex items-center gap-3 mb-2 min-h-[28px] border-b ${palette.rule}`}>
                <h3 className={heading} data-fan-band-heading>{bandLabel(band.key)}</h3>
              </div>
              {band.goals.length === 0 ? (
                <p className={`text-xs ${palette.muted} opacity-70`}>{t('aspire.bandEmpty')}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {band.goals.map((r) => (
                    <div key={r.goal.id} className="grid items-start" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', columnGap: 56 }}>
                      <GoalNode
                        goal={r.goal}
                        lit={isLit('goals', r.goal.id)}
                        focused={focus?.kind === 'goal' && focus.id === r.goal.id}
                        onFocus={() => toggle('goal', r.goal.id)}
                        onOpen={() => onOpenGoal?.(r.goal)}
                        nodeRef={setNode(`goal:${r.goal.id}`)}
                        palette={palette}
                      />
                      <div className="flex flex-col gap-1.5 min-w-0" data-fan-goal-projects={r.goal.id}>
                        {r.projects.map((p) => (
                          <ProjectNode key={p.id} project={p} goal={r.goal} lit={isLit('projects', p.id)} onOpen={() => onOpenProject?.(p)} nodeRef={setNode(`project:${p.id}`)} palette={palette} />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
