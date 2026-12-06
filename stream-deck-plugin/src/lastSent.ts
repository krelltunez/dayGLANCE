// From thingGLANCE's and lastGLANCE's stream-deck-plugin (src/lastSent.ts): keep a fix in step.
// What each key and dial was last sent, by its context id, so that a redraw
// which would send the same picture sends nothing. Every key is redrawn on each
// state from the app and on a tick, and most of those redraws change nothing:
// sent anyway, each one is a write over USB to the device. Kept apart from
// deck.ts so it can be tested without the SDK.
export class LastSent {
  private readonly last = new Map<string, string>();

  /** Whether `value` differs from what `id` was last sent. When it does, it is recorded as sent. */
  isNew(id: string, value: string): boolean {
    if (this.last.get(id) === value) return false;
    this.last.set(id, value);
    return true;
  }

  /** Forget what `id` was sent, so its next draw is sent whatever it is (it appeared, or a send failed). */
  forget(id: string): void {
    this.last.delete(id);
  }

  /** Forget every key: a device came or went, and what it shows is no longer known. */
  clear(): void {
    this.last.clear();
  }
}
