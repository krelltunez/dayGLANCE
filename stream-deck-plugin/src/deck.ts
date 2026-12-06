// Everything the actions put on a key or a dial goes through here, for two
// reasons.
//
// A key is sent only what changed. Every action redraws all its keys on each
// state from the app (several a second while a timer runs) and on its own
// timers, and most of those redraws are the picture the key already shows;
// sent anyway, each one is a write over USB to the device.
//
// While dayGLANCE Desktop is not running, every key and dial says so, whatever
// its action draws. The actions keep the last state they had and their timers
// (the HyperGlance pulse, Quick Glance's rotation, the minute countdowns) keep
// drawing from it; here those draws become the offline picture, which is
// already shown, so nothing is sent.
//
// No SDK import, so the rules can be tested on their own: plugin.ts wires it to
// Stream Deck and to the app's connection.
import { LastSent } from "./lastSent";
import { renderKey, renderStrip } from "./render";

/** A key or a dial, as far as drawing goes: Stream Deck's KeyAction and DialAction both fit. */
export interface Drawable {
  readonly id: string;
  setImage(image?: string): Promise<void>;
}
export interface TitledDrawable extends Drawable {
  setTitle(title?: string): Promise<void>;
}
export interface StripDrawable extends Drawable {
  setFeedback(feedback: { canvas: string }): Promise<void>;
}

const OFFLINE = { value: "dayGLANCE", sub: "not running", dim: true };
const CHANNELS = ["image", "title", "strip"] as const;
type Channel = (typeof CHANNELS)[number];

const sent = new LastSent();
let live = false;

/** Whether dayGLANCE Desktop is connected and has sent a state. */
export function isLive(): boolean {
  return live;
}

/** Record whether the app is live. Answers whether that changed. Set it before
 * the state that made it live reaches the actions, so they draw that state. */
export function setLive(next: boolean): boolean {
  if (live === next) return false;
  live = next;
  return true;
}

async function put(act: Drawable, channel: Channel, value: string, push: () => Promise<void>): Promise<void> {
  const key = `${act.id}\u0000${channel}`;
  if (!sent.isNew(key, value)) return;
  try {
    await push();
  } catch (err) {
    // Not known to have arrived: the next draw sends it again.
    sent.forget(key);
    throw err;
  }
}

/** A key's image (on a dial, its icon). */
export function setImage(act: Drawable, image: string): Promise<void> {
  const shown = live ? image : renderKey(OFFLINE);
  return put(act, "image", shown, () => act.setImage(shown));
}

/** A key's title. */
export function setTitle(act: TitledDrawable, title: string): Promise<void> {
  const shown = live ? title : "";
  return put(act, "title", shown, () => act.setTitle(shown));
}

/** A dial's touch strip. */
export function setStrip(act: StripDrawable, canvas: string): Promise<void> {
  const shown = live ? canvas : renderStrip(OFFLINE);
  return put(act, "strip", shown, () => act.setFeedback({ canvas: shown }));
}

/** Show that the app is not running on a key or a dial, which has no state to draw from. */
export async function drawOffline(act: Drawable, dial: boolean): Promise<void> {
  if (live) return;
  await setImage(act, "");
  if (dial) await setStrip(act as StripDrawable, "");
  else await setTitle(act as TitledDrawable, "");
}

/** Forget what a key was sent: it appeared (a page or profile switched to it)
 * and shows the manifest's image until it is drawn. */
export function forget(id: string): void {
  for (const channel of CHANNELS) sent.forget(`${id}\u0000${channel}`);
}

/** Forget every key: a device came or went, and what it shows is no longer known. */
export function forgetAll(): void {
  sent.clear();
}
