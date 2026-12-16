// The columns of a project card's task rows (ProjectCard, RecurringSeriesRow).
// Every row is: checkbox, title, then from the right a grip slot, the notes
// button and a status icon, each the same width on every row, so a column of
// icons lines up whatever a row carries. Anything with a width of its own (a
// deadline's date, a repeating task's time) sits to the left of the status
// icon and never moves the columns. test/layout/projectCardRows.layout.js
// measures it.

// The checkbox, or the empty place of one (a series that does not occur today).
export const ROW_CHECK_SLOT = 'flex items-center justify-center flex-shrink-0 pl-1.5 pr-2 py-1.5';
// One icon: the status icon (deadline calendar, scheduled clock, repeat) and
// the notes button.
export const ROW_ICON_BOX = 'flex-shrink-0 w-5 h-5 flex items-center justify-center';
// The drag grip's width (p-2 around a 12px icon), kept on a row with no grip.
export const ROW_GRIP_SLOT = 'flex-shrink-0 p-2 -my-1';
