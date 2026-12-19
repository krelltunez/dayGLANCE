import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../locales.js';
import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import LaneOverflowChip from './LaneOverflowChip.jsx';
import { laneOverflows } from '../utils/conflictPosition.js';

// The "+N" a timeline column draws where it has no lane for more cards
// (#2598): pressed, the cards it stands for, each opening its full card.

vi.mock('react-dom', async (importOriginal) => ({ ...(await importOriginal()), createPortal: (node) => node }));
vi.mock('./TaskCardPopover.jsx', () => ({
  default: ({ task }) => <div data-card-popover={task.id}>{task.title}</div>,
}));

const listeners = {};
beforeEach(() => {
  for (const k of Object.keys(listeners)) delete listeners[k];
  globalThis.document = {
    body: {},
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
  };
  globalThis.window = { innerWidth: 1200, innerHeight: 800 };
});
afterEach(() => { delete globalThis.document; delete globalThis.window; });

async function i18n() {
  const bundle = await loaders.en();
  const inst = i18next.createInstance();
  await inst.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: bundle } }, interpolation: { escapeValue: false } });
  return inst;
}

const task = (id, startTime, duration, over = {}) => ({ id, title: `Task ${id}`, startTime, duration, color: 'bg-blue-500', ...over });
const rows = [
  task('a', '10:00', 60), task('b', '10:00', 60),
  task('c', '10:00', 60), task('d', '10:15', 30, { title: 'Read the [[Weekly review]] notes', completed: true }),
];

async function mount(overflow, props = {}) {
  let renderer;
  const inst = await i18n();
  await act(async () => {
    renderer = create(
      <I18nextProvider i18n={inst}>
        <DayPlannerContext.Provider value={{ darkMode: false, cardBg: 'bg-white', borderClass: 'border-gray-200', formatTime: (x) => x, getTaskCalendarStyle: () => ({}) }}>
          <LaneOverflowChip overflow={overflow} top={120} height={60} {...props} />
        </DayPlannerContext.Provider>
      </I18nextProvider>,
    );
  });
  return renderer;
}

const press = async (node) => { await act(async () => { node.props.onClick({ stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 100, right: 200, top: 120, bottom: 180 }) } }); }); };
const chip = (r) => r.root.find((n) => n.type === 'button' && n.props['data-lane-overflow'] !== undefined);
const listRows = (r) => r.root.findAll((n) => n.type === 'button' && n.props['data-lane-overflow-row'] !== undefined);
const text = (node) => (typeof node === 'string' ? node : (node.children || []).map(text).join(''));

describe('LaneOverflowChip', () => {
  const [overflow] = laneOverflows(rows, { maxLanes: 3 });

  it('shows how many cards it stands for, in the overflow slot, over their time', async () => {
    const r = await mount(overflow);
    const c = chip(r);
    expect(c.props['data-lane-overflow']).toBe(2);
    expect(text(c)).toBe('+2');
    expect(c.props['aria-label']).toBe('More at this time (2)');
    expect(c.props.style).toMatchObject({ top: '120px', height: '60px', left: overflow.position.left, width: overflow.position.width });
  });

  it('pressed, lists each card with its time and its title whole', async () => {
    const r = await mount(overflow);
    expect(listRows(r)).toHaveLength(0);
    await press(chip(r));
    const list = listRows(r);
    expect(list.map((n) => n.props['data-lane-overflow-row'])).toEqual(['c', 'd']);
    expect(text(list[0])).toContain('Task c');
    expect(text(list[0])).toContain('10:00 – 11:00');
    expect(text(list[1])).toContain('Read the notes'); // the note link is a card's icon, not its title (stripWikilinks)
    expect(text(list[1])).toContain('10:15 – 10:45');
  });

  it('a row opens its card in full, in place of the list', async () => {
    const r = await mount(overflow);
    await press(chip(r));
    await press(listRows(r)[1]);
    expect(listRows(r)).toHaveLength(0);
    expect(r.root.find((n) => n.props['data-card-popover'] !== undefined).props['data-card-popover']).toBe('d');
  });

  it('a row drawn from the night before opens the task itself', async () => {
    const original = task('late', '23:00', 120, { title: 'Late shift' });
    const continued = { ...original, startTime: '00:00', duration: 60 };
    const r = await mount({ ...overflow, rows: [continued] }, { taskFor: (row) => (row.id === 'late' ? original : row) });
    await press(chip(r));
    expect(text(listRows(r)[0])).toContain('00:00 – 01:00');
    await press(listRows(r)[0]);
    expect(r.root.find((n) => n.props['data-card-popover'] !== undefined).children).toEqual(['Late shift']);
  });

  it('closes on Escape and on a press outside', async () => {
    const r = await mount(overflow);
    await press(chip(r));
    await act(async () => { listeners.keydown({ key: 'Escape' }); });
    expect(listRows(r)).toHaveLength(0);
    await press(chip(r));
    await act(async () => { listeners.mousedown({ target: {} }); });
    expect(listRows(r)).toHaveLength(0);
  });
});
