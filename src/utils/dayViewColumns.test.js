import { describe, it, expect } from 'vitest';
import { countSkippedRows, dayViewColumnsFor, dayViewSkippedBlocksFor, normalizeSkipBlock, stepDayView } from './dayViewColumns.js';
import { dateToString } from './taskUtils.js';

const at = (y, m, d, h = 12) => new Date(y, m, d, h);
// A column as 'YYYY-MM-DD@HH', one per 8-hour block it covers.
const blocks = (cols) => cols.map(c => `${c.dateStr}@${String(c.startHour).padStart(2, '0')}`);

describe('dayViewColumnsFor', () => {
  it('calendar-day: 00 / 08 / 16 of the selected date', () => {
    expect(blocks(dayViewColumnsFor({ selectedDate: at(2026, 9, 11), dayViewMode: 'calendar-day', now: at(2026, 9, 11, 14) })))
      .toEqual(['2026-10-11@00', '2026-10-11@08', '2026-10-11@16']);
  });

  it('rolling-24 on today starts at the current block and crosses midnight', () => {
    expect(blocks(dayViewColumnsFor({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, 14) })))
      .toEqual(['2026-10-11@08', '2026-10-11@16', '2026-10-12@00']);
  });

  it('rolling-24 falls back to the calendar day on other dates and while paused for today', () => {
    const now = at(2026, 9, 11, 14);
    expect(blocks(dayViewColumnsFor({ selectedDate: at(2026, 9, 10), dayViewMode: 'rolling-24', now })))
      .toEqual(['2026-10-10@00', '2026-10-10@08', '2026-10-10@16']);
    expect(blocks(dayViewColumnsFor({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now, rollingPausedOn: '2026-10-11' })))
      .toEqual(['2026-10-11@00', '2026-10-11@08', '2026-10-11@16']);
  });

  it('a pause left from another day does not apply', () => {
    expect(blocks(dayViewColumnsFor({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, 14), rollingPausedOn: '2026-10-10' }))[0])
      .toBe('2026-10-11@08');
  });
});

describe('stepDayView', () => {
  // Walk the arrows from today's live page and collect every block shown.
  const walk = (dayViewMode, now, direction, presses) => {
    let state = { selectedDate: at(now.getFullYear(), now.getMonth(), now.getDate()), rollingPausedOn: null };
    const pages = [blocks(dayViewColumnsFor({ ...state, dayViewMode, now }))];
    for (let i = 0; i < presses; i++) {
      state = stepDayView({ ...state, direction, dayViewMode, now });
      pages.push(blocks(dayViewColumnsFor({ ...state, dayViewMode, now })));
    }
    return pages;
  };

  it('back from rolling today shows today\'s earlier hours before yesterday (#2045)', () => {
    const pages = walk('rolling-24', at(2026, 9, 11, 14), -1, 2);
    expect(pages[1]).toEqual(['2026-10-11@00', '2026-10-11@08', '2026-10-11@16']);
    expect(pages[2]).toEqual(['2026-10-10@00', '2026-10-10@08', '2026-10-10@16']);
  });

  it('forward retraces the same pages', () => {
    const now = at(2026, 9, 11, 14);
    let state = { selectedDate: at(2026, 9, 10), rollingPausedOn: null };
    const pages = [];
    for (let i = 0; i < 3; i++) {
      state = stepDayView({ ...state, direction: 1, dayViewMode: 'rolling-24', now });
      pages.push(blocks(dayViewColumnsFor({ ...state, dayViewMode: 'rolling-24', now })));
    }
    expect(pages).toEqual([
      ['2026-10-11@00', '2026-10-11@08', '2026-10-11@16'],
      ['2026-10-11@08', '2026-10-11@16', '2026-10-12@00'],
      ['2026-10-12@00', '2026-10-12@08', '2026-10-12@16'],
    ]);
  });

  it('no block is ever stepped over, either direction, at any hour', () => {
    for (const dayViewMode of ['rolling-24', 'calendar-day']) {
      for (let hour = 0; hour < 24; hour++) {
        const now = at(2026, 9, 11, hour);
        for (const direction of [-1, 1]) {
          const pages = walk(dayViewMode, now, direction, 4);
          for (let i = 1; i < pages.length; i++) {
            const seen = new Set([...pages[i - 1], ...pages[i]]);
            // Consecutive pages cover a contiguous run of blocks: no gap between them.
            const ordered = [...seen].sort();
            const asHours = ordered.map(b => new Date(`${b.slice(0, 10)}T${b.slice(11)}:00`).getTime());
            for (let j = 1; j < asHours.length; j++) {
              expect(asHours[j] - asHours[j - 1], `${dayViewMode} ${hour}h dir ${direction}: ${ordered}`).toBe(8 * 3600 * 1000);
            }
          }
        }
      }
    }
  });

  it('before 08:00 the rolling page already shows all of today, so back goes straight to yesterday', () => {
    const state = stepDayView({ direction: -1, selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, 6) });
    expect(dateToString(state.selectedDate)).toBe('2026-10-10');
  });

  it('calendar-day steps one day', () => {
    const state = stepDayView({ direction: -1, selectedDate: at(2026, 9, 11), dayViewMode: 'calendar-day', now: at(2026, 9, 11, 14) });
    expect(dateToString(state.selectedDate)).toBe('2026-10-10');
    expect(state.rollingPausedOn).toBeNull();
  });
});

