// Calendar events the user marked as skipped in dayGLANCE (#2554): one they
// will not attend. The marks are a synced map of their own, so they are read
// from the mirror like any row, not from the calendar projections: a skip made
// on any device shows here within one refresh, whichever device published the
// event. The key and what counts as skipped are the app's own module.
//
// The key ends with a member's sync id under multi-user, so a mark is looked
// up as the member whose calendar the event came from. Pure.
import { isSkippedKey, normalizeSkippedEvents, skippedEventKey } from '@glance-apps/dayglance-vault/src/skippedEvents.js';
import type { CalendarProjection } from '@glance-apps/agenda-core';

type Row = Record<string, unknown>;

const marked = <T>(row: T, marks: unknown, scopeId: string | null): T =>
  (isSkippedKey(marks, skippedEventKey(row, scopeId)) ? { ...row, skipped: true } : row);

/** A device's projection with its skipped events marked. */
export function markSkippedInProjection(p: CalendarProjection, raw: unknown): CalendarProjection {
  const marks = normalizeSkippedEvents(raw);
  return { ...p, events: p.events.map((e) => (e ? marked(e, marks, p.userSyncId ?? null) : e)) };
}

/** Synced rows with the skipped among them marked: only a calendar event (from an imported file) can be. */
export function markSkippedRows<T extends Row>(rows: T[], raw: unknown, viewer: string | null): T[] {
  const marks = normalizeSkippedEvents(raw);
  return rows.map((t) => (t.imported && !t.isTaskCalendar ? marked(t, marks, viewer) : t));
}
