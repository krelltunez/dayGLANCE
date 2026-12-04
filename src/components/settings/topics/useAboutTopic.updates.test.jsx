import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// What Settings › About shows about updates, by build: the in-app updater
// where the desktop build has one, the notice that links to the release
// everywhere else and while the updater's feed is not answering, and nothing
// in the Mac App Store build.
let ctx = {};
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, vars) => (vars ? `${key}(${Object.values(vars).join(',')})` : key), i18n: { resolvedLanguage: 'en' } }),
}));
vi.mock('../../../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => ctx }));
vi.mock('../../../context/SyncContext.jsx', () => ({ useSyncCtx: () => ({ setShowStorageBreakdown: vi.fn() }) }));
vi.mock('../../../utils/storage.js', () => ({ getStorageUsage: () => ({ totalBytes: 0 }), formatBytes: (n) => `${n} B` }));
const { default: useAboutTopic } = await import('./useAboutTopic.jsx');

const snapshot = (over = {}) => ({
  supported: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null, checkFailed: false,
  autoDownload: true, currentVersion: '5.18.1', releaseUrl: 'https://example.test/r', ...over,
});
const updater = (snap) => ({ supported: true, snapshot: snap, check: vi.fn(), download: vi.fn(), install: vi.fn(), setAutoDownload: vi.fn() });

let section;
function Probe() {
  section = useAboutTopic().about;
  return section.node;
}
const render = (over) => {
  ctx = {
    updateInfo: null, setUpdateInfo: vi.fn(), setUpdateDismissedVersion: vi.fn(), updateDismissedVersion: null,
    darkMode: false, textPrimary: '', textSecondary: '', borderClass: '', use24HourClock: false,
    gettingStartedDismissed: false, setGettingStartedDismissed: vi.fn(), setShowSettings: vi.fn(),
    desktopUpdater: { supported: false, snapshot: null },
    ...over,
  };
  return renderToStaticMarkup(<Probe />);
};

const savedWindow = globalThis.window;
beforeEach(() => { globalThis.window = {}; });
afterEach(() => { globalThis.window = savedWindow; });

const fromRelease = { updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'https://example.test/release', source: 'release' };
const fromUpdater = { updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'https://example.test/r', source: 'updater' };

describe('Settings › About: updates', () => {
  it('web, Docker, an unpacked Linux build: the notice that links to the release, and the red mark', () => {
    const html = render({ updateInfo: fromRelease });
    expect(html).toContain('data-release-notice');
    expect(html).toContain('href="https://example.test/release"');
    expect(html).not.toContain('data-desktop-update');
    expect(section.attention).toBe('red');
  });

  it('a notice from before `source` existed still shows', () => {
    const { source: _source, ...legacy } = fromRelease;
    expect(render({ updateInfo: legacy })).toContain('data-release-notice');
  });

  it('nothing to say: no notice, no mark', () => {
    const html = render();
    expect(html).not.toContain('data-release-notice');
    expect(section.attention).toBeNull();
  });

  it('a self-updating desktop build: the updater, and not the release notice', () => {
    const html = render({ updateInfo: fromUpdater, desktopUpdater: updater(snapshot({ phase: 'ready', version: '5.19.0' })) });
    expect(html).toContain('data-desktop-update="ready"');
    expect(html).toContain('data-desktop-update-restart');
    expect(html).not.toContain('data-release-notice');
    expect(section.attention).toBe('red');
  });

  it('a self-updating build with nothing waiting still shows the check and the switch', () => {
    const html = render({ desktopUpdater: updater(snapshot({ phase: 'current', checkedAt: 1 })) });
    expect(html).toContain('data-desktop-update-check');
    expect(html).toContain('data-settings-card="autoDownloadUpdates"');
    expect(section.attention).toBeNull();
  });

  it('its feed not answering: the release notice appears beside the updater', () => {
    const html = render({ updateInfo: fromRelease, desktopUpdater: updater(snapshot({ checkFailed: true })) });
    expect(html).toContain('data-desktop-update="idle"');
    expect(html).toContain('data-release-notice');
  });

  it('the Mac App Store build: neither, even if something set updateInfo', () => {
    globalThis.window.electronAPI = { isElectron: true, isMAS: true };
    const html = render({ updateInfo: fromRelease });
    expect(html).not.toContain('data-release-notice');
    expect(html).not.toContain('data-desktop-update');
    expect(section.attention).toBeNull();
  });
});
