// The rows of a day the user means to be at: every row but the calendar
// events marked as skipped (#2554, hooks/useSkippedEvents.js). A reader that
// announces, counts or starts something from the day's rows goes through this,
// so a skipped event is never a reminder, what is next, or spent time. A
// reader that DRAWS the day takes the rows whole and draws the skip.
//
// Pass the row itself, with its own date, start and title: the skip is keyed
// on them, so a copy moved to another start (a night-before row at 00:00) does
// not match.

/**
 * @param {Array<object>} rows
 * @param {(row: object) => boolean} [isEventSkipped] absent, nothing is skipped
 * @returns {Array<object>}
 */
export const attendedRows = (rows, isEventSkipped) => (isEventSkipped
  ? (rows || []).filter((row) => !isEventSkipped(row))
  : (rows || []));
