import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import {
  CHECK_INTERVAL_MS, INITIAL_UPDATE_STATE, RELEASES_URL, RETRY_INTERVAL_MS, STAGE_WAIT_MS, createUpdateController, devFeedUrl, errorLine,
  nextCheckDelay, reduceUpdate, releaseUrlFor, updateMode,
  type DownloadedUpdate, type InstallResult, type PackageInstaller, type StagingUpdaterLike,
  type UpdateEvent, type UpdateSnapshot, type UpdateState, type UpdaterLike,
} from './appUpdaterController';

const base = { isPackaged: true, isMas: false, isWindowsStore: false, isAppImage: false, isDebInstall: false, devFeed: false };

describe('which builds update themselves', () => {
  it('the Windows installer and the macOS direct build do', () => {
    expect(updateMode({ ...base, platform: 'win32' })).toBe('auto');
    expect(updateMode({ ...base, platform: 'darwin' })).toBe('auto');
  });
  it('a store build never does: the store delivers its updates', () => {
    expect(updateMode({ ...base, platform: 'darwin', isMas: true })).toBe('none');
    expect(updateMode({ ...base, platform: 'win32', isWindowsStore: true })).toBe('none');
    expect(updateMode({ ...base, platform: 'darwin', isMas: true, isPackaged: false, devFeed: true })).toBe('none');
  });
  it('on Linux the AppImage replaces itself, and anything dpkg does not know keeps the notice', () => {
    expect(updateMode({ ...base, platform: 'linux', isAppImage: true })).toBe('auto');
    expect(updateMode({ ...base, platform: 'linux', isAppImage: false })).toBe('none');
  });
  it('an installed .deb is updated through the package manager', () => {
    expect(updateMode({ ...base, platform: 'linux', isDebInstall: true })).toBe('deb');
    // The AppImage is the file that is running, whatever else is installed.
    expect(updateMode({ ...base, platform: 'linux', isAppImage: true, isDebInstall: true })).toBe('auto');
    // dpkg owning something means nothing off Linux, or in a development run.
    expect(updateMode({ ...base, platform: 'win32', isDebInstall: true })).toBe('auto');
    expect(updateMode({ ...base, platform: 'linux', isPackaged: false, isDebInstall: true })).toBe('none');
  });
  it('an unpackaged run does only against a test feed', () => {
    expect(updateMode({ ...base, platform: 'win32', isPackaged: false })).toBe('none');
    expect(updateMode({ ...base, platform: 'linux', isPackaged: false, devFeed: true })).toBe('auto');
  });
});

describe('the development test feed', () => {
  it('is read from the environment in an unpackaged run', () => {
    expect(devFeedUrl(false, { DAYGLANCE_UPDATE_FEED: 'http://127.0.0.1:8123/feed' })).toBe('http://127.0.0.1:8123/feed');
    expect(devFeedUrl(false, { DAYGLANCE_UPDATE_FEED: 'http://localhost:8123' })).toBe('http://localhost:8123/');
  });
  it('is ignored in a packaged app, whatever the environment says', () => {
    expect(devFeedUrl(true, { DAYGLANCE_UPDATE_FEED: 'http://127.0.0.1:8123/feed' })).toBeNull();
  });
  it('is loopback only', () => {
    expect(devFeedUrl(false, { DAYGLANCE_UPDATE_FEED: 'https://example.com/feed' })).toBeNull();
    expect(devFeedUrl(false, { DAYGLANCE_UPDATE_FEED: 'file:///tmp/feed' })).toBeNull();
    expect(devFeedUrl(false, { DAYGLANCE_UPDATE_FEED: 'not a url' })).toBeNull();
    expect(devFeedUrl(false, {})).toBeNull();
  });
});

describe('the line of an error that is shown', () => {
  it('is the first non-empty line, without the stack', () => {
    expect(errorLine(new Error('net::ERR_INTERNET_DISCONNECTED\n    at foo (bar.js:1:1)'))).toBe('net::ERR_INTERNET_DISCONNECTED');
    expect(errorLine('\n\n  Cannot find latest.yml  \nXML: <feed>')).toBe('Cannot find latest.yml');
  });
  it('is bounded', () => {
    expect(errorLine('x'.repeat(5000)).length).toBe(200);
  });
  it('survives nothing at all', () => {
    expect(errorLine(undefined)).toBe('');
  });
});