// #2469: one 8-hour block marked unused. The blocks never move; rolling-24
// skips the block and still shows three, the calendar day shows the other two.
describe('a skipped block', () => {
  const cols = (opts) => blocks(dayViewColumnsFor(opts));

  it('stored values other than 0, 8 and 16 skip nothing', () => {
    for (const v of [0, 8, 16]) expect(normalizeSkipBlock(v)).toBe(v);
    for (const v of [null, undefined, 4, '0', 24, -8, NaN]) expect(normalizeSkipBlock(v)).toBeNull();
    expect(cols({ selectedDate: at(2026, 9, 11), dayViewMode: 'calendar-day', now: at(2026, 9, 11, 14), skipBlock: 4 }))
      .toEqual(['2026-10-11@00', '2026-10-11@08', '2026-10-11@16']);
  });

  it('calendar-day shows the date\'s other two blocks', () => {
    const base = { selectedDate: at(2026, 9, 11), dayViewMode: 'calendar-day', now: at(2026, 9, 11, 14) };
    expect(cols({ ...base, skipBlock: 0 })).toEqual(['2026-10-11@08', '2026-10-11@16']);
    expect(cols({ ...base, skipBlock: 8 })).toEqual(['2026-10-11@00', '2026-10-11@16']);
    expect(cols({ ...base, skipBlock: 16 })).toEqual(['2026-10-11@00', '2026-10-11@08']);
  });

  it('rolling-24 shows the next three blocks that are not skipped', () => {
    const roll = (hour, skipBlock) => cols({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, hour), skipBlock });
    expect(roll(17, 0)).toEqual(['2026-10-11@16', '2026-10-12@08', '2026-10-12@16']);
    expect(roll(10, 0)).toEqual(['2026-10-11@08', '2026-10-11@16', '2026-10-12@08']);
    expect(roll(10, 16)).toEqual(['2026-10-11@08', '2026-10-12@00', '2026-10-12@08']);
    expect(roll(2, 8)).toEqual(['2026-10-11@00', '2026-10-11@16', '2026-10-12@00']);
  });

  it('rolling-24 inside the skipped block opens on the next shown block', () => {
    const roll = (hour, skipBlock) => cols({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, hour), skipBlock });
    expect(roll(3, 0)).toEqual(['2026-10-11@08', '2026-10-11@16', '2026-10-12@08']);
    expect(roll(18, 16)).toEqual(['2026-10-12@00', '2026-10-12@08', '2026-10-13@00']);
  });

  it('every page has three columns while rolling, at any hour, whichever block is skipped', () => {
    for (const skipBlock of [0, 8, 16]) {
      for (let hour = 0; hour < 24; hour++) {
        const shown = dayViewColumnsFor({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, hour), skipBlock });
        expect(shown).toHaveLength(3);
        expect(shown.some(c => c.startHour === skipBlock)).toBe(false);
      }
    }
  });

  it('the skipped blocks a page leaves out: the date\'s own, or those the rolling run steps over', () => {
    const skipped = (opts) => blocks(dayViewSkippedBlocksFor(opts));
    expect(skipped({ selectedDate: at(2026, 9, 11), dayViewMode: 'calendar-day', now: at(2026, 9, 11, 14), skipBlock: 0 }))
      .toEqual(['2026-10-11@00']);
    expect(skipped({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, 17), skipBlock: 0 }))
      .toEqual(['2026-10-12@00']);
    // In the skipped block now: that block is left out too, as is the next
    // night the page runs past (08, 16, then the next day's 08).
    expect(skipped({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, 3), skipBlock: 0 }))
      .toEqual(['2026-10-11@00', '2026-10-12@00']);
    expect(skipped({ selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, 14), skipBlock: null })).toEqual([]);
  });

  // Walk the arrows from today's live page, with a block skipped.
  const walkSkipping = (skipBlock, now, direction, presses) => {
    let state = { selectedDate: at(now.getFullYear(), now.getMonth(), now.getDate()), rollingPausedOn: null };
    const opts = () => ({ ...state, dayViewMode: 'rolling-24', now, skipBlock });
    const pages = [blocks(dayViewColumnsFor(opts()))];
    for (let i = 0; i < presses; i++) {
      state = stepDayView({ ...opts(), direction });
      pages.push(blocks(dayViewColumnsFor(opts())));
    }
    return pages;
  };

  it('back from rolling today shows today\'s earlier shown block before yesterday', () => {
    const pages = walkSkipping(0, at(2026, 9, 11, 17), -1, 2);
    expect(pages[0]).toEqual(['2026-10-11@16', '2026-10-12@08', '2026-10-12@16']);
    expect(pages[1]).toEqual(['2026-10-11@08', '2026-10-11@16']);
    expect(pages[2]).toEqual(['2026-10-10@08', '2026-10-10@16']);
  });

  it('a rolling page that starts at today\'s first shown block needs no second page for today', () => {
    // 00-08 skipped, 10:00: the page starts at 08, all of today that is shown.
    const state = stepDayView({ direction: -1, selectedDate: at(2026, 9, 11), dayViewMode: 'rolling-24', now: at(2026, 9, 11, 10), skipBlock: 0 });
    expect(dateToString(state.selectedDate)).toBe('2026-10-10');
  });

  it('no shown block is ever stepped over, either direction, at any hour', () => {
    const hourOf = (b) => new Date(`${b.slice(0, 10)}T${b.slice(11)}:00`).getTime();
    for (const skipBlock of [0, 8, 16]) {
      for (let hour = 0; hour < 24; hour++) {
        for (const direction of [-1, 1]) {
          const pages = walkSkipping(skipBlock, at(2026, 9, 11, hour), direction, 4);
          for (let i = 1; i < pages.length; i++) {
            const ordered = [...new Set([...pages[i - 1], ...pages[i]])].sort();
            // Between two consecutive pages' blocks, only skipped blocks are missing.
            for (let j = 1; j < ordered.length; j++) {
              for (let t = hourOf(ordered[j - 1]) + 8 * 3600 * 1000; t < hourOf(ordered[j]); t += 8 * 3600 * 1000) {
                expect(new Date(t).getHours(), `skip ${skipBlock} ${hour}h dir ${direction}: ${ordered}`).toBe(skipBlock);
              }
            }
          }
        }
      }
    }
  });
});

