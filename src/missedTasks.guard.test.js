import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A missed task stays on the day it was planned for as a RECORD (#2261,
// docs/missed-tasks-log.md "Staying on the timeline"). It joins what the views
// SHOW and never what a day HOLDS, so nothing here fails by itself when a view
// leaves it out, or when something that schedules, counts or announces takes
// it in. This holds both: every view that draws a day draws its misses, and
// nothing else reads them.

const SRC = fileURLToPath(new URL('./', import.meta.url));
const code = (file) => readFileSync(SRC + file, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const sources = readdirSync(SRC, { recursive: true })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => /\.jsx?$/.test(file) && !/\.(test|fixture)\./.test(file));

// Every surface that takes the misses, and what it takes them through.
const DRAWS = {
  'components/TimeGrid.jsx': 'useMissedRows', // MULTI
  'components/DayView.jsx': 'useMissedRows', // DAY, ONE, JOBO's Plan side
  'components/DayViewAllDaySection.jsx': 'useMissedRows',
  'components/WeekView.jsx': 'useMissedRows',
  'components/CalendarHeader.jsx': 'useMissedRows', // WEEK's and MULTI's all-day strip
  'components/MobileTimeGrid.jsx': 'useMissedRows',
  'components/MobileAllDaySection.jsx': 'useMissedRows',
  'components/MobileListView.jsx': 'useMissedRows',
  'components/sched/useSchedAgendaState.js': 'getMissedForDate',
  'components/month/MonthView.jsx': 'getMissedForDate',
  'components/GlanceSidebar.jsx': 'useMissedRows', // the tray's too
  'components/MobileGlanceSection.jsx': 'useMissedRows',
  'components/DayDialModal.jsx': 'getMissedForDate',
  'components/jobo/MobileJoboView.jsx': 'getMissedForDate', // the narrow Plan lane
  'components/DaySkippedBlockChip.jsx': 'useMissedRows', // counts what DAY left undrawn
};
// What sends them to a client released apart from the app: in a list of its own
// there, or with the title saying so (src/missedCompanions.test.js). The
// headless root pushes the launcher the same snapshot.
const SENDS = {
  'hooks/useElectronBridge.js': 'missedRowsOf',
  'hooks/useTrmnlSync.js': 'missedRowsOf',
  'utils/streamDeckPayload.js': 'missedRowsOf',
  'utils/launcherSnapshot.js': 'missedRowsOf',
  'headless/HeadlessRefresh.jsx': 'missedRowsReader',
};
// What tells the user's day in words, and says what was missed as such.
const TELLS = { 'hooks/useDailyBriefings.js': 'missedRowsOf' }; // the evening reflection, never the morning's

// What counts a day, a week, a month or all of it. A miss is out of every list
// these count, and was still planned: a figure that leaves it out goes UP when
// one is logged. Occurrences are in each as skips; this is the one-off half.
const COUNTS = {
  'hooks/useStats.js': 'missedOneOffs', // today and all time
  'components/month/MonthStats.jsx': 'missedOneOffs',
  'components/WeeklyReviewModal.jsx': 'missedOneOffs',
  'components/ProductivityReport.jsx': 'missedOneOffs',
  'hooks/useJoboStatistics.js': 'daySkips',
  'jobo/checkStatistics.js': 'daySkips',
  'jobo/carryForwardActions.js': 'daySkips', // the Check's Skipped group
};
const COUNTED_BY = ['utils/monthStats.js', 'utils/pastWeekStats.js', 'utils/productivityReport.js']; // the pure halves
// Where the read is made and handed on.
const PLUMBING = ['App.jsx', 'hooks/useDayReads.js', 'hooks/useMissedRows.js', 'utils/widgetSnapshot.js'];

describe('missed tasks reach every view, and only the views', () => {
  it.each(Object.entries(DRAWS))('%s takes them', (file, name) => {
    expect(code(file)).toMatch(new RegExp(`\\b${name}\\b`));
  });

  it.each([...Object.entries(SENDS), ...Object.entries(TELLS), ...Object.entries(COUNTS)])('%s takes them', (file, name) => {
    expect(code(file)).toMatch(new RegExp(`\\b${name}\\b`));
  });

  it('nothing else counts them', () => {
    const readers = sources.filter((file) => /\b(missedOneOffs|missedOneOffRows|daySkips)\b/.test(code(file)));
    expect(readers.filter((file) => !COUNTS[file] && !COUNTED_BY.includes(file) && file !== 'App.jsx')).toEqual([]);
  });

  it('nothing else reads them: a scheduler or a reminder never does', () => {
    const readers = sources.filter((file) => /\b(getMissedForDate|getMissedContinuationsForDate|useMissedRows|missedRowsReader|missedRowsOf)\b/.test(code(file)));
    expect(readers.filter((file) => !DRAWS[file] && !SENDS[file] && !TELLS[file] && !PLUMBING.includes(file))).toEqual([]);
  });

  it('App hands them to the views, never into the day as it holds', () => {
    const app = code('App.jsx');
    const lines = app.split('\n').filter((line) => /\b(getMissedForDate|getMissedContinuationsForDate|missedRowsOf)\b/.test(line) && !/\bwidgetMissedForDate\b/.test(line)).map((line) => line.trim());
    expect(lines).toEqual([
      'const missedRowsOf = useMemo(',
      'missedRowsOf,', // TRMNL
      'isVisibleForUser, isEventSkipped, getOverdueTasks, missedRowsOf,',
      'getMissedForDate, getMissedContinuationsForDate,',
      'isEventSkipped, missedRowsOf,',
      'missedRowsOf,', // the Stream Deck
      'missedRowsOf,', // the launcher's snapshot, and its effect's deps
      'missedRowsOf,',
      'getContinuationsForDate, getMissedForDate, getMissedContinuationsForDate, missedActions, missedOneOffs,',
    ]);
  });

  // The widgets are drawn natively, from a payload built in three places.
  it('App hands them to all three of the widgets\' payloads, and nowhere else', () => {
    const app = code('App.jsx');
    expect(app).toContain('const widgetMissedForDate = useCallback((date) => getMissedForDate(date, false), [getMissedForDate]);');
    // Its own line, the four uses below, and three dependency lists.
    expect(app.match(/\bwidgetMissedForDate\b/g)).toHaveLength(8);
    expect(app).toMatch(/buildProjectedDay\(\{[^]*?missed: widgetMissedForDate\(date\),\s*prevMissed: widgetMissedForDate\(prev\)/);
    expect(app).toMatch(/buildWidgetMonthWindow\(\{[^]*?missedForDate: widgetMissedForDate/);
    expect(app).toMatch(/buildWidgetSnapshot\(\{[^]*?getMissedForDate: widgetMissedForDate/);
  });

  // The tray is a second window over the same storage: its GLANCE draws a miss
  // logged or restored in the main one only if it is told.
  it('the tray is told when the records change', () => {
    expect(code('hooks/useMissedTasks.js')).toMatch(/useNotifyTrayOnChange\(missedTasks\)/);
  });
});
