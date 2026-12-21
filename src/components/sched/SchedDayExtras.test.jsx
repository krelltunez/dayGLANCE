import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import { SchedDeadlineCard } from './SchedDayExtras.jsx';

// ─────────────────────────────────────────────────────────────────────────────
// The SCHED day group's deadline card (#2116).
//
// It used to make the WHOLE card a "pick a time" affordance: tapping anywhere
// opened the ClockTimePicker, so there was no way to reach the editor from the
// row, and the calendar glyph on the right was decoration inside that same tap
// target. It also rendered no project pill while every scheduled card beside it
// did. Now the card opens the task (like every other card) and only the calendar
// button schedules it; the project shows.
// ─────────────────────────────────────────────────────────────────────────────

async function i18n() {
  const bundle = await loaders.en();
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return inst;
}

const noop = () => {};

const render = async (task, { goalsProjectsEnabled = true, projects = [], cardProps = {} } = {}) => renderToStaticMarkup(
  <I18nextProvider i18n={await i18n()}>
    <DayPlannerContext.Provider value={{
      darkMode: false, cardBg: 'bg-white', borderClass: 'border-stone-200',
      textPrimary: 'text-stone-900', textSecondary: 'text-stone-500',
      scheduleDeadlineTaskAt: noop, use24HourClock: true, isTablet: false,
      openMobileEditTask: noop,
    }}>
      <FeaturesContext.Provider value={{ projects, goalsProjectsEnabled }}>
        <SchedDeadlineCard task={task} dateStr="2030-03-15" {...cardProps} />
      </FeaturesContext.Provider>
    </DayPlannerContext.Provider>
  </I18nextProvider>,
);