const run = (events: UpdateEvent[], from: UpdateState = INITIAL_UPDATE_STATE) => events.reduce(reduceUpdate, from);

describe('the update state', () => {
  it('walks check, download, ready', () => {
    let s = run([{ type: 'checking', manual: false }]);
    expect(s.phase).toBe('checking');
    s = run([{ type: 'available', version: '5.19.0', at: 10 }, { type: 'download-started', manual: false }], s);
    expect(s).toMatchObject({ phase: 'downloading', version: '5.19.0', percent: 0, checkedAt: 10 });
    s = run([{ type: 'progress', percent: 41.6 }], s);
    expect(s.percent).toBe(42);
    s = run([{ type: 'downloaded', version: '5.19.0' }], s);
    expect(s).toMatchObject({ phase: 'ready', version: '5.19.0', percent: 100, error: null });
  });

  it('reports up to date', () => {
    const s = run([{ type: 'checking', manual: true }, { type: 'not-available', at: 7 }]);
    expect(s).toMatchObject({ phase: 'current', version: null, checkedAt: 7, manual: false });
  });

  it('keeps progress inside 0 to 100 and ignores it outside a download', () => {
    const downloading = run([{ type: 'available', version: '5.19.0', at: 1 }, { type: 'download-started', manual: false }]);
    expect(run([{ type: 'progress', percent: 140 }], downloading).percent).toBe(100);
    expect(run([{ type: 'progress', percent: -3 }], downloading).percent).toBe(0);
    expect(run([{ type: 'progress', percent: Number.NaN }], downloading).percent).toBe(0);
    expect(run([{ type: 'progress', percent: 50 }])).toBe(INITIAL_UPDATE_STATE);
  });

  describe('a downloaded update stays ready through the background checks', () => {
    const ready = run([
      { type: 'available', version: '5.19.0', at: 1 }, { type: 'download-started', manual: false },
      { type: 'downloaded', version: '5.19.0' },
    ]);
    it('a new check does not hide the restart', () => {
      expect(run([{ type: 'checking', manual: false }], ready).phase).toBe('ready');
      expect(run([{ type: 'checking', manual: true }], ready).phase).toBe('ready');
    });
    it('finding the same version again leaves it ready', () => {
      const s = run([{ type: 'available', version: '5.19.0', at: 99 }, { type: 'download-started', manual: false }], ready);
      expect(s).toMatchObject({ phase: 'ready', version: '5.19.0', checkedAt: 99 });
    });
    it('a failed check or an empty answer leaves it ready', () => {
      expect(run([{ type: 'error', message: 'offline' }], ready).phase).toBe('ready');
      expect(run([{ type: 'not-available', at: 5 }], ready)).toMatchObject({ phase: 'ready', version: '5.19.0' });
    });
    it('a newer version than the one downloaded starts over', () => {
      const s = run([{ type: 'available', version: '5.20.0', at: 50 }, { type: 'download-started', manual: false }], ready);
      expect(s).toMatchObject({ phase: 'downloading', version: '5.20.0', percent: 0 });
    });
  });

  describe('a failure', () => {
    it('of a check the app made on its own is not shown', () => {
      const s = run([{ type: 'checking', manual: false }, { type: 'error', message: 'net::ERR_INTERNET_DISCONNECTED' }]);
      expect(s).toMatchObject({ phase: 'idle', error: null });
    });
    it('of a check the user asked for is shown', () => {
      const s = run([{ type: 'checking', manual: true }, { type: 'error', message: 'net::ERR_INTERNET_DISCONNECTED\n at x' }]);
      expect(s).toMatchObject({ phase: 'error', error: 'net::ERR_INTERNET_DISCONNECTED', manual: false });
    });
    it('of a download the app started falls back to offering the update', () => {
      const s = run([
        { type: 'checking', manual: false }, { type: 'available', version: '5.19.0', at: 1 },
        { type: 'download-started', manual: false }, { type: 'progress', percent: 30 },
        { type: 'error', message: 'sha512 checksum mismatch' },
      ]);
      expect(s).toMatchObject({ phase: 'available', version: '5.19.0', percent: null, error: null });
    });
    it('of a download the user started is shown, with the version kept for a retry', () => {
      const s = run([
        { type: 'available', version: '5.19.0', at: 1 }, { type: 'download-started', manual: true },
        { type: 'error', message: 'sha512 checksum mismatch' },
      ]);
      expect(s).toMatchObject({ phase: 'error', version: '5.19.0', error: 'sha512 checksum mismatch' });
    });
    it('of a background re-check leaves an offered update on offer', () => {
      const offered = run([{ type: 'available', version: '5.19.0', at: 1 }]);
      expect(run([{ type: 'checking', manual: false }], offered)).toBe(offered);
      expect(run([{ type: 'error', message: 'offline' }], offered)).toBe(offered);
    });
  });
});

