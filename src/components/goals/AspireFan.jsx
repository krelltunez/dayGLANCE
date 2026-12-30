import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Calendar, CircleCheckBig, Compass, Repeat } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';
import { TAILWIND_TO_HEX, getProjectColor } from '../../utils/colorUtils.js';
import { buildFan, fanFocusSet, ribbonPath, NO_WISH } from '../../utils/aspireFan.js';
import { DEFAULT_FAN_RANGE, FAN_RANGES, fanRangeDates, fanTime, threadWidth } from '../../utils/aspireTime.js';
import { fanProjectFacts } from '../../utils/aspireProjectFacts.js';
import { DEADLINE_URGENT_TEXT_CLASS } from '../../utils/projectDeadlineStrip.js';
import { formatLocalizedDate } from '../../utils/localeFormatting.js';
import { formatDuration } from '../../utils/formatDuration.js';
import { writeItem } from '../../utils/storageWrites.js';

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
 *
 * A project's box says how many of its tasks are done, today's repeating
 * ones, and the nearest date it has to meet (utils/aspireProjectFacts.js).
 *
 * With JOBO on, a thread is as wide as the time recorded on it in the chosen
 * range, and each wish, goal and project says its hours (utils/aspireTime.js).
 * With JOBO off, or its ledger not loaded, there are no figures and every
 * thread is one width: no figures is not zero, and nothing says "0h".
 */
export const FAN_RANGE_KEY = 'day-planner-aspire-range';

// The kept range, or the default where storage is missing, refuses the read,
// or is an object with no getItem (a server render).
export function readFanRange() {
  try {
    const stored = localStorage.getItem(FAN_RANGE_KEY);
    return FAN_RANGES.includes(stored) ? stored : DEFAULT_FAN_RANGE;
  } catch {
    return DEFAULT_FAN_RANGE;
  }
}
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

function WishNode({ wish, count, lit, focused, onFocus, nodeRef, none = false, palette, minutes = null, share = 0 }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      ref={nodeRef}
      onClick={onFocus}
      aria-pressed={focused}
      data-fan-wish={wish.id}
      data-fan-lit={lit ? '1' : '0'}
      className={`relative overflow-hidden w-full min-w-0 text-left rounded-lg px-3 py-2 flex items-start gap-2 transition-opacity border ${
        none ? `border-dashed ${palette.noneBorder}` : palette.wishBorder
      } ${focused ? palette.focused : palette.wishBg} ${lit ? '' : 'opacity-35'}`}
    >
      {!none && <Compass size={13} className={`flex-shrink-0 mt-1 ${palette.compass}`} aria-hidden="true" />}
      <span className={`flex-1 min-w-0 break-words ${none ? `text-xs ${palette.muted}` : `font-brand text-[15px] leading-snug ${palette.ink}`}`}>
        {none ? t('aspire.noWishYet') : wish.text}
      </span>
      <span className={`flex-shrink-0 flex flex-col items-end text-xs tabular-nums mt-0.5 ${palette.muted}`}>
        <span aria-label={t('aspire.linkedGoals', { count })} data-fan-wish-count={count}>{count}</span>
        {minutes != null && <span className="whitespace-nowrap" data-fan-time={minutes}>{formatDuration(minutes, t)}</span>}
      </span>
      {/* This wish's share of all the time recorded in the range. */}
      {minutes != null && share > 0 && (
        <span aria-hidden="true" data-fan-share className={`absolute left-0 bottom-0 h-[3px] ${palette.share}`} style={{ width: `${Math.round(share * 1000) / 10}%` }} />
      )}
    </button>
  );
}

