import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../locales.js';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../context/FeaturesContext.jsx';
import MobileListView from './MobileListView.jsx';

// A calendar event marked as skipped (#2554) on the phone's LIST. The
// owner's case: "Hold" 09:45–10:45 skipped, an interview at 10:00. The list
// drew Hold as an ordinary card, counted its hour as busy ("45m overlap"
// with the interview) and could show it running or next. It is drawn as
// skipped, and its time reads as free, as on the timelines.

let inst;
beforeAll(async () => {
  const bundle = await loaders.en();
  inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
});
afterEach(() => { vi.useRealTimers(); });

const DAY = '2026-12-17';
const hold = { id: 'hold', title: 'Hold', date: DAY, startTime: '09:45', duration: 60, imported: true, nativeEventId: 'n-hold', calendarName: 'Personal', completed: false };
const interview = { id: 'int', title: 'Interview', date: DAY, startTime: '10:00', duration: 60, imported: true, nativeEventId: 'n-int', calendarName: 'Work', completed: false };

const pad = (n) => String(n).padStart(2, '0');
const dateStrOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const noop = () => {};

const render = ({ now, skipped = ['hold'], tasks = [hold, interview] } = {}) => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const forDate = (d) => tasks.filter((t) => t.date === dateStrOf(d));
  const planner = {
    selectedDate: new Date(`${DAY}T12:00:00`), currentTime: new Date(now),
    tasks, setTasks: noop, unscheduledTasks: [], setUnscheduledTasks: noop, expandedRecurringTasks: [],
    calendarRef: { current: null }, mobileDateHeaderRef: { current: null }, use24HourClock: true,
    darkMode: false, cardBg: '', borderClass: '', textPrimary: '', textSecondary: '',
    formatTime: (t) => t, timeToMinutes: toMin, minutesToTime: (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`,
    getTasksForDate: forDate, getCalendarTasksForDate: forDate, getContinuationsForDate: () => [],
    getTaskCalendarStyle: () => ({}),
    toggleComplete: noop, postponeTask: noop, moveToInbox: noop, openMobileEditTask: noop,
    setExpandedNotesTaskId: noop, pushUndo: noop, playUISound: noop,
    listEndOfDayTime: null, filteredUnscheduledTasks: [],
    isEventSkipped: (t) => skipped.includes(t.id),
  };
  const features = {
    routinesEnabled: false, todayRoutines: [], setTodayRoutines: noop, routineCompletions: {}, toggleRoutineCompletion: noop,
    projects: [], hgVisibleProjects: [], enterHyperGlanceMode: noop, setPendingEditProjectId: noop, updateProject: noop,
    getFrameInstancesForDate: () => [], computeAvailableSlots: () => [], setFrameContextMenu: noop,
  };
  return renderToStaticMarkup(
    <I18nextProvider i18n={inst}>
      <DayPlannerContext.Provider value={planner}>
        <FeaturesContext.Provider value={features}>
          <MobileListView hideInboxHandle />
        </FeaturesContext.Provider>
      </DayPlannerContext.Provider>
    </I18nextProvider>,
  );
};

const gaps = (html) => [...html.matchAll(/data-gap-from="(\d+)" data-gap-to="(\d+)"/g)].map(([, from, to]) => [Number(from), Number(to)]);
// The card's own markup, from its opening tag to the next card.
const cardOf = (html, id) => {
  const start = html.indexOf(`data-list-card="${id}"`);
  const next = html.indexOf('data-list-card=', start + 1);
  return html.slice(start, next < 0 ? undefined : next);
};

describe('a skipped event on the phone list', () => {
  // MUTATION: drop `isSkipped` from the card and the first three fail.
  it('is hatched, struck through and labelled', () => {
    const card = cardOf(render({ now: new Date(`${DAY}T08:00:00`) }), 'hold');
    expect(card).toContain('data-skipped-event');
    expect(card).toContain('data-skipped-label');
    expect(card).toContain('>Skipped</span>');
    expect(card).toMatch(/class="[^"]*line-through[^"]*"[^>]*>Hold/);
  });

  it('an event that is not skipped is drawn as before', () => {
    const card = cardOf(render({ now: new Date(`${DAY}T08:00:00`), skipped: [] }), 'hold');
    expect(card).not.toContain('data-skipped-event');
    expect(card).not.toContain('data-skipped-label');
    expect(card).not.toContain('line-through');
  });

  // MUTATION: drop `isSkippedItem(item)` from the segment builder's frame
  // branch and this fails: "45m overlap" comes back, and the gap goes.
  it('is not busy: the interview over it is no overlap, and its time before the interview is free', () => {
    const html = render({ now: new Date(`${DAY}T08:00:00`) });
    expect(html).not.toContain('overlap');
    expect(gaps(html)).toContainEqual([585, 600]);
  });

  it('when not skipped, the interview overlaps it as before', () => {
    const html = render({ now: new Date(`${DAY}T08:00:00`), skipped: [] });
    expect(html).toContain('45m overlap');
  });

  // MUTATION: drop the skip from `nextItem` and this fails ("1h 45m until Hold").
  it('the Now pill counts to the next event, not to it', () => {
    const html = render({ now: new Date(`${DAY}T08:00:00`) });
    expect(html).toContain('2h until Interview');
    expect(html).not.toContain('until Hold');
  });

  // MUTATION: drop the skip from `inProgressItem` and this fails: Hold shows
  // its time left and the Now pill goes.
  it('is never running: during it, the list shows the Now pill', () => {
    const html = render({ now: new Date(`${DAY}T09:50:00`) });
    expect(html).not.toContain('55m left');
    expect(html).toContain('10m until Interview');
  });
});