describe('a package manager’s install (a .deb)', () => {
  const ready = run([{ type: 'available', version: '5.19.0', at: 1 }, { type: 'downloaded', version: '5.19.0' }]);
  const installing = reduceUpdate(ready, { type: 'install-started' });

  it('starts only from a downloaded update', () => {
    expect(installing).toMatchObject({ phase: 'installing', version: '5.19.0', error: null });
    const offered = run([{ type: 'available', version: '5.19.0', at: 1 }]);
    expect(reduceUpdate(offered, { type: 'install-started' })).toBe(offered);
  });
  it('is moved by nothing but its own end', () => {
    const others: UpdateEvent[] = [
      { type: 'checking', manual: true }, { type: 'available', version: '5.20.0', at: 9 }, { type: 'not-available', at: 9 },
      { type: 'download-started', manual: true }, { type: 'progress', percent: 10 }, { type: 'downloaded', version: '5.20.0' },
      { type: 'error', message: 'offline' }, { type: 'install-started' },
    ];
    for (const event of others) expect(reduceUpdate(installing, event)).toBe(installing);
  });
  it('a dismissed password prompt goes back to ready and reports nothing', () => {
    expect(reduceUpdate(installing, { type: 'install-failed', message: null })).toMatchObject({ phase: 'ready', version: '5.19.0', error: null });
  });
  it('a failure goes back to ready with its reason: the download is still good', () => {
    const failed = reduceUpdate(installing, { type: 'install-failed', message: 'E: Could not get lock\n  at somewhere' });
    expect(failed).toMatchObject({ phase: 'ready', version: '5.19.0', error: 'E: Could not get lock' });
    // The next attempt starts clean.
    expect(reduceUpdate(failed, { type: 'install-started' })).toMatchObject({ phase: 'installing', error: null });
  });
  it('a failure with nothing installing or ready changes nothing', () => {
    expect(reduceUpdate(INITIAL_UPDATE_STATE, { type: 'install-failed', message: 'late' })).toBe(INITIAL_UPDATE_STATE);
  });
});

describe('the release link', () => {
  it('is the version’s own page, or the latest release when none is known', () => {
    expect(releaseUrlFor('5.19.0')).toBe(`${RELEASES_URL}/tag/v5.19.0`);
    expect(releaseUrlFor(null)).toBe(`${RELEASES_URL}/latest`);
  });
});

it('checks at the interval the release notice has always used, and sooner after a check that got no answer', () => {
  expect(CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1000);
  expect(nextCheckDelay({ checkFailed: false })).toBe(CHECK_INTERVAL_MS);
  expect(nextCheckDelay({ checkFailed: true })).toBe(RETRY_INTERVAL_MS);
  expect(RETRY_INTERVAL_MS).toBeLessThan(CHECK_INTERVAL_MS);
});

