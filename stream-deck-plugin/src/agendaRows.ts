import type { DayGlanceState, MissedTask, Task } from "./client";

export type AgendaRow = { kind: "task"; task: Task } | { kind: "missed"; task: MissedTask };

/**
 * What the Agenda key steps through: the app's list in the app's order, with
 * each task missed today at the place it was planned for (all-day ones after
 * the all-day tasks). They arrive in a list of their own, absent from an older
 * app, and stay told apart here, since one cannot be completed.
 */
export function agendaRows(state: Pick<DayGlanceState, "scheduledTasks" | "missedTasks">): AgendaRow[] {
  const rows: AgendaRow[] = (state.scheduledTasks ?? []).map((task) => ({ kind: "task", task }));
  const at = (task: { startTime: string | null; isAllDay?: boolean }) => (task.isAllDay ? "" : task.startTime ?? "");
  for (const task of state.missedTasks ?? []) {
    const after = rows.findIndex((row) => at(row.task) > at(task));
    rows.splice(after < 0 ? rows.length : after, 0, { kind: "missed", task });
  }
  return rows;
}
