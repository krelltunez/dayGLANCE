import { afterEach, describe, expect, it, vi } from 'vitest';
import { calendarAccessMissing, electronCalendarAuthStatus, electronOpenCalendarPrivacySettings } from './nativeCalendar.js';

// #2607: on the Mac, an empty device calendar list with no reason given. These
// decide when Settings says that macOS has not given dayGLANCE access.

afterEach(() => vi.unstubAllGlobals());

describe('calendarAccessMissing', () => {
  it('is true when macOS refused, restricts, or allows adding events only', () => {
    expect(calendarAccessMissing('denied')).toBe(true);
    expect(calendarAccessMissing('restricted')).toBe(true);
    expect(calendarAccessMissing('writeOnly')).toBe(true);
  });

  it('is false when access is granted, not asked yet, or not known', () => {
    for (const status of ['fullAccess', 'authorized', 'notDetermined', 'unavailable', 'unknown', null, undefined]) {
      expect(calendarAccessMissing(status)).toBe(false);
    }
  });
});

describe('electronCalendarAuthStatus', () => {
  it('returns what the main process reports', async () => {
    vi.stubGlobal('window', { electronAPI: { getCalendarAuthStatus: async () => ({ status: 'denied' }) } });
    expect(await electronCalendarAuthStatus()).toBe('denied');
  });

  it('is unknown without the bridge, on a failure, or for an odd answer', async () => {
    vi.stubGlobal('window', {});
    expect(await electronCalendarAuthStatus()).toBe('unknown');
    vi.stubGlobal('window', { electronAPI: { getCalendarAuthStatus: async () => { throw new Error('ipc'); } } });
    expect(await electronCalendarAuthStatus()).toBe('unknown');
    vi.stubGlobal('window', { electronAPI: { getCalendarAuthStatus: async () => null } });
    expect(await electronCalendarAuthStatus()).toBe('unknown');
  });
});

describe('electronOpenCalendarPrivacySettings', () => {
  it('asks the main process to open the settings, and is false without the bridge', async () => {
    const open = vi.fn(async () => true);
    vi.stubGlobal('window', { electronAPI: { openCalendarPrivacySettings: open } });
    expect(await electronOpenCalendarPrivacySettings()).toBe(true);
    expect(open).toHaveBeenCalledOnce();
    vi.stubGlobal('window', {});
    expect(await electronOpenCalendarPrivacySettings()).toBe(false);
  });
});