describe('whether the feed answered the last check', () => {
  it('a failed check says it did not, shown or not, and the next answer clears it', () => {
    const background = run([{ type: 'checking', manual: false }, { type: 'error', message: 'offline' }]);
    expect(background).toMatchObject({ phase: 'idle', checkFailed: true });
    const manual = run([{ type: 'checking', manual: true }, { type: 'error', message: 'offline' }]);
    expect(manual).toMatchObject({ phase: 'error', checkFailed: true });
    expect(run([{ type: 'checking', manual: false }, { type: 'not-available', at: 1 }], background).checkFailed).toBe(false);
    expect(run([{ type: 'checking', manual: true }, { type: 'available', version: '5.19.0', at: 1 }], manual).checkFailed).toBe(false);
  });
  it('a failed download does not: the feed answered, and the update is on offer', () => {
    const s = run([
      { type: 'checking', manual: false }, { type: 'available', version: '5.19.0', at: 1 },
      { type: 'download-started', manual: false }, { type: 'error', message: 'checksum' },
    ]);
    expect(s).toMatchObject({ phase: 'available', checkFailed: false });
    const shown = run([
      { type: 'available', version: '5.19.0', at: 1 }, { type: 'download-started', manual: true },
      { type: 'error', message: 'checksum' },
    ]);
    expect(shown).toMatchObject({ phase: 'error', checkFailed: false });
  });
});

/** electron-updater's autoUpdater, scripted: each check or download plays the next script. */
class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = true;
  autoInstallOnAppQuit = false;
  checks = 0;
  downloads = 0;
  installs: Array<[boolean | undefined, boolean | undefined]> = [];
  onCheck: () => void | Promise<void> = () => {};
  onDownload: () => void | Promise<void> = () => {};
  onInstall: () => void = () => {};
  /** What the last check handed back as its auto-started download, as the real one does. */
  autoDownloadResult: Promise<unknown> | null = null;
  async checkForUpdates() {
    this.checks += 1;
    this.autoDownloadResult = null;
    await this.onCheck();
    return { downloadPromise: this.autoDownloadResult };
  }
  async downloadUpdate() { this.downloads += 1; await this.onDownload(); return []; }
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean) { this.installs.push([isSilent, isForceRunAfter]); this.onInstall(); }

  /** What 'update-downloaded' carries: the feed's entries and where the file went. Null: no file reported. */
  downloadedFile: ((version: string) => string | null) = (version) => `/home/u/.cache/dayglance-updater/pending/dayglance_${version}_amd64.deb`;
  downloadedInfo(version: string) {
    const file = this.downloadedFile(version);
    return {
      version,
      files: [
        { url: `dayGLANCE-${version}-x86_64.AppImage`, sha512: 'appimage-sum', size: 1 },
        { url: `dayglance_${version}_amd64.deb`, sha512: 'deb-sum', size: 2 },
      ],
      ...(file ? { downloadedFile: file } : {}),
    };
  }

  /** A check that finds `version`, downloading it when autoDownload is on, as the real one does. */
  finds(version: string, download: 'ok' | 'fails' = 'ok') {
    this.onCheck = () => {
      this.emit('update-available', { version });
      if (!this.autoDownload) return;
      this.emit('download-progress', { percent: 50 });
      if (download === 'ok') {
        this.emit('update-downloaded', this.downloadedInfo(version));
        this.autoDownloadResult = Promise.resolve([]);
      } else {
        // The library emits 'error' AND rejects the promise it hands back,
        // which nothing inside it awaits.
        this.emit('error', new Error('sha512 checksum mismatch'));
        this.autoDownloadResult = Promise.reject(new Error('sha512 checksum mismatch'));
      }
    };
    this.onDownload = () => {
      this.emit('download-progress', { percent: 50 });
      if (download === 'ok') this.emit('update-downloaded', this.downloadedInfo(version));
      else { this.emit('error', new Error('sha512 checksum mismatch')); throw new Error('sha512 checksum mismatch'); }
    };
  }
  findsNothing() { this.onCheck = () => { this.emit('update-not-available', { version: '5.18.1' }); }; }
  /** A failed check emits 'error' and rejects, as electron-updater's does. */
  offline() {
    this.onCheck = () => {
      const err = new Error('net::ERR_INTERNET_DISCONNECTED');
      this.emit('error', err);
      throw err;
    };
  }
}

