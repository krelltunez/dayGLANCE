// The three 8-hour columns DAY draws, and how its arrows step through them.
//
// 'calendar-day': fixed 00-08 / 08-16 / 16-24 for selectedDate.
// 'rolling-24': leftmost column is the current 8-hour block; columns that
// cross midnight carry the next calendar day's date. It only applies while
// the user is looking at today, and not while it is paused for today.
//
// A rolling page starts at the current block, so once 08:00 has passed the
// earlier hours of today are on no page if the arrows step whole days: Back
// goes straight to yesterday (#2045). Paging therefore passes through today
// twice, as two pages in sequence:
//
//   yesterday ← today (calendar day, rolling paused) ← today (rolling) ← tomorrow
//
// `rollingPausedOn` is the date string the pause applies to, so a pause left
// over from an earlier day lapses on its own.
//
// A SKIPPED block (#2469): the user can mark one of the three blocks unused,
// usually the night. The blocks themselves never move. Rolling-24 still shows
// three columns, the next three blocks that are not skipped, so the column
// that would have been the night shows time the user will use. The calendar
// day shows that date's other two blocks, wider, since a column from another
// date would not belong to the day on screen. `skipBlock` is the start hour of
// the skipped block (0, 8 or 16) or null; the caller passes null while the
// user has the skipped block showing (the DAY header's chip).

import { dateToString } from './taskUtils.js';

const BLOCK_HOURS = 8;

/** The blocks that can be skipped, by start hour. */
export const SKIPPABLE_BLOCKS = [0, 8, 16];

/** A stored skip setting as 0, 8, 16 or null (anything else: nothing skipped). */
export function normalizeSkipBlock(value) {
  return SKIPPABLE_BLOCKS.includes(value) ? value : null;
}

const atNoon = (d) => { const n = new Date(d); n.setHours(12, 0, 0, 0); return n; };
const currentBlockStart = (now) => Math.floor(now.getHours() / BLOCK_HOURS) * BLOCK_HOURS;
const midnightOf = (d) => { const n = new Date(d); n.setHours(0, 0, 0, 0); return n; };
const addDays = (d, days) => { const n = new Date(d); n.setDate(n.getDate() + days); return n; };

// A block `absStart` hours after `base`'s midnight (absStart may pass 24).
const blockAt = (base, absStart) => {
  const date = addDays(base, Math.floor(absStart / 24));
  return { startHour: absStart % 24, endHour: (absStart % 24) + BLOCK_HOURS, date, dateStr: dateToString(date) };
};

// The rolling run from the current block on, by hour after today's midnight:
// `shown` are the three columns, `skipped` the skipped blocks from the current
// one up to the last column (what the run steps over, the current block
// included when it is the skipped one).
function rollingRun(now, skip) {
  const shown = [];
  const skipped = [];
  for (let abs = currentBlockStart(now); shown.length < 3; abs += BLOCK_HOURS) {
    if (abs % 24 === skip) skipped.push(abs);
    else shown.push(abs);
  }
  return { shown, skipped };
}

// Today's first block that is not skipped, by start hour.
/**
 * ONE's single column (#2598): the whole of `selectedDate`, 00-24, in the
 * shape DAY's columns have, so DAY's column, header and all-day strip draw it.
 */
export function oneViewColumns(selectedDate) {
  return [blockAt(midnightOf(selectedDate), 0)].map((col) => ({ ...col, endHour: 24 }));
}

const firstShownHour = (skip) => SKIPPABLE_BLOCKS.find(h => h !== skip);

/** Whether the rolling-24 layout is the one on screen. */
export function isRollingDayActive({ selectedDate, dayViewMode, rollingPausedOn = null, now = new Date() }) {
  const todayStr = dateToString(now);
  return dayViewMode === 'rolling-24'
    && dateToString(selectedDate) === todayStr
    && rollingPausedOn !== todayStr;
}

/**
 * @param opts.skipBlock  start hour of the skipped block (0, 8, 16) or null
 * @returns {{ startHour: number, endHour: number, date: Date, dateStr: string }[]}
 */
export function dayViewColumnsFor({ selectedDate, dayViewMode, rollingPausedOn = null, now = new Date(), skipBlock = null }) {
  const base = midnightOf(selectedDate);
  const skip = normalizeSkipBlock(skipBlock);

  if (isRollingDayActive({ selectedDate, dayViewMode, rollingPausedOn, now })) {
    return rollingRun(now, skip).shown.map(abs => blockAt(base, abs));
  }
  return SKIPPABLE_BLOCKS.filter(h => h !== skip).map(h => blockAt(base, h));
}