const base = { id: 'u1', title: 'Call the plumber', deadline: '2030-03-15', duration: 30, completed: false, projectId: 'p1' };
// Named for what it does, on any day's row: it opens a time picker. Not
// "Schedule for today", which the row of another day would be wrong to say.
const scheduleButton = (html) => html.match(/<button[^>]*aria-label="Deadline: tap to pick a time"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';

describe('SchedDeadlineCard', () => {
  // A deadline could not be ticked off in SCHED or MONTH's day sheet: the
  // checkbox's slot held a glyph. MUTATION: put the glyph back and this fails.
  it('leads with the task cards\' checkbox, not a glyph', async () => {
    const html = await render(base);
    const box = html.match(/<button[^>]*data-deadline-complete="u1"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(box).toContain('aria-label="Mark complete"');
    expect(box).toContain('lucide-circle');
    expect(html).not.toContain('lucide-calendar-clock');
    // Before the title, where a task card has it.
    expect(html.indexOf('data-deadline-complete')).toBeLessThan(html.indexOf('Call the plumber'));
    // Still a deadline: the dashed border and the label say so.
    expect(html).toMatch(/data-deadline-card="u1"[^>]*border-dashed/);
  });

  it('the card itself is the way INTO the editor, not into the time picker', async () => {
    const html = await render(base);
    expect(html).toContain('title="Edit"');
    // The time picker is now behind its own control, which is a real button.
    expect(scheduleButton(html)).toContain('lucide-calendar-plus');
  });

  it('a completed card offers no schedule button', async () => {
    const html = await render({ ...base, completed: true });
    expect(scheduleButton(html)).toBe('');
    expect(html).toContain('line-through');
    expect(html).toContain('aria-label="Mark incomplete"');
  });

  // MUTATION: drop stopPropagation and the editor opens too; pass false and
  // the task is looked for among the scheduled ones.
  it('the checkbox completes the Inbox task, and only that: the editor stays shut', async () => {
    const toggleComplete = vi.fn();
    const openMobileEditTask = vi.fn();
    const onOpen = vi.fn();
    const inst = await i18n();
    for (const cardProps of [{}, { relativeTo: '2030-03-12', onOpen, fixedWidth: 300 }]) {
      let root;
      act(() => {
        root = create(
          <I18nextProvider i18n={inst}>
            <DayPlannerContext.Provider value={{
              darkMode: false, cardBg: 'bg-white', borderClass: 'border-stone-200',
              textPrimary: 'text-stone-900', textSecondary: 'text-stone-500',
              scheduleDeadlineTaskAt: noop, use24HourClock: true, isTablet: false,
              openMobileEditTask, toggleComplete,
            }}>
              <FeaturesContext.Provider value={{ projects: [], goalsProjectsEnabled: true }}>
                <SchedDeadlineCard task={base} dateStr="2030-03-15" {...cardProps} />
              </FeaturesContext.Provider>
            </DayPlannerContext.Provider>
          </I18nextProvider>,
        );
      });
      const box = root.root.find((n) => n.type === 'button' && n.props['data-deadline-complete'] === 'u1');
      const stopPropagation = vi.fn();
      act(() => box.props.onClick({ stopPropagation }));
      expect(stopPropagation).toHaveBeenCalled();
      act(() => root.unmount());
    }
    expect(toggleComplete).toHaveBeenCalledTimes(2);
    expect(toggleComplete).toHaveBeenNthCalledWith(1, 'u1', true);
    expect(toggleComplete).toHaveBeenNthCalledWith(2, 'u1', true);
    expect(openMobileEditTask).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows the project the task belongs to', async () => {
    const html = await render(base, { projects: [{ id: 'p1', title: 'Home admin' }] });
    expect(html).toContain('Home admin');
  });

  it('shows no pill when the task has no project, or goals/projects are off', async () => {
    const noProject = await render({ ...base, projectId: undefined }, { projects: [{ id: 'p1', title: 'Home admin' }] });
    expect(noProject).not.toContain('Home admin');
    const off = await render(base, { goalsProjectsEnabled: false, projects: [{ id: 'p1', title: 'Home admin' }] });
    expect(off).not.toContain('Home admin');
  });

  it('still reads as a deadline with its duration', async () => {
    const html = await render(base);
    expect(html).toContain('Deadline');
    expect(html).toContain('30m');
  });
});

// The Projects tab's deadline strip is a row of this same card away from any
// day group (projects/ProjectDeadlineStrip.jsx): the label says WHEN, the
// card has a fixed width, and its body does what the strip asks.
describe('SchedDeadlineCard in the deadline strip', () => {
  const when = (html) => html.match(/<span data-deadline-when="([a-z]+)" class="([^"]*)">([^<]*)<\/span>/)?.slice(1) ?? [];
  const strip = (deadline, extra = {}) => render(
    { ...base, deadline },
    { projects: [{ id: 'p1', title: 'Home admin' }], cardProps: { relativeTo: '2030-03-12', onOpen: noop, fixedWidth: 300, ...extra } },
  );

  // MUTATION: drop the `relative ?` branch and every strip card says "Deadline".
  it('says when the deadline falls instead of "Deadline"', async () => {
    const html = await strip('2030-03-20');
    expect(html).not.toContain('>Deadline<');
    expect(when(html)[2]).toMatch(/Mar\s*20/);
  });

  it('overdue: days overdue, in red', async () => {
    const [kind, cls, text] = when(await strip('2030-03-09'));
    expect(kind).toBe('overdue');
    expect(text).toBe('3d overdue');
    expect(cls).toContain('text-red-400');
  });

  it('today: "Today", in red', async () => {
    const [kind, cls, text] = when(await strip('2030-03-12'));
    expect([kind, text]).toEqual(['today', 'Today']);
    expect(cls).toContain('text-red-400');
  });

  // The board's rows under the strip give the date ("Mar 18"), so the
  // weekday carries it too. MUTATION: format the weekday alone and this fails.
  it('tomorrow, a weekday with its date within six days, then a short date: none of them red', async () => {
    const tomorrow = when(await strip('2030-03-13'));
    expect(tomorrow[2]).toBe('Tomorrow');
    expect(tomorrow[1]).not.toContain('text-red');
    // 2030-03-12 is a Tuesday: the 18th is the Monday six days on.
    const weekday = when(await strip('2030-03-18'));
    expect(weekday[2]).toBe('Mon, Mar 18');
    expect(weekday[1]).not.toContain('text-red');
    const date = when(await strip('2030-03-19'));
    expect(date[2]).toMatch(/Mar\s*19/);
    expect(date[1]).not.toContain('text-red');
  });

  it('is a fixed-width card that does not shrink in its row, with the whole title on hover', async () => {
    const long = 'Draft the homepage copy and send it to the whole team for review';
    const html = await render({ ...base, title: long }, { cardProps: { relativeTo: '2030-03-12', onOpen: noop, fixedWidth: 300 } });
    const card = html.match(/<div data-deadline-card="u1"[^>]*>/)[0];
    expect(card).toContain('width:300px');
    expect(card).toContain('flex-shrink-0');
    expect(card).toContain(`title="${long}"`);
    expect(card).not.toContain('title="Edit"');
    // The title itself stays one line, cut with an ellipsis.
    expect(html).toMatch(/<span class="[^"]*truncate[^"]*">Draft the homepage/);
  });

  it('lets the project pill give way in a fixed-width card, and keeps the rest of the card', async () => {
    const html = await strip('2030-03-20');
    const pill = html.match(/<span class="([^"]*)"[^>]*title="Home admin"/)[1];
    expect(pill).toContain('min-w-0');
    expect(pill).not.toContain('flex-shrink-0');
    expect(html).toContain('data-deadline-complete="u1"');
    expect(scheduleButton(html)).toContain('lucide-calendar-plus');
  });

  // The strip is about when: the date has the duration's place.
  // MUTATION: drop `&& !relative` and the strip card shows "30m" again.
  it('shows no duration', async () => {
    expect(await strip('2030-03-20')).not.toContain('30m');
    expect(await strip('2030-03-09')).not.toContain('30m');
  });

  it('SCHED\'s own card is unchanged: full width, its duration, the pill does not shrink', async () => {
    const html = await render(base, { projects: [{ id: 'p1', title: 'Home admin' }] });
    expect(html).toContain('30m');
    const card = html.match(/<div data-deadline-card="u1"[^>]*>/)[0];
    expect(card).not.toContain('width:');
    expect(html.match(/<span class="([^"]*)"[^>]*title="Home admin"/)[1]).toContain('flex-shrink-0');
    expect(when(html)).toEqual([]);
  });
});