/** A package manager whose install ends when the test says so. */
class FakeInstaller implements PackageInstaller {
  calls: DownloadedUpdate[] = [];
  private finish: ((result: InstallResult) => void) | null = null;
  private fail: ((err: Error) => void) | null = null;
  install(update: DownloadedUpdate): Promise<InstallResult> {
    this.calls.push(update);
    return new Promise((resolve, reject) => { this.finish = resolve; this.fail = reject; });
  }
  async ends(result: InstallResult) { this.finish?.(result); await flush(); }
  async throws(err: Error) { this.fail?.(err); await flush(); }
}
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

/** Squirrel.Mac (Electron's autoUpdater), which stages what electron-updater downloaded. */
class FakeStager extends EventEmitter implements StagingUpdaterLike {
  checks = 0;
  checkForUpdates() { this.checks += 1; }
  staged() { this.emit('update-downloaded'); }
  fails(message: string) { this.emit('error', new Error(message)); }
}

/** A timer the test fires by hand. */
class FakeTimers {
  pending: Array<{ fn: () => void; ms: number; live: boolean }> = [];
  set = (fn: () => void, ms: number) => {
    const t = { fn, ms, live: true };
    this.pending.push(t);
    return () => { t.live = false; };
  };
  fireAll() { for (const t of this.pending.splice(0)) if (t.live) t.fn(); }
  get live() { return this.pending.filter((t) => t.live); }
}

function harness(opts: { updater?: FakeUpdater | null; autoDownload?: boolean; installer?: FakeInstaller; stager?: FakeStager; timers?: FakeTimers } = {}) {
  const updater = opts.updater === undefined ? new FakeUpdater() : opts.updater;
  const settings = { autoDownload: opts.autoDownload ?? true };
  const pushed: UpdateSnapshot[] = [];
  const logs: string[] = [];
  const relaunches: number[] = [];
  let clock = 1000;
  const controller = createUpdateController({
    updater,
    installer: opts.installer,
    stager: opts.stager,
    setTimer: opts.timers?.set,
    relaunch: () => { relaunches.push(clock); },
    currentVersion: '5.18.1',
    getAutoDownload: () => settings.autoDownload,
    setAutoDownload: (v) => { settings.autoDownload = v; },
    onChange: (s) => pushed.push(s),
    log: (m) => logs.push(m),
    now: () => (clock += 1),
  });
  return { updater, settings, pushed, logs, relaunches, controller };
}

