// Whether the vault's plugin can mark a task's line cancelled (the
// task_cancel message, Log as missed on a vault task).
//
// A plugin build that does not know a message type leaves it for a newer
// build. For this message that is the wrong outcome: the missed line would
// land, the task's own line would stay open, and the task would come back
// from the Recycle Bin, until the plugin was updated weeks later and
// cancelled a line the user had long since dealt with. So the app asks
// first. Every copy of the vault publishes its plugin version in its status
// row (utils/bridgeFleet.js), and any current copy may be the one that
// applies: all of them have to know the message.
import { deriveBridgeFleet } from '../utils/bridgeFleet.js';
import { readBridgeCopies } from '../utils/obsidianBridgeInbound.js';
import { cachedBridgePairingMeta } from '../utils/obsidianBridgeStream.js';

/** The first dayGLANCE Bridge build that applies task_cancel. */
export const LINE_CANCEL_MIN_PLUGIN = '1.2.0';

/** `version` >= `min`, by its numeric parts; a version that cannot be read is not. */
export function versionAtLeast(version, min) {
  const parts = (v) => (typeof v === 'string' && /^\d+(\.\d+)*/.test(v) ? v.match(/^\d+(\.\d+)*/)[0].split('.').map(Number) : null);
  const have = parts(version);
  const want = parts(min);
  if (!have || !want) return false;
  for (let i = 0; i < Math.max(have.length, want.length); i++) {
    const a = have[i] ?? 0;
    const b = want[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/** Every current copy of the vault runs a build that cancels lines, and there is one. */
export function fleetCancelsLines(fleet) {
  const current = fleet?.current || [];
  return current.length > 0 && current.every((copy) => versionAtLeast(copy.pluginVersion, LINE_CANCEL_MIN_PLUGIN));
}

/** The live answer, from the status rows this device has seen. */
export function pluginCancelsLines() {
  return fleetCancelsLines(deriveBridgeFleet(readBridgeCopies(), cachedBridgePairingMeta()));
}