function GoalNode({ goal, bandLabel = null, lit, focused, onFocus, onOpen, nodeRef, palette, minutes = null }) {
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
        {(goal.targetDate || bandLabel || minutes != null) && (
          <span className={`block text-[11px] mt-0.5 ${palette.muted}`}>
            {[bandLabel, goal.targetDate ? fanDate(goal.targetDate) : null].filter(Boolean).join(' · ')}
            {minutes != null && (
              <span data-fan-time={minutes} className="tabular-nums">{(goal.targetDate || bandLabel) ? ' · ' : ''}{formatDuration(minutes, t)}</span>
            )}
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

// A project's date as the deadline strip words it: "3d overdue", "Today",
// "Tomorrow", then the date, with its weekday inside the week.
function DueLabel({ due, palette }) {
  const { t, i18n } = useTranslation();
  const day = (options) => formatLocalizedDate(new Date(`${due.date}T12:00:00`), options, i18n.resolvedLanguage || i18n.language);
  const text = due.kind === 'overdue' ? t('goals.daysOverdue', { count: -due.days })
    : due.kind === 'today' ? t('common.today')
      : due.kind === 'tomorrow' ? t('common.tomorrow')
        : day({ month: 'short', day: 'numeric', ...(due.kind === 'weekday' ? { weekday: 'short' } : {}) });
  const what = due.task ? `${t('task.deadline')}: ${due.task.title}` : t('common.targetDate');
  const tone = due.urgent ? DEADLINE_URGENT_TEXT_CLASS : due.soon ? palette.soon : '';
  return (
    <span data-fan-due={due.date} title={`${what} (${day({ month: 'short', day: 'numeric' })})`} className={`inline-flex items-center gap-1 whitespace-nowrap ${tone}`}>
      <Calendar size={10} className="flex-shrink-0" aria-hidden="true" />
      <span className="sr-only">{what}: </span>
      {text}
    </span>
  );
}

function ProjectNode({ project, goal, facts, lit, onOpen, nodeRef, palette, minutes = null }) {
  const { t } = useTranslation();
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
      <span className={`flex-1 min-w-0 break-words text-xs leading-snug ${done ? palette.muted : palette.ink}`}>
        <span data-fan-project-title className={done ? 'line-through' : ''}>{project.title}</span>
        {(facts.count || facts.today || facts.due) && (
          <span data-fan-project-facts className={`mt-0.5 flex flex-wrap items-center gap-x-2.5 text-[11px] tabular-nums ${palette.muted}`}>
            {facts.count && <span data-fan-task-count={`${facts.count.done}/${facts.count.total}`} className="whitespace-nowrap">{t('common.taskProgress', facts.count)}</span>}
            {facts.today && (
              <span data-fan-today={`${facts.today.done}/${facts.today.total}`} className="inline-flex items-center gap-1 whitespace-nowrap">
                <Repeat size={10} className="flex-shrink-0" aria-hidden="true" />{t('goals.todayProgress', facts.today)}
              </span>
            )}
            {facts.due && <DueLabel due={facts.due} palette={palette} />}
          </span>
        )}
      </span>
      {minutes != null && <span className={`flex-shrink-0 whitespace-nowrap text-[11px] tabular-nums ${palette.muted}`} data-fan-time={minutes}>{formatDuration(minutes, t)}</span>}
    </button>
  );
}

export default function AspireFan({ goals, projects, todayStr, focus = null, onFocus, onOpenGoal, onOpenProject, onOpenNotebook, stacked: forceStacked = false }) {
  const { darkMode, tasks, unscheduledTasks, recurringTasks } = useDayPlannerCtx();
  const { wishes = [], joboEnabled = false, joboPastDayIndex = null, isVisibleForUser } = useFeaturesCtx();
  const { t } = useTranslation();

  const fan = useMemo(() => buildFan({ wishes, goals, projects, todayStr }), [wishes, goals, projects, todayStr]);
  // What each project holds, by id: the numbers its card and Planner show.
  const facts = useMemo(
    () => new Map(fan.bands.flatMap((b) => b.goals).flatMap((r) => r.projects)
      .map((p) => [p.id, fanProjectFacts(p, { tasks, unscheduledTasks, recurringTasks, todayStr, isVisibleForUser })])),
    [fan, tasks, unscheduledTasks, recurringTasks, todayStr, isVisibleForUser],
  );
  const lit = useMemo(() => fanFocusSet(fan, focus), [fan, focus]);
  const isLit = (set, id) => !lit || lit[set].has(id);
  const toggle = (kind, id) => onFocus?.(focus && focus.kind === kind && focus.id === id ? null : { kind, id });

  // The range the hours are read over: this device's choice, kept.
  const [range, setRange] = useState(readFanRange);
  const chooseRange = (key) => { setRange(key); writeItem(FAN_RANGE_KEY, key); };
  // Null with JOBO off or no ledger: then nothing below draws a figure.
  const time = useMemo(
    () => (joboEnabled ? fanTime({ index: joboPastDayIndex, fan, ...fanRangeDates(range, todayStr), isVisibleForUser }) : null),
    [joboEnabled, joboPastDayIndex, fan, range, todayStr, isVisibleForUser],
  );
  const minutesOf = (level, id) => (time ? time[level][id] || 0 : null);

  const palette = darkMode
    ? {
        ink: 'text-stone-100', muted: 'text-stone-400', compass: 'text-amber-300',
        wishBg: 'bg-stone-800/60', wishBorder: 'border-stone-700', noneBorder: 'border-stone-600',
        card: 'bg-gray-800', cardBorder: 'border-gray-700', focused: 'bg-amber-900/30', hover: 'hover:bg-gray-700',
        rule: 'border-gray-700', share: 'bg-amber-400/70', soon: 'text-amber-400', on: 'bg-stone-600 text-stone-50',
      }
    : {
        ink: 'text-stone-900', muted: 'text-stone-500', compass: 'text-amber-600',
        wishBg: 'bg-[#fdfbf5]', wishBorder: 'border-[#e9e3d2]', noneBorder: 'border-stone-300',
        card: 'bg-white', cardBorder: 'border-stone-200', focused: 'bg-amber-50', hover: 'hover:bg-stone-100',
        rule: 'border-stone-200', share: 'bg-amber-500/70', soon: 'text-amber-600', on: 'bg-stone-700 text-white',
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
  ].map((node) => ({ ...node, minutes: minutesOf('wishes', node.wish.id), share: time && time.total > 0 ? (time.wishes[node.wish.id] || 0) / time.total : 0 }));
  // Where the time went, in a line, with the range it is read over.
  const timeSummary = time && (
    <div className="flex flex-col gap-1.5" data-fan-time-summary>
      <div role="group" aria-label={t('aspire.rangeLabel')} className={`self-start flex rounded-md border overflow-hidden ${palette.cardBorder}`}>
        {FAN_RANGES.map((key) => (
          <button key={key} type="button" data-fan-range={key} aria-pressed={range === key} onClick={() => chooseRange(key)}
            className={`px-2 py-1 text-[11px] font-medium whitespace-nowrap ${range === key ? palette.on : `${palette.muted} ${palette.hover}`}`}>
            {t(`aspire.range.${key}`)}
          </button>
        ))}
      </div>
      <p className={`text-xs leading-relaxed ${palette.muted}`} data-fan-time-total={time.total}>
        {time.total === 0 ? t('aspire.noTimeRecorded') : [
          t('aspire.timeRecorded', { time: formatDuration(time.total, t) }),
          time.wishes[NO_WISH] > 0 ? t('aspire.timeNoWish', { time: formatDuration(time.wishes[NO_WISH], t) }) : null,
          time.outside > 0 ? t('aspire.timeOutside', { time: formatDuration(time.outside, t) }) : null,
        ].filter(Boolean).join(' · ')}
      </p>
    </div>
  );

  if (stacked) {
    const rows = fan.bands.flatMap((b) => b.goals.map((r) => ({ ...r, band: b.key })));
    return (
      <div ref={rootRef} data-aspire-fan="outline" className="flex flex-col gap-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className={heading}>{t('aspire.wishes')}</h3>
          {notebookButton}
        </div>
        {timeSummary}
        {noWishes}
        {wishNodes.map(({ wish, count, none, minutes, share }) => (
          <section key={wish.id} data-fan-outline-wish={wish.id} className="flex flex-col gap-2">
            <WishNode wish={wish} count={count} none={none} minutes={minutes} share={share} lit focused={false} onFocus={none ? undefined : onOpenNotebook} palette={palette} />
            <div className={`ml-3 pl-3 border-l-2 flex flex-col gap-2 ${palette.rule}`}>
              {rows.filter((r) => r.wishId === wish.id).map((r) => (
                <div key={r.goal.id} className="flex flex-col gap-1.5 min-w-0">
                  <GoalNode goal={r.goal} bandLabel={bandLabel(r.band)} minutes={minutesOf('goals', r.goal.id)} lit focused={false} onFocus={() => onOpenGoal?.(r.goal)} onOpen={() => onOpenGoal?.(r.goal)} palette={palette} />
                  {r.projects.length > 0 && (
                    <div className="ml-4 flex flex-col gap-1">
                      {r.projects.map((p) => <ProjectNode key={p.id} project={p} goal={r.goal} facts={facts.get(p.id)} minutes={minutesOf('projects', p.id)} lit onOpen={() => onOpenProject?.(p)} palette={palette} />)}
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
              strokeWidth={threadWidth(time ? time[thread.kind === 'wish' ? 'goals' : 'projects'][thread.to] || 0 : null, time?.max, thread.kind)}
              strokeDasharray={none ? '4 5' : undefined}
              strokeLinecap="butt"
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
          {timeSummary}
          {noWishes}
          {wishNodes.map(({ wish, count, none, minutes, share }) => (
            <WishNode
              key={wish.id}
              wish={wish}
              count={count}
              none={none}
              minutes={minutes}
              share={share}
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
                        minutes={minutesOf('goals', r.goal.id)}
                        lit={isLit('goals', r.goal.id)}
                        focused={focus?.kind === 'goal' && focus.id === r.goal.id}
                        onFocus={() => toggle('goal', r.goal.id)}
                        onOpen={() => onOpenGoal?.(r.goal)}
                        nodeRef={setNode(`goal:${r.goal.id}`)}
                        palette={palette}
                      />
                      <div className="flex flex-col gap-1.5 min-w-0" data-fan-goal-projects={r.goal.id}>
                        {r.projects.map((p) => (
                          <ProjectNode key={p.id} project={p} goal={r.goal} facts={facts.get(p.id)} minutes={minutesOf('projects', p.id)} lit={isLit('projects', p.id)} onOpen={() => onOpenProject?.(p)} nodeRef={setNode(`project:${p.id}`)} palette={palette} />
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
