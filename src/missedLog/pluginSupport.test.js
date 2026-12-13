import { describe, it, expect } from 'vitest';
import { versionAtLeast, fleetCancelsLines, LINE_CANCEL_MIN_PLUGIN } from './pluginSupport.js';

// The app asks the vault's plugin to cancel a line only when every current
// copy of the vault runs a build that knows the message: an older build
// leaves it for a newer one, and the task's line would stay open.

describe('versionAtLeast', () => {
  it('compares by numeric parts, not as text', () => {
    expect(versionAtLeast('1.2.0', '1.2.0')).toBe(true);
    expect(versionAtLeast('1.10.0', '1.2.0')).toBe(true);
    expect(versionAtLeast('2.0', '1.2.0')).toBe(true);
    expect(versionAtLeast('1.2', '1.2.0')).toBe(true);
    expect(versionAtLeast('1.1.9', '1.2.0')).toBe(false);
    expect(versionAtLeast('1.2.0-beta.1', '1.2.0')).toBe(true);
  });

  it('a version that cannot be read is not new enough', () => {
    for (const version of [null, undefined, '', 'next', 12]) expect(versionAtLeast(version, '1.2.0')).toBe(false);
  });
});

describe('fleetCancelsLines', () => {
  const copy = (pluginVersion) => ({ deviceId: pluginVersion ?? 'old', pluginVersion });

  it('every current copy has to know the message, and there has to be one', () => {
    expect(fleetCancelsLines({ current: [copy(LINE_CANCEL_MIN_PLUGIN)] })).toBe(true);
    expect(fleetCancelsLines({ current: [copy('1.2.0'), copy('1.3.1')] })).toBe(true);
    expect(fleetCancelsLines({ current: [copy('1.2.0'), copy('1.1.2')] })).toBe(false);
    // A build from before copies named their version.
    expect(fleetCancelsLines({ current: [copy(null)] })).toBe(false);
    // No copy seen yet: nothing says the message would be read.
    expect(fleetCancelsLines({ current: [] })).toBe(false);
    expect(fleetCancelsLines(null)).toBe(false);
  });

  it('a copy that is behind on the pairing does not apply, so its build is not asked', () => {
    expect(fleetCancelsLines({ current: [copy('1.2.0')], behind: [copy('1.0.0')] })).toBe(true);
  });
});
