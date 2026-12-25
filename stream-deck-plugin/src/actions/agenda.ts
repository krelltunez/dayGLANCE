import {
  action,
  DialRotateEvent,
  DialUpEvent,
  KeyDownEvent,
  KeyUpEvent,
  SingletonAction,
  TouchTapEvent,
  WillAppearEvent,
  WillDisappearEvent,
} from "@elgato/streamdeck";
import { DayGlanceState, Task, onState, send, MSG_DAY_TASK_COMPLETE } from "../client";
import { agendaRows } from "../agendaRows";
import { missedOpts, renderKey, renderStrip, skippedOpts, stripTags, truncate } from "../render";
import { setImage, setStrip, setTitle } from "../deck";

@action({ UUID: "com.dayglance.streamdeck.agenda" })
export class AgendaAction extends SingletonAction {
  private unsubscribe: (() => void) | null = null;
  private lastState: DayGlanceState | null = null;
  // 0 = overview (X/Y + Z%), 1..N = task at index (viewIndex - 1)
  private viewIndex: number = 0;
  private visibleCount = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private encoderRefs = new Set<any>();
  private keyLongPressTimer: ReturnType<typeof setTimeout> | null = null;

  override async onWillAppear(ev: WillAppearEvent): Promise<void> {
    this.visibleCount++;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((ev.payload as any).controller === "Encoder") {
      this.encoderRefs.add(ev.action);
    }
    if (!this.unsubscribe) {
      this.viewIndex = 0;
      this.unsubscribe = onState((s) => {
        this.lastState = s;
        const count = agendaRows(s).length;
        if (this.viewIndex > count) this.viewIndex = 0;
        this.renderAll(s).catch(e => console.error("[dayGLANCE] agenda render:", e));
      });
    }
    if (this.lastState) await this.renderOne(ev.action, this.lastState);
  }

  override async onWillDisappear(ev: WillDisappearEvent): Promise<void> {
    this.encoderRefs.delete(ev.action);
    this.visibleCount = Math.max(0, this.visibleCount - 1);
    if (this.visibleCount === 0) {
      this.unsubscribe?.();
      this.unsubscribe = null;
    }
  }

  override async onDialRotate(ev: DialRotateEvent): Promise<void> {
    if (!this.lastState) return;
    const count = agendaRows(this.lastState).length;
    if (count === 0) return;
    const total = count + 1;
    this.viewIndex = ((this.viewIndex + ev.payload.ticks) % total + total) % total;
    await this.renderAll(this.lastState);
  }

  override async onDialUp(_ev: DialUpEvent): Promise<void> {
    await this.completeCurrentTask();
  }

  override async onKeyDown(_ev: KeyDownEvent): Promise<void> {
    this.keyLongPressTimer = setTimeout(async () => {
      this.keyLongPressTimer = null;
      await this.completeCurrentTask();
    }, 500);
  }

  override async onKeyUp(_ev: KeyUpEvent): Promise<void> {
    if (this.keyLongPressTimer !== null) {
      clearTimeout(this.keyLongPressTimer);
      this.keyLongPressTimer = null;
      await this.cycleView(1);
    }
  }

  override async onTouchTap(ev: TouchTapEvent): Promise<void> {
    if (!this.lastState) return;
    if (ev.payload.hold) {
      await this.completeCurrentTask();
      return;
    }
    const delta = ev.payload.tapPos[0] < 100 ? -1 : 1;
    await this.cycleView(delta);
  }

  private async cycleView(delta: number): Promise<void> {
    if (!this.lastState) return;
    const count = agendaRows(this.lastState).length;
    if (count === 0) return;
    const total = count + 1;
    this.viewIndex = ((this.viewIndex + delta) % total + total) % total;
    await this.renderAll(this.lastState);
  }

  private async completeCurrentTask(): Promise<void> {
    if (!this.lastState || this.viewIndex === 0) return;
    const row = agendaRows(this.lastState)[this.viewIndex - 1];
    if (!row || row.kind === "missed") return; // nothing left to complete
    const task = row.task;
    // Read-only calendar events (imported, not the user's task calendar) can't be completed
    if (!task.isHGSession && !(task.imported && !task.isTaskCalendar)) {
      send({ type: MSG_DAY_TASK_COMPLETE, id: task.id });
    }
  }

  private async renderAll(state: DayGlanceState): Promise<void> {
    for (const act of this.actions) {
      await this.renderOne(act, state);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async renderOne(act: any, state: DayGlanceState): Promise<void> {
    const rows = agendaRows(state);
    const isEncoder = this.encoderRefs.has(act);

    let renderOpts: Parameters<typeof renderKey>[0];

    if (this.viewIndex === 0 || rows.length === 0) {
      const { completed, total } = state.today;
      const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
      renderOpts = { value: `${completed}/${total}`, sub: `${pct}% done` };
    } else if (rows[this.viewIndex - 1].kind === "missed") {
      const { task } = rows[this.viewIndex - 1];
      renderOpts = missedOpts(truncate(stripTags(task.title), 12), task.colorHex);
    } else {
      const task = rows[this.viewIndex - 1].task as Task;
      const title = truncate(stripTags(task.title), 12);
      const use24Hour = state.use24Hour ?? false;
      const calDone = !task.completed && isCalendarEventDone(task);
      const effectivelyDone = task.completed || calDone;
      const sub = effectivelyDone ? "Done"
        : task.isAllDay ? "All Day"
        : task.startTime ? statusLabel(task.startTime, task.duration, use24Hour)
        : "";
      renderOpts = task.skipped ? skippedOpts(title, task.colorHex)
        : { value: title, sub, barColor: task.colorHex, strikethrough: effectivelyDone };
    }

    await setImage(act, renderKey(renderOpts));
    if (isEncoder) {
      await setStrip(act, renderStrip(renderOpts));
    } else {
      await setTitle(act, "");
    }
  }
}

function formatTime(t: string, use24Hour: boolean): string {
  const [hStr, mStr] = t.split(":");
  const h = parseInt(hStr, 10);
  const m = mStr.padStart(2, "0");
  if (use24Hour) return `${h.toString().padStart(2, "0")}:${m}`;
  const displayHour = h === 0 ? 12 : h > 12 ? h - 12 : h;
  const ampm = h >= 12 ? "PM" : "AM";
  return `${displayHour}:${m} ${ampm}`;
}

function nowMin(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function toMin(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function statusLabel(startTime: string, duration: number, use24Hour: boolean): string {
  const start = toMin(startTime);
  const now = nowMin();
  if (start > now) return formatTime(startTime, use24Hour);
  if (duration > 0 && start + duration > now) return "In Progress";
  return "Overdue";
}

// Read-only calendar events (imported, not the user's task calendar) are
// "done" once their time window has passed — they can't be completed manually.
function isCalendarEventDone(task: { imported?: boolean; isTaskCalendar?: boolean; isAllDay?: boolean; startTime: string | null; duration: number }): boolean {
  if (!task.imported || task.isTaskCalendar || task.isAllDay || !task.startTime) return false;
  return toMin(task.startTime) + task.duration <= nowMin();
}
