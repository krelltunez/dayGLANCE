import streamDeck, { type Action } from "@elgato/streamdeck";
import type { JsonObject } from "@elgato/utils";

import { getSessionToken, onLive, onToken } from "./client";
import { drawOffline, forget, forgetAll, setLive } from "./deck";
import { AgendaAction } from "./actions/agenda";
import { FocusAction } from "./actions/focus-mode";
import { GoalProgressAction } from "./actions/goal-progress";
import { ProjectProgressAction } from "./actions/project-progress";
import { HabitAction } from "./actions/habit";
import { TomorrowAction } from "./actions/tomorrow";
import { UpNextAction } from "./actions/up-next";
import { QuickGlanceAction } from "./actions/quick-glance";
import { RoutineAction } from "./actions/routine";
import { HyperGlanceAction } from "./actions/hyperglance";

// SDK v2 dispatches action events via unawaited async callbacks — any throw becomes
// an unhandled rejection. Without this handler Node 15+ terminates the process.
process.on("unhandledRejection", (reason) => {
  console.error("[dayGLANCE] unhandledRejection:", reason);
});

// ── Drawing (deck.ts) ──────────────────────────────────────────────────────
// Registered before the actions: Stream Deck calls listeners in the order they
// were added, and a key that appears must be forgotten before its action draws
// it, or the draw is taken for the picture it already shows and not sent.
function offline(action: Action<JsonObject>): void {
  const drawn = action.isDial() ? drawOffline(action, true) : action.isKey() ? drawOffline(action, false) : null;
  drawn?.catch((e) => console.error("[dayGLANCE] offline render:", e));
}
streamDeck.actions.onWillAppear((ev) => {
  forget(ev.action.id);
  offline(ev.action);
});
streamDeck.actions.onWillDisappear((ev) => forget(ev.action.id));
// A device that is unplugged and plugged in again starts blank (or with the
// manifest's images): what was sent to it before is no longer on its keys.
streamDeck.devices.onDeviceDidConnect(() => forgetAll());
streamDeck.devices.onDeviceDidDisconnect(() => forgetAll());
// When the app goes away every visible key says so. When it comes back, the
// state that made it live redraws every action.
onLive((live) => {
  if (setLive(live) && !live) for (const action of streamDeck.actions) offline(action);
});

streamDeck.actions.registerAction(new AgendaAction());
streamDeck.actions.registerAction(new TomorrowAction());
streamDeck.actions.registerAction(new FocusAction());
streamDeck.actions.registerAction(new GoalProgressAction());
streamDeck.actions.registerAction(new ProjectProgressAction());
streamDeck.actions.registerAction(new HabitAction());
streamDeck.actions.registerAction(new UpNextAction());
streamDeck.actions.registerAction(new QuickGlanceAction());
streamDeck.actions.registerAction(new RoutineAction());
streamDeck.actions.registerAction(new HyperGlanceAction());

// ── Property-inspector token relay ─────────────────────────────────────────
// The property inspector connects to dayGLANCE Desktop's WebSocket directly and
// must authenticate with a session token (see electron/ws-server.ts). Only this
// Origin-less backend knows the token, so we relay it to the PI over Stream Deck's
// PI channel. sendToPropertyInspector is a no-op unless a PI is currently visible,
// so pushing on token arrival / PI request is safe.
function sendTokenToPI(token: string): void {
  streamDeck.ui.sendToPropertyInspector({ event: "dg-token", token }).catch(() => {
    // No PI visible, or it closed mid-send — harmless.
  });
}

// Push proactively whenever a (new) token is issued — covers the case where the
// PI is already open when Desktop starts or restarts.
onToken(sendTokenToPI);

// Respond to an explicit request from the PI (sent when it opens, before Desktop
// may have connected).
streamDeck.ui.onSendToPlugin((ev) => {
  const payload = ev.payload as { event?: string } | null;
  if (payload?.event === "dg-request-token") {
    const token = getSessionToken();
    if (token) sendTokenToPI(token);
  }
});

// Push once when a PI appears, in case the token is already known.
streamDeck.ui.onDidAppear(() => {
  const token = getSessionToken();
  if (token) sendTokenToPI(token);
});

streamDeck.connect().catch((err) => console.error("[dayGLANCE] streamDeck.connect failed:", err));
