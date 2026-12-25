// Tasks logged as missed in dayGLANCE (#2261): the day they were planned for
// keeps a record of each, which the sidebar shows as the app does. A one-off
// task's record is a synced row of its own; an occurrence's is the skip on its
// series, which the mirror holds already. The rule that puts the two together,
// and says when a record is over, is the app's own module.
//
// They are not agenda items: nothing here can be completed, and no count of
// open tasks holds one. The Inbox is not in the mirror, so a record whose task
// has come back there shows until dayGLANCE removes the record, which it does
// as soon as it sees both; so does an occurrence skipped and then worked on,
// since that is known from the JOBO ledger. Pure.
import { missedRowsReader } from '@glance-apps/jobo-core/src/missedRows.js';
import { shiftDateStr, type AgendaItem } from '@glance-apps/agenda-core';

type Row = { id: string; [k: string]: unknown };

/** A missed task as the sidebar draws it. */
export interface MissedItem {
  id: string;
  title: string;
  date: string;
  startTime: string | null;
  duration: number | null;
  isAllDay: boolean;
  color: string | null;
}

/** Date to what was missed on it, over an inclusive window; a date with none is absent. */
export function missedByDate(
  data: { missedTasks: unknown; tasks: Row[]; recurringTasks: Row[]; isVisible: (row: Row) => boolean },
  { from, to }: { from: string; to: string },
): Record<string, MissedItem[]> {
  const rowsOn = missedRowsReader({
    missedTasks: data.missedTasks, tasks: data.tasks, recurringTasks: data.recurringTasks, isVisibleForUser: data.isVisible,
  });
  const out: Record<string, MissedItem[]> = {};
  for (let date = from; date <= to; date = shiftDateStr(date, 1)) {
    const rows = rowsOn(date).map((r) => ({
      id: r.id, title: r.title, date, startTime: r.isAllDay ? null : r.startTime ?? null,
      duration: r.duration ?? null, isAllDay: !!r.isAllDay, color: r.color ?? null,
    }));
    if (rows.length) out[date] = rows;
  }
  return out;
}

export type DayRow = { missed: false; item: AgendaItem } | { missed: true; item: MissedItem };

/** The day's list with each missed task at its planned place: all-day first, then by time. */
export function withMissed(items: AgendaItem[], missed: MissedItem[]): DayRow[] {
  const at = (i: { isAllDay?: boolean; startTime?: string | null }) => (i.isAllDay ? '' : i.startTime ?? '');
  const rows: DayRow[] = items.map((item) => ({ missed: false, item }));
  for (const item of missed) {
    const after = rows.findIndex((row) => at(row.item) > at(item));
    rows.splice(after < 0 ? rows.length : after, 0, { missed: true, item });
  }
  return rows;
}
