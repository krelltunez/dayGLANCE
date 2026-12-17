import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import { SyncContext } from '../../context/SyncContext.jsx';
import SchedTaskCard from './SchedTaskCard.jsx';

// A calendar event marked as skipped (#2554) on SCHED's card: hatched in
// grey (the card is in the page's colour, where the timelines' hatch would
// not show), struck through and labelled, and never "Now".

async function i18n() {
  const bundle = await loaders.en();
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return inst;
}
afterEach(() => { vi.useRealTimers(); });

const noop = () => {};
const DAY = '2026-12-17';
const render = async (task, { skipped = true, now = new Date(`${DAY}T08:00:00`) } = {}) => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  return renderToStaticMarkup(
    <I18nextProvider i18n={await i18n()}>
      <DayPlannerContext.Provider value={{
        darkMode: false, cardBg: 'bg-white', borderClass: 'border-stone-200', textPrimary: 'text-stone-900', textSecondary: 'text-stone-500',
        formatTime: (t) => t, toggleComplete: noop, openMobileEditTask: noop, currentTime: now, postponeTask: noop,
        updateTaskNotes: noop, addSubtask: noop, toggleSubtask: noop, deleteSubtask: noop, updateSubtaskTitle: noop,
        isEventSkipped: () => skipped,
      }}>
        <FeaturesContext.Provider value={{ projects: [], goalsProjectsEnabled: false, generateAISubtasks: noop, aiSubtasksLoadingForTask: null, aiConfig: null }}>
          <SyncContext.Provider value={{ loadWikiNote: null, saveWikiNote: null, openInObsidian: null }}>
            <SchedTaskCard task={task} />
          </SyncContext.Provider>
        </FeaturesContext.Provider>
      </DayPlannerContext.Provider>
    </I18nextProvider>,
  );
};

describe('SchedTaskCard on a skipped event', () => {
  const hold = { id: 'hold', title: 'Hold', date: DAY, startTime: '09:45', duration: 60, completed: false, imported: true };

  // MUTATION: drop the overlay, the label or the line-through and one fails.
  it('is hatched in grey, struck through and labelled', async () => {
    const html = await render(hold);
    expect(html).toMatch(/data-skipped-event[^>]*class="skipped-event-overlay skipped-event-overlay--neutral /);
    expect(html).toContain('data-skipped="true"');
    expect(html).toContain('data-skipped-label');
    expect(html).toContain('>Skipped</span>');
    expect(html).toMatch(/class="[^"]*line-through[^"]*"[^>]*>Hold/);
  });

  // MUTATION: drop `!eventSkipped` from `inProgress` and this fails.
  it('is never Now, while its window runs', async () => {
    const running = await render(hold, { skipped: false, now: new Date(`${DAY}T10:00:00`) });
    expect(running).toContain('Happening now');
    const html = await render(hold, { now: new Date(`${DAY}T10:00:00`) });
    expect(html).not.toContain('Happening now');
  });

  it('an event not skipped, and a task, are drawn as before', async () => {
    for (const html of [await render(hold, { skipped: false }), await render({ ...hold, imported: false })]) {
      expect(html).not.toContain('data-skipped');
      expect(html).not.toContain('line-through');
    }
  });
});