describe('countSkippedRows', () => {
  const day = at(2026, 9, 11);
  const columns = dayViewColumnsFor({ selectedDate: day, dayViewMode: 'calendar-day', now: at(2026, 9, 11, 14), skipBlock: 0 });
  const skipped = dayViewSkippedBlocksFor({ selectedDate: day, dayViewMode: 'calendar-day', now: at(2026, 9, 11, 14), skipBlock: 0 });
  const rows = (list) => () => list;

  it('counts timed rows that lie only in the skipped block', () => {
    expect(countSkippedRows(skipped, columns, rows([
      { startTime: '06:00', duration: 30 },
      { startTime: '00:00', duration: 90 }, // a continuation row from the night before
      { startTime: '07:45', duration: 0 },
    ]))).toBe(3);
  });

  it('a row that reaches a shown column is on screen; all-day and shown rows are not counted', () => {
    expect(countSkippedRows(skipped, columns, rows([
      { startTime: '07:00', duration: 120 },
      { startTime: '09:00', duration: 30 },
      { isAllDay: true, startTime: '06:00' },
      { startTime: null },
    ]))).toBe(0);
  });

  it('nothing skipped counts nothing', () => {
    expect(countSkippedRows([], columns, rows([{ startTime: '06:00', duration: 30 }]))).toBe(0);
  });
});
