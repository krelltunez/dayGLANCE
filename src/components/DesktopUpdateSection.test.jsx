import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';

// Settings › About in a desktop build that updates itself: the notice for
// each state of the updater, the manual check, and the automatic-download
// switch.
let ctx = {};
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, vars) => (vars ? `${key}(${Object.values(vars).join(',')})` : key),
    i18n: { resolvedLanguage: 'en' },
  }),
}));
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => ctx }));
const { default: DesktopUpdateSection, updateSectionView } = await import('./DesktopUpdateSection.jsx');

const snapshot = (over = {}) => ({
  supported: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null, checkFailed: false,
  autoDownload: true, currentVersion: '5.18.1', releaseUrl: 'https://example.test/r', ...over,
});

function setCtx(snap, over = {}) {
  ctx = {
    desktopUpdater: {
      supported: true, snapshot: snap,
      check: vi.fn(), download: vi.fn(), install: vi.fn(), setAutoDownload: vi.fn(),
    },
    darkMode: false, textPrimary: '', textSecondary: '', borderClass: '', use24HourClock: false,
    updateDismissedVersion: null, setUpdateDismissedVersion: vi.fn(),
    ...over,
  };
  return ctx;
}
const html = (snap, over) => { setCtx(snap, over); return renderToStaticMarkup(<DesktopUpdateSection />); };

const store = new Map();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
});
afterEach(() => { delete globalThis.localStorage; });

describe('which parts of the section a snapshot shows', () => {
  it('a notice for a state that says or asks something, nothing while idle or current', () => {
    expect(updateSectionView(snapshot({ phase: 'available', version: '5.19.0' }), null)).toMatchObject({ notice: 'available', dismissible: true, busy: false });
    expect(updateSectionView(snapshot({ phase: 'downloading', version: '5.19.0' }), null)).toMatchObject({ notice: 'downloading', dismissible: false, busy: true });
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0' }), null)).toMatchObject({ notice: 'ready', dismissible: true });
    expect(updateSectionView(snapshot({ phase: 'error', version: '5.19.0' }), null)).toMatchObject({ notice: 'error', dismissible: false });
    expect(updateSectionView(snapshot({ phase: 'idle' }), null)).toMatchObject({ notice: null, status: null });
    expect(updateSectionView(snapshot({ phase: 'current' }), null)).toMatchObject({ notice: null, status: 'current' });
    expect(updateSectionView(snapshot({ phase: 'checking' }), null)).toMatchObject({ notice: null, status: 'checking', busy: true });
  });
  it('an install the package manager is running is shown, dismissed or not, and nothing else can be started', () => {
    const installing = snapshot({ phase: 'installing', version: '5.19.0', installsOnQuit: false });
    expect(updateSectionView(installing, null)).toMatchObject({ notice: 'installing', dismissible: false, busy: true });
    expect(updateSectionView(installing, '5.19.0')).toMatchObject({ notice: 'installing', busy: true });
  });
  it('a dismissed .deb update does not claim to install on quit: it waits', () => {
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0', installsOnQuit: false }), '5.19.0'))
      .toMatchObject({ notice: null, status: 'ready' });
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0', installsOnQuit: true }), '5.19.0'))
      .toMatchObject({ notice: null, status: 'installsOnQuit' });
  });
  it('a dismissed version drops to the status line, and only that version', () => {
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0' }), '5.19.0')).toMatchObject({ notice: null, status: 'installsOnQuit' });
    expect(updateSectionView(snapshot({ phase: 'available', version: '5.19.0' }), '5.19.0')).toMatchObject({ notice: null, status: 'available' });
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.20.0' }), '5.19.0')).toMatchObject({ notice: 'ready', status: null });
  });
  it('a download or a failure is shown even for a dismissed version', () => {
    expect(updateSectionView(snapshot({ phase: 'downloading', version: '5.19.0' }), '5.19.0').notice).toBe('downloading');
    expect(updateSectionView(snapshot({ phase: 'error', version: '5.19.0' }), '5.19.0').notice).toBe('error');
  });
});

