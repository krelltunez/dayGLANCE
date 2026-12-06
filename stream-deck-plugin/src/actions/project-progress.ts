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
import { DayGlanceState, onState } from "../client";
import { renderProjectKey, renderProjectStrip } from "../render";
import { setImage, setStrip, setTitle } from "../deck";

@action({ UUID: "com.dayglance.streamdeck.project-progress" })
export class ProjectProgressAction extends SingletonAction {
  private unsubscribe: (() => void) | null = null;
  private lastState: DayGlanceState | null = null;
  private visibleCount = 0;
  // 0 = overview, 1..N = project at index (viewIndex - 1)
  private viewIndex = 0;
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
        const count = s.projects?.length ?? 0;
        if (this.viewIndex > count) this.viewIndex = 0;
        this.renderAll(s).catch(e => console.error("[dayGLANCE] project-progress render:", e));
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
    await this.cycleView(ev.payload.ticks);
  }

  override async onDialUp(_ev: DialUpEvent): Promise<void> {
    // No action for projects from the deck yet
  }

  override async onKeyDown(_ev: KeyDownEvent): Promise<void> {
    this.keyLongPressTimer = setTimeout(async () => {
      this.keyLongPressTimer = null;
      // No long-press action for projects yet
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
    if (ev.payload.hold) return;
    const delta = ev.payload.tapPos[0] < 100 ? -1 : 1;
    await this.cycleView(delta);
  }

  private async cycleView(delta: number): Promise<void> {
    if (!this.lastState) return;
    const count = this.lastState.projects?.length ?? 0;
    if (count === 0) return;
    const total = count + 1;
    this.viewIndex = ((this.viewIndex + delta) % total + total) % total;
    await this.renderAll(this.lastState);
  }

  private async renderAll(state: DayGlanceState): Promise<void> {
    for (const act of this.actions) {
      await this.renderOne(act, state);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async renderOne(act: any, state: DayGlanceState): Promise<void> {
    const isEncoder = this.encoderRefs.has(act);
    const projects = sortProjects(state.projects ?? []);

    let keyImg: string;
    let stripImg: string;

    if (this.viewIndex === 0 || projects.length === 0) {
      const avgProgress = projects.length > 0
        ? Math.round(projects.reduce((s, p) => s + p.progress, 0) / projects.length)
        : 0;
      const tasksDone = projects.reduce((s, p) => s + (p.tasksDone ?? 0), 0);
      const tasksTotal = projects.reduce((s, p) => s + (p.tasksTotal ?? 0), 0);
      const opts = { title: "", progress: 0, colorHex: "#f97316", overview: true, projectCount: projects.length, avgProgress, tasksDone, tasksTotal };
      keyImg = renderProjectKey(opts);
      stripImg = renderProjectStrip(opts);
    } else {
      const project = projects[this.viewIndex - 1];
      const opts = {
        title: project.title, progress: project.progress, colorHex: project.colorHex,
        goalTitle: project.goalTitle,
        tasksDone: project.tasksDone, tasksTotal: project.tasksTotal,
      };
      keyImg = renderProjectKey(opts);
      stripImg = renderProjectStrip(opts);
    }

    await setImage(act, keyImg);
    if (isEncoder) {
      await setStrip(act, stripImg);
    } else {
      await setTitle(act, "");
    }
  }
}

// Sort by parent goal's days-until-target asc (soonest first); projects with
// no parent or whose parent has no target sink to the bottom, ordered by
// progress desc so unstarted ones come last.
function sortProjects<T extends { goalDaysLeft: number | null; progress: number }>(projects: T[]): T[] {
  return [...projects].sort((a, b) => {
    if (a.goalDaysLeft !== null && b.goalDaysLeft !== null) return a.goalDaysLeft - b.goalDaysLeft;
    if (a.goalDaysLeft !== null) return -1;
    if (b.goalDaysLeft !== null) return 1;
    return b.progress - a.progress;
  });
}