/**
 * The skipped blocks the page on screen leaves out, for the header chip's
 * count: the selected date's skipped block on a calendar day; on the rolling
 * page, each skipped block from the current one to the last column.
 *
 * @returns {{ startHour: number, endHour: number, date: Date, dateStr: string }[]}
 */
export function dayViewSkippedBlocksFor({ selectedDate, dayViewMode, rollingPausedOn = null, now = new Date(), skipBlock = null }) {
  const skip = normalizeSkipBlock(skipBlock);
  if (skip === null) return [];
  const base = midnightOf(selectedDate);
  if (isRollingDayActive({ selectedDate, dayViewMode, rollingPausedOn, now })) {
    return rollingRun(now, skip).skipped.map(abs => blockAt(base, abs));
  }
  return [blockAt(base, skip)];
}

/**
 * How many timed rows sit only in a skipped block: they overlap one and no
 * column on screen of the same date, so nothing of them is drawn. A row that
 * runs out of the skipped block into a shown one is on screen and not counted.
 *
 * @param skippedBlocks  from dayViewSkippedBlocksFor
 * @param columns        from dayViewColumnsFor
 * @param rowsForDate    (date) => rows with startTime 'HH:MM', duration (min),
 *                       isAllDay; the date's tasks and its continuation rows
 */
export function countSkippedRows(skippedBlocks, columns, rowsForDate) {
  const toMin = (hhmm) => {
    const [h, m] = String(hhmm).split(':').map(Number);
    return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : null;
  };
  // Overlap with a zero-length row counts as its start lying inside.
  const overlaps = (start, end, block) => {
    const from = block.startHour * 60;
    const to = block.endHour * 60;
    return end > start ? (end > from && start < to) : (start >= from && start < to);
  };
  let count = 0;
  const seenDates = new Set();
  for (const block of skippedBlocks) {
    if (seenDates.has(block.dateStr)) continue;
    seenDates.add(block.dateStr);
    const dateBlocks = skippedBlocks.filter(b => b.dateStr === block.dateStr);
    const dateColumns = columns.filter(c => c.dateStr === block.dateStr);
    for (const row of rowsForDate(block.date) || []) {
      if (!row || row.isAllDay || !row.startTime) continue;
      const start = toMin(row.startTime);
      if (start === null) continue;
      const end = start + Math.max(0, Number(row.duration) || 0);
      if (!dateBlocks.some(b => overlaps(start, end, b))) continue;
      if (dateColumns.some(c => overlaps(start, end, c))) continue;
      count += 1;
    }
  }
  return count;
}

/**
 * One arrow press in DAY.
 *
 * @param opts.direction -1 (back) or 1 (forward).
 * @returns {{ selectedDate: Date, rollingPausedOn: string | null }}
 */
export function stepDayView({ direction, selectedDate, dayViewMode, rollingPausedOn = null, now = new Date(), skipBlock = null }) {
  const todayStr = dateToString(now);
  // Before 08:00 the rolling page starts at midnight, so it already shows
  // every hour of today and needs no second page. With a block skipped, the
  // same holds while the rolling page starts at today's first shown block.
  const skip = normalizeSkipBlock(skipBlock);
  const splitsToday = dayViewMode === 'rolling-24' && rollingRun(now, skip).shown[0] > firstShownHour(skip);
  const onToday = dateToString(selectedDate) === todayStr;

  if (splitsToday && onToday) {
    const rolling = rollingPausedOn !== todayStr;
    if (direction < 0 && rolling) return { selectedDate: atNoon(selectedDate), rollingPausedOn: todayStr };
    if (direction > 0 && !rolling) return { selectedDate: atNoon(selectedDate), rollingPausedOn: null };
  }

  const next = atNoon(selectedDate);
  next.setDate(next.getDate() + direction);
  // Arriving on today from yesterday shows the calendar day first, so its
  // earliest hours are not stepped over; arriving from tomorrow shows rolling.
  const pause = splitsToday && direction > 0 && dateToString(next) === todayStr;
  return { selectedDate: next, rollingPausedOn: pause ? todayStr : null };
}