describe('DesktopUpdateSection', () => {
  it('renders nothing where the build does not update itself, or before the first answer', () => {
    setCtx(snapshot());
    ctx.desktopUpdater.supported = false;
    expect(renderToStaticMarkup(<DesktopUpdateSection />)).toBe('');
    ctx.desktopUpdater.supported = null;
    expect(renderToStaticMarkup(<DesktopUpdateSection />)).toBe('');
    ctx = { desktopUpdater: { supported: true, snapshot: null } };
    expect(renderToStaticMarkup(<DesktopUpdateSection />)).toBe('');
    ctx = {};
    expect(renderToStaticMarkup(<DesktopUpdateSection />)).toBe('');
  });

  it('idle: the check button and the switch, no notice', () => {
    const out = html(snapshot());
    expect(out).toContain('data-desktop-update-check');
    expect(out).toContain('data-settings-card="autoDownloadUpdates"');
    expect(out).toContain('aria-checked="true"');
    expect(out).not.toContain('data-desktop-update-notice');
  });

  it('available: the version, the running version, a download button and the release link', () => {
    const out = html(snapshot({ phase: 'available', version: '5.19.0' }));
    expect(out).toContain('data-desktop-update-notice="available"');
    expect(out).toContain('settings.updateAvailable(5.19.0)');
    expect(out).toContain('settings.updateCurrentVersion(5.18.1)');
    expect(out).toContain('data-desktop-update-download');
    expect(out).toContain('href="https://example.test/r"');
    expect(out).toContain('data-desktop-update-dismiss');
  });

  it('downloading: progress, the check button disabled, nothing to dismiss', () => {
    const out = html(snapshot({ phase: 'downloading', version: '5.19.0', percent: 42 }));
    expect(out).toContain('settings.updateDownloading(5.19.0,42)');
    expect(out).toMatch(/role="progressbar"[^>]*aria-valuenow="42"/);
    expect(out).toContain('width:42%');
    expect(out).toMatch(/data-desktop-update-check="true"[^>]*disabled/);
    expect(out).not.toContain('data-desktop-update-dismiss');
  });

  it('ready: a restart button, and that it installs on quit anyway', () => {
    const out = html(snapshot({ phase: 'ready', version: '5.19.0' }));
    expect(out).toContain('settings.updateReady(5.19.0)');
    expect(out).toContain('settings.updateReadyHint');
    expect(out).toContain('data-desktop-update-restart');
  });

  it('ready, where restarting installs it for itself: no word of a password, no failure line', () => {
    const out = html(snapshot({ phase: 'ready', version: '5.19.0', installsOnQuit: true }));
    expect(out).not.toContain('settings.updateReadyHintPackage');
    expect(out).not.toContain('data-desktop-update-install-failed');
    expect(out).toContain('settings.updateAutoDownloadHint');
    expect(out).not.toContain('settings.updateAutoDownloadHintPackage');
  });

  it('installing, where restarting installs it for itself (macOS): that it restarts when ready, no word of a password', () => {
    const out = html(snapshot({ phase: 'installing', version: '5.19.0', installsOnQuit: true }));
    expect(out).toContain('settings.updateInstalling(5.19.0)');
    expect(out).toContain('settings.updateInstallingHintRestart');
    expect(out).not.toMatch(/settings\.updateInstallingHint</);
    expect(out).not.toContain('data-desktop-update-restart');
  });

  it('a failed restart (macOS): the reason and the release page, no word of a .deb', () => {
    const out = html(snapshot({ phase: 'ready', version: '5.19.0', installsOnQuit: true, error: 'Code signature did not pass validation' }));
    expect(out).toContain('settings.updateInstallFailedRestart');
    expect(out).not.toMatch(/settings\.updateInstallFailed</);
    expect(out).toMatch(/data-desktop-update-error="true">Code signature did not pass validation</);
    expect(out).toContain('data-desktop-update-restart');
  });

  describe('a .deb, which the system installs behind its password prompt', () => {
    const deb = (over) => snapshot({ version: '5.19.0', installsOnQuit: false, ...over });

    it('ready: says the system will ask for a password, and never that it installs on quit', () => {
      const out = html(deb({ phase: 'ready' }));
      expect(out).toContain('settings.updateReadyHintPackage');
      expect(out).not.toMatch(/settings\.updateReadyHint</);
      expect(out).toContain('data-desktop-update-restart');
      expect(out).toContain('settings.updateAutoDownloadHintPackage');
      expect(out).not.toMatch(/settings\.updateAutoDownloadHint</);
    });

    it('installing: says to enter the password, with nothing to press', () => {
      const out = html(deb({ phase: 'installing' }));
      expect(out).toContain('data-desktop-update-notice="installing"');
      expect(out).toContain('settings.updateInstalling(5.19.0)');
      expect(out).toContain('settings.updateInstallingHint');
      expect(out).not.toContain('data-desktop-update-restart');
      expect(out).not.toContain('data-desktop-update-dismiss');
      expect(out).toMatch(/data-desktop-update-check="true"[^>]*disabled/);
    });

    it('a failed install: still ready to try again, with apt’s reason and the release page', () => {
      const out = html(deb({ phase: 'ready', error: 'E: Could not get lock /var/lib/dpkg/lock-frontend' }));
      expect(out).toContain('data-desktop-update-notice="ready"');
      expect(out).toContain('settings.updateInstallFailed');
      expect(out).toMatch(/data-desktop-update-error="true">E: Could not get lock \/var\/lib\/dpkg\/lock-frontend</);
      expect(out).toContain('data-desktop-update-restart');
      expect(out).toContain('href="https://example.test/r"');
    });

    it('dismissed: one quiet line that it is ready, not that it installs on quit', () => {
      const out = html(deb({ phase: 'ready' }), { updateDismissedVersion: '5.19.0' });
      expect(out).not.toContain('data-desktop-update-notice');
      expect(out).toContain('settings.updateReady(5.19.0)');
      expect(out).not.toContain('settings.updateInstallsOnQuit');
    });
  });

  it('error: the failure, its one line, a retry and the release page', () => {
    const out = html(snapshot({ phase: 'error', version: '5.19.0', error: 'sha512 checksum mismatch' }));
    expect(out).toContain('settings.updateFailed');
    expect(out).toMatch(/data-desktop-update-error="true">sha512 checksum mismatch</);
    expect(out).toContain('data-desktop-update-retry');
    expect(out).toContain('href="https://example.test/r"');
  });

  it('up to date: says so, with when it last checked', () => {
    const out = html(snapshot({ phase: 'current', checkedAt: Date.UTC(2026, 11, 4, 12, 0) }));
    expect(out).toContain('settings.updateUpToDate');
    expect(out).toContain('settings.updateLastChecked(');
    expect(out).toContain('2026');
  });

  it('a dismissed ready version is one quiet line, and the switch shows off when it is off', () => {
    const out = html(snapshot({ phase: 'ready', version: '5.19.0', autoDownload: false }), { updateDismissedVersion: '5.19.0' });
    expect(out).not.toContain('data-desktop-update-notice');
    expect(out).toContain('settings.updateInstallsOnQuit(5.19.0)');
    expect(out).toContain('aria-checked="false"');
  });

  describe('what the buttons do', () => {
    let root;
    const mount = async (snap, over) => {
      setCtx(snap, over);
      await act(async () => { root = create(<DesktopUpdateSection />); });
    };
    const click = async (attr) => {
      const node = root.root.find((n) => typeof n.type === 'string' && n.props[attr] !== undefined);
      await act(async () => { node.props.onClick(); });
    };
    afterEach(async () => { await act(async () => { root?.unmount(); }); root = null; });

    it('Download asks for the download', async () => {
      await mount(snapshot({ phase: 'available', version: '5.19.0' }));
      await click('data-desktop-update-download');
      expect(ctx.desktopUpdater.download).toHaveBeenCalledTimes(1);
    });

    it('Restart asks for the install', async () => {
      await mount(snapshot({ phase: 'ready', version: '5.19.0' }));
      await click('data-desktop-update-restart');
      expect(ctx.desktopUpdater.install).toHaveBeenCalledTimes(1);
    });

    it('Dismiss remembers the version, here and across launches', async () => {
      await mount(snapshot({ phase: 'ready', version: '5.19.0' }));
      await click('data-desktop-update-dismiss');
      expect(ctx.setUpdateDismissedVersion).toHaveBeenCalledWith('5.19.0');
      expect(store.get('dayglance-update-dismissed')).toBe('5.19.0');
    });

    it('Check for updates forgets a dismissal, so what it finds is shown', async () => {
      store.set('dayglance-update-dismissed', '5.19.0');
      await mount(snapshot({ phase: 'available', version: '5.19.0' }), { updateDismissedVersion: '5.19.0' });
      await click('data-desktop-update-check');
      expect(store.has('dayglance-update-dismissed')).toBe(false);
      expect(ctx.setUpdateDismissedVersion).toHaveBeenCalledWith(null);
      expect(ctx.desktopUpdater.check).toHaveBeenCalledTimes(1);
    });

    it('Try again downloads a known version, and checks when none is known', async () => {
      await mount(snapshot({ phase: 'error', version: '5.19.0', error: 'x' }));
      await click('data-desktop-update-retry');
      expect(ctx.desktopUpdater.download).toHaveBeenCalledTimes(1);
      expect(ctx.desktopUpdater.check).not.toHaveBeenCalled();
      await act(async () => { root.unmount(); });
      await mount(snapshot({ phase: 'error', version: null, error: 'x' }));
      await click('data-desktop-update-retry');
      expect(ctx.desktopUpdater.check).toHaveBeenCalledTimes(1);
    });

    it('the switch sets automatic downloads', async () => {
      await mount(snapshot({ autoDownload: true }));
      await click('data-settings-card-switch');
      expect(ctx.desktopUpdater.setAutoDownload).toHaveBeenCalledWith(false);
    });
  });
});