describe('the update controller', () => {
  it('a build that does not update itself says so and does nothing', async () => {
    const h = harness({ updater: null });
    expect(h.controller.snapshot()).toMatchObject({ supported: false, phase: 'idle', currentVersion: '5.18.1' });
    await h.controller.check();
    await h.controller.backgroundCheck();
    await h.controller.download();
    expect(h.controller.install()).toBe(false);
    expect(h.pushed).toEqual([]);
  });

  it('configures the updater from the setting, and to install on quit', () => {
    expect(harness({ autoDownload: true }).updater!).toMatchObject({ autoDownload: true, autoInstallOnAppQuit: true });
    expect(harness({ autoDownload: false }).updater!).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: true });
  });

  it('auto-download on: a background check ends with a restart on offer, every step pushed to the page', async () => {
    const h = harness();
    h.updater!.finds('5.19.0');
    await h.controller.backgroundCheck();
    expect(h.pushed.map((s) => s.phase)).toEqual(['checking', 'available', 'downloading', 'downloading', 'ready']);
    expect(h.controller.snapshot()).toMatchObject({
      supported: true, phase: 'ready', version: '5.19.0', autoDownload: true,
      releaseUrl: `${RELEASES_URL}/tag/v5.19.0`,
    });
    expect(h.controller.snapshot()).not.toHaveProperty('manual');
    expect(h.controller.readyVersion()).toBe('5.19.0');
    expect(h.updater!.downloads).toBe(0);
  });

  it('auto-download off: the check only reports, and nothing is fetched until asked', async () => {
    const h = harness({ autoDownload: false });
    h.updater!.finds('5.19.0');
    await h.controller.backgroundCheck();
    expect(h.controller.snapshot()).toMatchObject({ phase: 'available', version: '5.19.0' });
    expect(h.updater!.downloads).toBe(0);
    expect(h.controller.readyVersion()).toBeNull();

    await h.controller.download();
    expect(h.updater!.downloads).toBe(1);
    expect(h.controller.snapshot().phase).toBe('ready');
  });

  it('a background check that fails is logged and not shown', async () => {
    const h = harness();
    h.updater!.offline();
    await h.controller.backgroundCheck();
    expect(h.controller.snapshot()).toMatchObject({ phase: 'idle', error: null, checkFailed: true });
    expect(h.logs.join('\n')).toContain('ERR_INTERNET_DISCONNECTED');
  });

  it('a check the user asked for shows its failure, and its retry can succeed', async () => {
    const h = harness();
    h.updater!.offline();
    expect(await h.controller.check()).toMatchObject({ phase: 'error', error: 'net::ERR_INTERNET_DISCONNECTED' });
    h.updater!.findsNothing();
    expect(await h.controller.check()).toMatchObject({ phase: 'current', error: null });
  });

  it('a background download that fails leaves the update on offer, and the user’s retry shows a second failure', async () => {
    const h = harness();
    h.updater!.finds('5.19.0', 'fails');
    // The rejected download the check hands back must not go unhandled in the
    // main process (seen against a real feed: Node reports it, and a later
    // Electron may end the process for it).
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      await h.controller.backgroundCheck();
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(unhandled).toEqual([]);
    expect(h.controller.snapshot()).toMatchObject({ phase: 'available', version: '5.19.0', error: null });

    expect(await h.controller.download()).toMatchObject({ phase: 'error', version: '5.19.0', error: 'sha512 checksum mismatch' });
    h.updater!.finds('5.19.0', 'ok');
    expect(await h.controller.download()).toMatchObject({ phase: 'ready', version: '5.19.0' });
  });

  it('runs one operation at a time', async () => {
    const h = harness();
    let release!: () => void;
    h.updater!.onCheck = () => new Promise<void>((resolve) => { release = resolve; });
    const first = h.controller.backgroundCheck();
    await h.controller.check();
    await h.controller.backgroundCheck();
    expect(h.updater!.checks).toBe(1);
    release();
    await first;
  });

  it('downloads only what a check has offered', async () => {
    const h = harness({ autoDownload: false });
    await h.controller.download();
    expect(h.updater!.downloads).toBe(0);
  });

  it('installs only when an update is ready: not silently, and reopening the app', async () => {
    const h = harness();
    expect(h.controller.install()).toBe(false);
    expect(h.updater!.installs).toEqual([]);
    h.updater!.finds('5.19.0');
    await h.controller.backgroundCheck();
    expect(h.controller.install()).toBe(true);
    expect(h.updater!.installs).toEqual([[false, true]]);
  });

  it('an install that throws is reported and the update stays ready', async () => {
    const h = harness();
    h.updater!.finds('5.19.0');
    await h.controller.backgroundCheck();
    h.updater!.onInstall = () => { throw new Error('installer is gone'); };
    expect(h.controller.install()).toBe(false);
    expect(h.logs.join('\n')).toContain('installer is gone');
    expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: 'installer is gone' });
  });

  it('says it installs on quit', () => {
    expect(harness().controller.snapshot().installsOnQuit).toBe(true);
    expect(harness({ updater: null }).controller.snapshot().installsOnQuit).toBe(false);
  });

  describe('with a package manager doing the install (a .deb)', () => {
    const readyHarness = async () => {
      const installer = new FakeInstaller();
      const h = harness({ installer });
      h.updater!.finds('5.19.0');
      await h.controller.backgroundCheck();
      expect(h.controller.snapshot().phase).toBe('ready');
      return { ...h, installer };
    };

    it('never installs on quit: that would be a password prompt as the app closes', async () => {
      const h = await readyHarness();
      expect(h.updater!.autoInstallOnAppQuit).toBe(false);
      expect(h.controller.snapshot().installsOnQuit).toBe(false);
      expect(h.logs.join('\n')).toContain('installs when the user restarts to update');
    });

    it('hands the installer the downloaded file and the feed’s checksums, and not the library’s install', async () => {
      const h = await readyHarness();
      expect(h.controller.install()).toBe(true);
      expect(h.installer.calls).toEqual([{
        version: '5.19.0',
        file: '/home/u/.cache/dayglance-updater/pending/dayglance_5.19.0_amd64.deb',
        files: [
          { url: 'dayGLANCE-5.19.0-x86_64.AppImage', sha512: 'appimage-sum', size: 1 },
          { url: 'dayglance_5.19.0_amd64.deb', sha512: 'deb-sum', size: 2 },
        ],
      }]);
      expect(h.updater!.installs).toEqual([]);
      expect(h.controller.snapshot().phase).toBe('installing');
      expect(h.pushed.at(-1)!.phase).toBe('installing');
    });

    it('reopens the app once the new version is installed, and not before', async () => {
      const h = await readyHarness();
      h.controller.install();
      expect(h.relaunches).toEqual([]);
      await h.installer.ends({ ok: true });
      expect(h.relaunches).toHaveLength(1);
    });

    it('a dismissed password prompt leaves the update ready, with nothing to report', async () => {
      const h = await readyHarness();
      h.controller.install();
      await h.installer.ends({ ok: false, cancelled: true });
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', version: '5.19.0', error: null });
      expect(h.relaunches).toEqual([]);
      expect(h.controller.readyVersion()).toBe('5.19.0');
    });

    it('a failed install leaves the update ready with the reason, and can be tried again', async () => {
      const h = await readyHarness();
      h.controller.install();
      await h.installer.ends({ ok: false, message: 'E: Could not get lock /var/lib/dpkg/lock-frontend' });
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: 'E: Could not get lock /var/lib/dpkg/lock-frontend' });
      expect(h.relaunches).toEqual([]);
      expect(h.controller.install()).toBe(true);
      expect(h.controller.snapshot()).toMatchObject({ phase: 'installing', error: null });
      await h.installer.ends({ ok: true });
      expect(h.relaunches).toHaveLength(1);
    });

    it('an installer that throws is a failed install', async () => {
      const h = await readyHarness();
      h.controller.install();
      await h.installer.throws(new Error('spawn EACCES'));
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: 'spawn EACCES' });
    });

    it('runs one install at a time, and no check while it runs', async () => {
      const h = await readyHarness();
      const checks = h.updater!.checks;
      expect(h.controller.install()).toBe(true);
      expect(h.controller.install()).toBe(false);
      expect(h.installer.calls).toHaveLength(1);
      expect(h.controller.readyVersion()).toBeNull();
      await h.controller.check();
      await h.controller.backgroundCheck();
      expect(h.updater!.checks).toBe(checks);
      expect(h.controller.snapshot().phase).toBe('installing');
    });

    it('with no file reported by the download, says so instead of asking for a password', async () => {
      const installer = new FakeInstaller();
      const updater = new FakeUpdater();
      updater.downloadedFile = () => null;
      const h = harness({ updater, installer });
      updater.finds('5.19.0');
      await h.controller.backgroundCheck();
      expect(h.controller.install()).toBe(false);
      expect(installer.calls).toEqual([]);
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: 'The downloaded update was not found' });
    });

    it('an installer is ignored where there is no updater', () => {
      const h = harness({ updater: null, installer: new FakeInstaller() });
      expect(h.controller.snapshot()).toMatchObject({ supported: false, installsOnQuit: false });
      expect(h.controller.install()).toBe(false);
    });
  });

  describe('on macOS, where Squirrel.Mac has to stage the download first', () => {
    const macHarness = async () => {
      const stager = new FakeStager();
      const timers = new FakeTimers();
      const h = harness({ stager, timers });
      h.updater!.finds('5.19.0');
      await h.controller.backgroundCheck();
      expect(h.controller.snapshot().phase).toBe('ready');
      return { ...h, stager, timers };
    };

    it('still installs on quit, and restarts at once when Squirrel has staged it', async () => {
      const h = await macHarness();
      expect(h.updater!.autoInstallOnAppQuit).toBe(true);
      h.stager.staged();
      expect(h.controller.install()).toBe(true);
      expect(h.updater!.installs).toEqual([[false, true]]);
    });

    it('a restart pressed before Squirrel is done says so, and happens when it is', async () => {
      const h = await macHarness();
      expect(h.controller.install()).toBe(true);
      expect(h.updater!.installs).toEqual([]);
      expect(h.controller.snapshot()).toMatchObject({ phase: 'installing', version: '5.19.0' });
      expect(h.pushed.at(-1)!.phase).toBe('installing');
      h.stager.staged();
      expect(h.updater!.installs).toEqual([[false, true]]);
    });

    it('a Squirrel failure while the user waits is shown, not a dead button', async () => {
      const h = await macHarness();
      h.controller.install();
      h.stager.fails('Code signature at URL file:///… did not pass validation');
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: 'Code signature at URL file:///… did not pass validation' });
      expect(h.updater!.installs).toEqual([]);
      expect(h.timers.live).toEqual([]);
      expect(h.logs.join('\n')).toContain('did not pass validation');
    });

    it('a Squirrel failure before the press is not shown then; the press asks Squirrel again', async () => {
      const h = await macHarness();
      h.stager.fails('No space left on device');
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: null });
      expect(h.controller.install()).toBe(true);
      expect(h.stager.checks).toBe(1);
      expect(h.controller.snapshot().phase).toBe('installing');
      h.stager.staged();
      expect(h.updater!.installs).toEqual([[false, true]]);
    });

    it('… and a second failure is shown', async () => {
      const h = await macHarness();
      h.stager.fails('No space left on device');
      h.controller.install();
      h.stager.fails('No space left on device');
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: 'No space left on device' });
    });

    it('a restart that never comes is reported after a while, and can be tried again', async () => {
      const h = await macHarness();
      h.controller.install();
      expect(h.timers.live.map((t) => t.ms)).toEqual([STAGE_WAIT_MS]);
      h.timers.fireAll();
      expect(h.controller.snapshot()).toMatchObject({ phase: 'ready', error: 'macOS did not finish preparing the update' });
      expect(h.controller.readyVersion()).toBe('5.19.0');
      expect(h.controller.install()).toBe(true);
      h.stager.staged();
      expect(h.updater!.installs).toEqual([[false, true]]);
    });

    it('the same version found again keeps what Squirrel staged; a newer one waits for it again', async () => {
      const h = await macHarness();
      h.stager.staged();
      await h.controller.backgroundCheck();
      expect(h.controller.install()).toBe(true);
      expect(h.updater!.installs).toHaveLength(1);

      const n = await macHarness();
      n.stager.staged();
      n.updater!.finds('5.20.0');
      await n.controller.backgroundCheck();
      n.controller.install();
      expect(n.updater!.installs).toEqual([]);
      n.stager.staged();
      expect(n.updater!.installs).toHaveLength(1);
    });

    it('Squirrel events with no update and no press change nothing', async () => {
      const h = harness({ stager: new FakeStager(), timers: new FakeTimers() });
      expect(h.controller.install()).toBe(false);
      expect(h.pushed).toEqual([]);
    });
  });

  it('the setting is saved, applied to the updater, and pushed to the page', () => {
    const h = harness();
    expect(h.controller.setAutoDownload(false)).toMatchObject({ autoDownload: false });
    expect(h.settings.autoDownload).toBe(false);
    expect(h.updater!.autoDownload).toBe(false);
    expect(h.pushed.at(-1)).toMatchObject({ autoDownload: false });
  });

  it('ignores an updater event with no version', async () => {
    const h = harness();
    h.updater!.onCheck = () => { h.updater!.emit('update-available', {}); };
    await h.controller.backgroundCheck();
    expect(h.controller.snapshot().version).toBeNull();
  });
});
