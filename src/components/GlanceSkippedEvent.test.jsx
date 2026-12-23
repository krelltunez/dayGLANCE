import React from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../context/FeaturesContext.jsx';
import { SyncContext } from '../context/SyncContext.jsx';
import { loaders } from '../locales.js';
import GlanceSidebar from './GlanceSidebar.jsx';
import MobileGlanceSection from './MobileGlanceSection.jsx';

// A calendar event marked as skipped (#2554) looks skipped in GLANCE, on
// desktop and mobile: faded, struck through, labelled, and never announced as
// coming up or in progress.

const TODAY = '2026-11-06';
let inst;
beforeAll(async () => {
  const bundle = await loaders.en();
  inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
});

const row = (over) => ({ id: 'x', title: 'Task', date: TODAY, startTime: '09:00', duration: 30, completed: false, color: 'bg-blue-500', _agendaType: 'scheduled', ...over });

function render(surface, todayAgenda, { now, skipped }) {
  const planner = {
    currentTime: new Date(`${TODAY}T${now}:00`),
    tasks: [], unscheduledTasks: [], todayAgenda, recurringTasks: [],
    filterableTags: [], selectedTags: [], minimizedSections: {},
    agendaNowMarker: { insideTask: false, insertAfterIndex: -1, nowTimeStr: now, gapMinutes: 60 },
    glanceAhead: { dayLabel: 'Saturday', committedMinutes: 0, isEmpty: true, taskCount: 0, eventCount: 0, deadlineCount: 0 },
    isEventSkipped: (t) => skipped.includes(t.id),
    getTodayStr: () => TODAY,
    getOverdueTasks: () => [],
    filterByTags: (tasks) => tasks,
    formatTime: (time) => time,
    timeToMinutes: (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; },
    darkMode: false,
    textPrimary: '', textSecondary: '', cardBg: '', borderClass: '', hoverBg: '',
  };
  const features = {
    aiConfig: { features: {} }, myFrames: [], getFrameInstancesForDate: () => [],
    goals: [], projects: [], hgVisibleProjects: [], goalsProjectsEnabled: false,
    isVisibleForUser: () => true,
  };
  return renderToStaticMarkup(
    <I18nextProvider i18n={inst}>
      <DayPlannerContext.Provider value={planner}>
        <FeaturesContext.Provider value={features}>
          <SyncContext.Provider value={{}}>
            {surface === 'mobile' ? <MobileGlanceSection /> : <GlanceSidebar variant="desktop" />}
          </SyncContext.Provider>
        </FeaturesContext.Provider>
      </DayPlannerContext.Provider>
    </I18nextProvider>,
  );
}

const event = row({ id: 'ev', title: 'Skip Me', imported: true });
const SKIPPED_ROW = /<div[^>]*data-skipped="true"[^>]*class="[^"]*opacity-50/;

describe.each(['desktop', 'mobile'])('%s GLANCE: a skipped event', (surface) => {
  it.each([['coming up', '08:00'], ['starting', '09:00'], ['would be running', '09:10']])('%s: faded, struck through and labelled, with its time alone', (_, now) => {
    const html = render(surface, [event], { now, skipped: ['ev'] });
    expect(html).toMatch(SKIPPED_ROW);
    expect(html).toContain('line-through');
    expect(html).toMatch(/data-skipped-label="true"[^>]*>Skipped</);
    expect(html).toMatch(/09:00\s–\s09:30/);
    expect(html).not.toMatch(/in 60 min|>now<|In progress|animate-pulse/i);
  });

  it('one not skipped is unchanged', () => {
    const html = render(surface, [event], { now: '09:10', skipped: [] });
    expect(html).not.toContain('data-skipped');
    expect(html).not.toContain('line-through');
    expect(html).toMatch(/In progress/i);
  });
});
