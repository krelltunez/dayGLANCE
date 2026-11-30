// #2469: the DAY header chip for the skipped block.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import DaySkippedBlockChip from './DaySkippedBlockChip.jsx';
import { dayViewColumnsFor, dayViewSkippedBlocksFor } from '../utils/dayViewColumns.js';

const fixture = vi.hoisted(() => ({ planner: {} }));
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => fixture.planner }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts = {}) => `${key}${opts.range ? `[${opts.range}]` : ''}${opts.count !== undefined ? `(${opts.count})` : ''}` }),
}));

const day = new Date(2026, 9, 11, 12);
const now = new Date(2026, 9, 11, 14);
const pageFor = (skipBlock, showSkipped = false) => ({
  dayViewColumns: dayViewColumnsFor({ selectedDate: day, dayViewMode: 'calendar-day', now, skipBlock: showSkipped ? null : skipBlock }),
  dayViewSkippedBlocks: dayViewSkippedBlocksFor({ selectedDate: day, dayViewMode: 'calendar-day', now, skipBlock }),
});

let setShow;
beforeEach(() => {
  setShow = vi.fn();
  fixture.planner = {
    dayViewSkipBlock: 0, showSkippedDayBlock: false, setShowSkippedDayBlock: setShow,
    ...pageFor(0),
    getDayDisplayForDate: () => [
      { startTime: '06:00', duration: 30 },
      { startTime: '07:30', duration: 60 }, // reaches 08:00: on screen
      { startTime: '10:00', duration: 30 },
    ],
    getContinuationsForDate: () => [{ task: { id: 'late' }, minutes: 60 }],
    use24HourClock: true, darkMode: false,
  };
});

const render = () => {
  let r;
  act(() => { r = create(<DaySkippedBlockChip />); });
  return r;
};
const text = (r) => r.root.findByProps({ 'data-testid': 'day-skipped-block-chip' }).findAllByType('span').map(s => s.children.join('')).join(' ');

describe('DaySkippedBlockChip', () => {
  it('renders nothing while no block is skipped', () => {
    fixture.planner.dayViewSkipBlock = null;
    expect(render().toJSON()).toBeNull();
  });

  it('names the skipped block and counts the rows that lie only in it', () => {
    const r = render();
    // 06:00 and the previous night's piece to 01:00; 07:30 reaches a shown column.
    expect(text(r)).toBe('settings.dayViewSkippedHidden[00:00–08:00] 2');
    const button = r.root.findByProps({ 'data-testid': 'day-skipped-block-chip' });
    expect(button.props['aria-pressed']).toBe(false);
    expect(button.props.title).toBe('settings.dayViewSkippedShow[00:00–08:00] · settings.dayViewSkippedCount(2)');
  });

  it('shows no count when nothing is in the block', () => {
    fixture.planner.getDayDisplayForDate = () => [{ startTime: '09:00', duration: 30 }];
    fixture.planner.getContinuationsForDate = () => [];
    expect(text(render())).toBe('settings.dayViewSkippedHidden[00:00–08:00]');
  });

  it('toggles the block, and while it shows offers to hide it with no count', () => {
    let r = render();
    const button = r.root.findByProps({ 'data-testid': 'day-skipped-block-chip' });
    act(() => button.props.onClick({ stopPropagation: () => {} }));
    expect(setShow).toHaveBeenCalledTimes(1);
    expect(setShow.mock.calls[0][0](false)).toBe(true);

    Object.assign(fixture.planner, { showSkippedDayBlock: true, ...pageFor(0, true) });
    r = render();
    expect(text(r)).toBe('settings.dayViewSkippedHide[00:00–08:00]');
    expect(r.root.findByProps({ 'data-testid': 'day-skipped-block-chip' }).props['aria-pressed']).toBe(true);
  });

  it('does not open the header\'s new all-day task under it', () => {
    const stopPropagation = vi.fn();
    const r = render();
    act(() => r.root.findByProps({ 'data-testid': 'day-skipped-block-chip' }).props.onClick({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalled();
  });

  it('follows the 12/24-hour setting in the form WEEK\'s hour toggle uses', () => {
    expect(text(render())).toMatch(/^settings\.dayViewSkippedHidden\[00:00–08:00\]/);
    fixture.planner.dayViewSkipBlock = 16;
    Object.assign(fixture.planner, pageFor(16));
    expect(text(render())).toMatch(/^settings\.dayViewSkippedHidden\[16:00–00:00\]/);
  });

  it('a 12-hour clock names the block the same way the gutter does', () => {
    fixture.planner.use24HourClock = false;
    fixture.planner.dayViewSkipBlock = 16;
    Object.assign(fixture.planner, pageFor(16));
    expect(text(render())).toMatch(/^settings\.dayViewSkippedHidden\[4PM–12AM\]/);
  });
});
