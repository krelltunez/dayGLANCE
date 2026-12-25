import { describe, expect, it } from "vitest";
import { agendaRows } from "../src/agendaRows";
import { missedOpts, renderKey, renderStrip } from "../src/render";

const task = (id: string, startTime: string | null) => ({ id, title: id, startTime, duration: 30, colorHex: "#3b82f6", tags: [], completed: false, isAllDay: !startTime });
const missed = (id: string, startTime: string | null) => ({ id, title: id, startTime, duration: 30, colorHex: "#ef4444", isAllDay: !startTime });
const read = (rows: ReturnType<typeof agendaRows>) => rows.map((r) => `${r.kind}:${r.task.id}`);

describe("a task missed today, on the Agenda key", () => {
  it("stands at its planned time among the day's tasks, told apart from them", () => {
    const scheduledTasks = [task("holiday", null), task("report", "09:00"), task("call", "12:00")];
    const missedTasks = [missed("errand", null), missed("plants", "09:00"), missed("run", "18:00")];
    expect(read(agendaRows({ scheduledTasks, missedTasks }))).toEqual([
      "task:holiday", "missed:errand", "task:report", "missed:plants", "task:call", "missed:run",
    ]);
  });

  it("an older app sends no list, and a day can hold nothing else", () => {
    expect(read(agendaRows({ scheduledTasks: [task("a", "09:00")] }))).toEqual(["task:a"]);
    expect(read(agendaRows({ scheduledTasks: [], missedTasks: [missed("run", "18:00")] }))).toEqual(["missed:run"]);
  });

  it("is faded, struck through and labelled Missed, on a key and on the strip", () => {
    for (const render of [renderKey, renderStrip]) {
      const out = Buffer.from(render(missedOpts("Water plants", "#ef4444")).split(",")[1], "base64").toString();
      expect(out).toContain(">Missed</text>");
      expect(out).not.toContain("Skipped");
      expect(out).toContain("<line ");
      expect(out).toMatch(/fill="#ef4444" fill-opacity="0.4"/);
    }
  });
});
