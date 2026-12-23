import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A calendar event can be marked as skipped (#2554): it stays visible and
// looks skipped, its time is free, and nothing announces it (CLAUDE.md,
// "Skipped calendar events"). The mark lives beside the event, not on it, so
// code that reads events and never asks draws or counts one as attended, and
// nothing fails. That is how reminders, focus mode, Up Next, the day's totals
// and the Day Dial all came to ignore it.
//
// So every source file that tells calendar events apart, or reads a day's
// rows, must decide: read the mark (isEventSkipped, attendedRows, or the
// `skipped` a model carries), or stand below with why it need not. A file
// that fails here is new, or newly reads events. Decide; do not just list it.

const SRC = fileURLToPath(new URL('./', import.meta.url));

const READS = /\bimported\b[^\n]{0,24}&&\s*!\s*[\w.?]*isTaskCalendar|\bisCalendarEvent(Row)?\(|\bgetTasksForDate\??\.?\(|\b(tasksByDate|todayAgenda|dayTasks)\b/;
const DECIDES = /isEventSkipped|attendedRows|SkippedEventOverlay|isSkippableEvent|\.skipped\b/;

const TAKES_IT = 'pure: its caller leaves the skipped ones out or marks them';
const PASSES_ON = 'hands the rows on; what it renders decides';
const ALL_DAY = 'all-day rows only, which cannot be skipped';
const TASKS = 'reads tasks, and events only to leave them out';
const STORES = 'reads, stores or syncs events; draws and counts none';
const PLAN = "JOBO's record of the plan and the Do, not the day ahead";
const FIXTURE = 'fixture data';

const NEED_NOT = {
  'components/CalendarHeader.jsx': ALL_DAY,
  'components/DayViewAllDaySection.jsx': ALL_DAY,
  'components/MobileAllDaySection.jsx': ALL_DAY,
  'components/DayKeyTasks.jsx': TASKS,
  'components/DesktopLayout.jsx': PASSES_ON,
  'components/MobileLayout.jsx': PASSES_ON,
  'components/MobileTabBar.jsx': 'its overdue count: a past event leaves the agenda',
  'components/OneView.jsx': "where the view opens: the day's first row, which it draws",
  'components/NotesSubtasksPanel.jsx': "an event's note, kept whether attended or not",
  'components/JoboView.jsx': PLAN,
  'components/jobo/MobileJoboView.jsx': PLAN,
  'components/dayDialFrameScenarios.js': FIXTURE,
  'components/sched/useSchedAgendaState.js': 'gathers the rows; SchedTaskCard draws the skip',
  'components/settings/topics/useIntegrationsTopic.jsx': STORES,
  'hooks/useCalendarFileImport.js': STORES,
  'hooks/useDataPersistence.js': STORES,
  'hooks/useSyncEngineData.js': STORES,
  'hooks/useFocusOrchestration.js': TAKES_IT,
  'hooks/useJoboDay.js': PLAN,
  'hooks/useJoboDoActions.js': PLAN,
  'hooks/useJoboStatistics.js': PLAN,
  'hooks/useTodayEnded.js': PLAN,
  'hooks/useTaskActions.js': "an event's note, kept whether attended or not",
  'jobo/carryForward.js': TASKS,
  'jobo/linkCandidates.js': TASKS,
  'jobo/viewActions.js': TASKS,
  'sync/payloadExclusions.js': STORES,
  'utils/conflictPosition.js': 'lays out what is drawn, skipped events included',
  'utils/dayDialVectors.js': FIXTURE,
  'utils/eventNotes.js': "an event's note, kept whether attended or not",
  'utils/focusBlock.js': TAKES_IT,
  'utils/followUp.js': TASKS,
  'utils/icsFeedSync.js': STORES,
  'utils/monthCellLayout.js': 'lays out what is drawn; MonthDayCell fades the skipped',
  'utils/runningTask.js': TASKS,
  'utils/taskMutations.js': STORES,
  'utils/widgetGoalsProjects.js': TASKS,
  'utils/widgetMonthWindow.js': 'the month widgets draw no skip yet',
  'utils/widgetNativeEvents.js': STORES,
  'utils/widgetSnapshotFixture.js': FIXTURE,
};

const sources = readdirSync(SRC, { recursive: true })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => /\.jsx?$/.test(file) && !/\.(test|fixture)\./.test(file));
// Comments name these freely; only code decides.
const code = (file) => readFileSync(SRC + file, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const undecided = sources.filter((file) => { const text = code(file); return READS.test(text) && !DECIDES.test(text); });

describe('every reader of calendar events decides about a skipped one', () => {
  it('reads the mark, or is listed with a reason', () => {
    expect(undecided.filter((file) => !NEED_NOT[file])).toEqual([]);
  });

  it('lists no file that no longer needs it', () => {
    expect(Object.keys(NEED_NOT).filter((file) => !undecided.includes(file))).toEqual([]);
  });

  it('App hands the mark to every reader that counts or announces', () => {
    const app = readFileSync(`${SRC}App.jsx`, 'utf8');
    const call = (name) => { const from = app.indexOf(`${name}({`); return app.slice(from, app.indexOf('\n  })', from)); };
    for (const name of ['useReminderEngine', 'useDailyBriefings', 'useTrmnlSync', 'useElectronBridge', 'buildProjectedDay', 'buildWidgetSnapshot', 'buildAgendaNowMarker', 'useDayReads']) {
      expect(call(name), name).toMatch(/\bisEventSkipped,/);
    }
  });
});
