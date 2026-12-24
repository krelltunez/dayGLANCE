import React from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { readFileSync } from 'node:fs';
import { loaders } from '../locales.js';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import RecurringEditModal from './RecurringEditModal.jsx';

// The editor's "this occurrence or all occurrences" question, and the same
// question for a changed date: the series can move with the occurrence, and
// the dialog names the pattern it would then have.

let inst;
beforeAll(async () => {
  const bundle = await loaders.en();
  inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
});

const noop = () => {};
const render = (recurringEditConfirm) => renderToStaticMarkup(
  <I18nextProvider i18n={inst}>
    <DayPlannerContext.Provider value={{
      recurringEditConfirm, setRecurringEditConfirm: noop, saveMobileEditTask: noop,
      cardBg: '', borderClass: '', textPrimary: '', textSecondary: '', darkMode: false, hoverBg: '',
    }}>
      <RecurringEditModal />
    </DayPlannerContext.Provider>
  </I18nextProvider>,
);
const hint = (html, scope) => html.match(new RegExp(`data-scope-hint="${scope}"[^>]*>([^<]*)<`))[1].trim();

describe('RecurringEditModal', () => {
  // MUTATION: drop the `move` branch and this fails.
  it('on a changed date, asks whether the series moves, and names its new pattern', () => {
    const html = render({ dateStr: '2027-01-01', move: { toDate: '2027-02-01', recurrence: { type: 'yearly', startDate: '2026-02-01' } } });
    expect(html).toContain('Move only this occurrence, or the whole series?');
    expect(hint(html, 'this')).toBe('Only Fri, Jan 1 moves to Mon, Feb 1');
    expect(hint(html, 'all')).toBe('The series becomes: Yearly on February 1');
  });

  it('asks about other changes as before', () => {
    const html = render({ dateStr: '2027-01-01' });
    expect(html).toContain('Apply these changes to this occurrence only, or to the whole series?');
    expect(hint(html, 'this')).toBe('Only change 2027-01-01');
    expect(hint(html, 'all')).toBe('Change every occurrence in the series');
  });
});

// The save in App.jsx needs most of App's state to run, so its wiring is read
// at the source level, as the other App.jsx tests do.
const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
const save = app.slice(app.indexOf('const saveMobileEditTask = '), app.indexOf('// --- Routines handlers ---'));

describe('the editor saving a recurring occurrence with a changed date', () => {
  // MUTATION: put back `return false` for a changed date and this fails.
  it('asks, when the series can move with it', () => {
    const needs = save.slice(save.indexOf('const recurringEditNeedsScope = '));
    expect(needs).toContain("if (newTask.date && newTask.date !== parsed.dateStr && seriesTakesDate(newTask.recurrence)) return !!recurringSeriesMoveFor(newTask);");
    expect(save).toContain('setRecurringEditConfirm(moved ? { dateStr, move: { toDate: newTask.date, recurrence: moved } } : { dateStr });');
  });

  it('moves the series on "All occurrences", and moves the one occurrence otherwise', () => {
    expect(save).toContain("const seriesMove = dateChanged && !isDaily && scope === 'all' ? recurringSeriesMoveFor(newTask) : null;");
    const branch = save.slice(save.indexOf('if (seriesMove) {'));
    expect(branch.slice(0, branch.indexOf('} else if (dateChanged && !isDaily) {'))).toContain('applyRecurringSeriesMove(t, {');
    // The one-occurrence move is still what follows.
    expect(branch).toMatch(/\} else if \(dateChanged && !isDaily\) \{\s*\/\/ Date changed for a non-daily recurring instance:/);
  });
});
