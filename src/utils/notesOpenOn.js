/**
 * Whether `task`'s notes are open on its card. A completed or past card is
 * faded, and opacity takes in everything the card holds: its notes panel, drawn
 * over the cards below, was read through (#2668). So a card whose notes are open
 * is not faded; its title is still struck through.
 */
export const notesOpenOn = (task, expandedNotesTaskId) => expandedNotesTaskId != null && expandedNotesTaskId === task?.id;
