import { BarChart3, BookOpen, Brain, ChevronDown, ChevronUp, NotebookPen, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { glanceFabStagger, glanceFabVisibilityClass } from '../utils/glanceFabs.js';

/**
 * Every GLANCE panel action button on desktop and tablet, and the one handle
 * that collapses them — the same two-column arrangement the phone has in
 * MobileLayout: a labelled pill bottom-left (daily note),
 * circular FABs bottom-right (weekly review, daily stats ring, recycle bin),
 * with the handle at the foot of the right-hand column.
 *
 * ONE component for both columns is the point, not tidiness. The collapsed flag
 * is component state, so a second copy of this hook somewhere else would be a
 * second, independent flag: the handle would fold its own column and leave the
 * other one sitting there. The right-hand column used to live in App.jsx —
 * twice, once per platform — which is exactly how it got left behind.
 *
 * DesktopLayout renders this in both its own 340px sidebar and the tablet's, so
 * everything is absolutely positioned against that panel rather than the
 * viewport (the right column was `fixed left: 268px`, hard-coding the panel's
 * 340px width minus a button and a margin). Both wrappers are
 * pointer-events-none: they span boxes wider and taller than the buttons in
 * them, and the GLANCE content underneath has to stay clickable around them.
 *
 * The handle never collapses — it is the only way back.
 *
 * DesktopLayout holds the collapsed flag (useGlanceFabs) and works out what the
 * columns hold (glanceFabColumns), because the panel's bottom padding depends
 * on both: the room it leaves under its last item has to follow the handle on
 * the same render (glanceFabClearance). This draws what it is given.
 *
 * @param collapsed whether the buttons are folded into the handle
 * @param onToggle  the handle's action
 * @param columns   glanceFabColumns: the buttons in each column, top-down
 */
export default function GlanceFabs({ collapsed, onToggle, columns }) {
  const {
    darkMode, textPrimary, setDailyNotesModalDate, getTodayStr,
    recycleBin, setShowMobileDailySummary,
    actualTodayNonImportedTasks, actualTodayCompletedTasks, inboxCompletedTodayCount,
  } = useDayPlannerCtx();
  const { obsidianConfig, setShowMobileRecycleBin } = useSyncCtx();
  const {
    setShowWeeklyReview, showWeeklyReviewReminder, setShowWeeklyReviewReminder,
    weeklyReviewDismissedRef, lastWeeklyReviewFiredRef, brainDump,
  } = useFeaturesCtx();
  const { t } = useTranslation();

  const binCount = recycleBin.filter((task) => !task.isExample).length;

  // The handle sits in the right column, so that column's height sets the
  // rhythm both columns animate on. It varies: no recycle-bin button when the
  // bin is empty.
  const stackCount = columns.right.length;
  const delay = (index) => ({ transitionDelay: `${glanceFabStagger(collapsed, index, stackCount)}ms` });

  const fabClass = (extra) => `w-14 h-14 rounded-full shadow-lg flex items-center justify-center transition-all duration-300 ease-out ${extra} ${glanceFabVisibilityClass(collapsed)}`;
  const neutralFab = darkMode ? 'bg-gray-700 text-gray-300 hover:bg-gray-600' : 'bg-stone-200 text-stone-600 hover:bg-stone-300';
  const pillClass = `h-9 px-3 rounded-full shadow-lg flex items-center gap-1.5 transition-all duration-300 ease-out ${
    darkMode ? 'bg-gray-700 text-gray-300 hover:bg-gray-600' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
  } ${glanceFabVisibilityClass(collapsed)}`;

  // Listed TOP-DOWN, the order they render; the stagger counts up FROM the
  // handle, so it is the reverse of this list's index.
  const pillsByKey = {
    // Brain dump (docs/brain-dump-spec.md), only while the feature is on,
    // and ABOVE Daily Note: the daily action keeps the corner.
    brainDump: {
      key: 'brainDump',
      icon: <Brain size={15} />,
      label: t('brainDump.title'),
      title: t('brainDump.title'),
      onClick: () => brainDump?.openDialog(),
    },
    dailyNote: {
      key: 'dailyNote',
      icon: obsidianConfig?.enabled ? <BookOpen size={15} /> : <NotebookPen size={15} />,
      label: t('common.dailyNote'),
      title: "Today's daily note",
      onClick: () => setDailyNotesModalDate(getTodayStr()),
    },
    // No Goals & Projects pill: that is a space of its own now, reached from
    // the header's switcher (or `g`), not an action on this panel.
  };
  const pills = columns.left.map((key) => pillsByKey[key]);

  const donePct = actualTodayNonImportedTasks.length > 0
    ? Math.round(((actualTodayCompletedTasks.length + inboxCompletedTodayCount) / actualTodayNonImportedTasks.length) * 100)
    : 0;
  const ringColor = donePct >= 100 ? 'stroke-green-500' : donePct >= 50 ? 'stroke-amber-500' : 'stroke-red-500';

  const rightButtons = {
    recycleBin: (style) => (
      <button key="recycleBin" data-glance-fab="recycleBin" onClick={() => setShowMobileRecycleBin(true)} className={fabClass(neutralFab)} style={style}>
        <div className="relative">
          <Trash2 size={22} />
          <span className="absolute -top-2 -right-3 bg-red-500 text-white text-[10px] font-bold min-w-[16px] h-[16px] flex items-center justify-center rounded-full px-0.5">
            {binCount > 9 ? '9+' : binCount}
          </span>
        </div>
      </button>
    ),
    dailySummary: (style) => (
      <button
        key="dailySummary"
        data-glance-fab="dailySummary"
        onClick={() => setShowMobileDailySummary(true)}
        className={fabClass(darkMode ? 'bg-gray-700 hover:bg-gray-600' : 'bg-stone-200 hover:bg-stone-300')}
        style={style}
      >
        <div className="relative w-11 h-11">
          <svg viewBox="0 0 36 36" className="w-11 h-11 -rotate-90">
            <circle cx="18" cy="18" r="14" fill="none" strokeWidth="3" className={darkMode ? 'stroke-gray-600' : 'stroke-gray-200'} />
            <circle cx="18" cy="18" r="14" fill="none" strokeWidth="3" strokeLinecap="round" className={ringColor}
              strokeDasharray={`${(donePct / 100) * 87.96} 87.96`}
            />
          </svg>
          <span className={`absolute inset-0 flex items-center justify-center text-[10px] font-bold ${textPrimary}`}>
            <ChevronUp size={16} />
          </span>
        </div>
      </button>
    ),
    weeklyReview: (style) => (
      <button
        key="weeklyReview"
        data-glance-fab="weeklyReview"
        onClick={() => {
          if (showWeeklyReviewReminder) {
            weeklyReviewDismissedRef.current = lastWeeklyReviewFiredRef.current;
            localStorage.setItem('day-planner-weekly-review-dismissed', lastWeeklyReviewFiredRef.current);
            setShowWeeklyReviewReminder(false);
          }
          setShowWeeklyReview(true);
        }}
        className={fabClass(showWeeklyReviewReminder ? 'bg-blue-600 text-white hover:bg-blue-700' : neutralFab)}
        style={style}
      >
        <BarChart3 size={22} />
      </button>
    ),
  };

  return (
    <>
      {/* Left column — labelled pills. */}
      <div data-glance-fab-column="left" className="absolute bottom-6 left-4 z-10 flex flex-col items-start gap-2 pointer-events-none">
        {pills.map((pill, i) => (
          <button
            key={pill.key}
            data-glance-pill={pill.key}
            onClick={pill.onClick}
            title={pill.title}
            style={delay(pills.length - 1 - i)}
            className={pillClass}
          >
            {pill.icon}
            <span className="text-xs font-medium whitespace-nowrap">{pill.label}</span>
          </button>
        ))}
      </div>

      {/* Right column — circular FABs, resting on the handle. A flex stack, as
          on the phone: it keeps the narrower handle centred under the 56px
          buttons and closes the gap by itself when the bin empties. */}
      <div data-glance-fab-column="right" className="absolute bottom-6 right-4 z-10 flex flex-col items-center gap-2 pointer-events-none">
        {columns.right.map((key, i) => rightButtons[key](delay(columns.right.length - 1 - i)))}
        <button
          data-glance-fab="handle"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t('common.showActions') : t('common.hideActions')}
          className={`pointer-events-auto w-11 h-11 rounded-full shadow-lg flex items-center justify-center backdrop-blur-sm transition-colors ${
            darkMode ? 'bg-gray-700/90 text-gray-400 hover:bg-gray-600' : 'bg-stone-200/90 text-stone-500 hover:bg-stone-300'
          }`}
        >
          {collapsed ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </button>
      </div>
    </>
  );
}
