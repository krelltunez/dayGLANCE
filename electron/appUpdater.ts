// In-app updates: electron-updater bound to the controller and to IPC.
//
// main.ts loads this module dynamically, because the Mac App Store build does
// not contain it (electron-builder.config.cjs excludes appUpdater* and the
// electron-updater package). Its absence there is the design, and the page
// never calls these channels in that build.
//
// The decisions are in appUpdaterController.ts; docs/desktop-auto-update.md
// describes the whole path, the release side included.

import { app, autoUpdater as nativeAutoUpdater, ipcMain, type WebContents } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  FIRST_CHECK_DELAY_MS, createUpdateController, devFeedUrl, errorLine, nextCheckDelay, updateMode,
  type PackageInstaller, type UpdateController, type UpdateMode, type UpdaterLike,
} from './appUpdaterController.js';
import { createDebInstaller, isDebInstall } from './appUpdaterDeb.js';

export interface AppUpdaterDeps {
  /** The main window's webContents, or null while there is none. The only page that may drive updates. */
  mainWebContents(): WebContents | null;
  getAutoDownload(): boolean;
  setAutoDownload(value: boolean): void;
  /** A quit for an update is starting: windows that hide on close must really close. */
  prepareToQuit(): void;
  log(message: string): void;
}

export interface AppUpdaterHandle {
  /** The version waiting to install, for the tray menu, or null. */
  readyVersion(): string | null;
  install(): boolean;
}

async function loadUpdater(mode: UpdateMode, feed: string | null, log: (message: string) => void): Promise<UpdaterLike> {
  // electron-updater is CommonJS; from this ES module its named exports are
  // on the default export.
  const mod = await import('electron-updater');
  const lib = (mod.default ?? mod) as typeof import('electron-updater');
  // On Linux the library's own autoUpdater picks its class from
  // resources/package-type, a file the deb target writes into the directory
  // the AppImage is built from too, so which one an AppImage carries depends
  // on the order the targets were built in. updateMode has already decided
  // which this is (from APPIMAGE, and from dpkg), so the class is named
  // instead of read from that file. The .deb class is used for its check and
  // its download; the install is appUpdaterDeb.ts's.
  const autoUpdater = mode === 'deb'
    ? new lib.DebUpdater()
    : process.platform === 'linux' ? new lib.AppImageUpdater() : lib.autoUpdater;
  // Its own milestones (found a version, where it downloads from, what was
  // verified) go to the startup log, which is what a user can send. Errors
  // are logged once, by the controller.
  autoUpdater.logger = {
    info: (message?: unknown) => log(`updater: ${errorLine(message)}`),
    warn: (message?: unknown) => log(`updater warning: ${errorLine(message)}`),
    error: () => {},
  };
  if (feed) {
    // A packaged app reads its feed from resources/app-update.yml, which the
    // build writes. A development run has no such file, so one is written for
    // the test feed: the library reads it for the download cache's name too,
    // which setFeedURL alone does not supply.
    const configPath = path.join(app.getPath('userData'), 'dev-app-update.yml');
    fs.writeFileSync(configPath, `provider: generic\nurl: ${JSON.stringify(feed)}\nupdaterCacheDirName: dayglance-updater-dev\n`);
    autoUpdater.updateConfigPath = configPath;
    autoUpdater.forceDevUpdateConfig = true;
    log(`updater: development run against the test feed ${feed}`);
  }
  return autoUpdater as unknown as UpdaterLike;
}

/**
 * Starts the updater where this build has one, and registers the channels the
 * Settings page uses either way: a build that does not update itself answers
 * `supported: false`, and the page keeps its release notice.
 */
export async function registerAppUpdater(deps: AppUpdaterDeps): Promise<AppUpdaterHandle> {
  // The channels are registered before anything below is awaited (on Linux a
  // dpkg query, then loading the library). The page asks for the snapshot as
  // soon as it loads; a channel with no handler yet refuses it, and the page
  // would show the release notice until the first state change. A handler
  // that is there answers as soon as the controller exists.
  let controllerReady!: (controller: UpdateController) => void;
  const ready = new Promise<UpdateController>((resolve) => { controllerReady = resolve; });
  // Main window only, like the other desktop settings: the tray popup shows no
  // update controls, and a restart must not be reachable from anywhere else.
  const fromMain = (event: Electron.IpcMainInvokeEvent): boolean => event.sender === deps.mainWebContents();
  ipcMain.handle('updater:get', async (event) => (fromMain(event) ? (await ready).snapshot() : null));
  ipcMain.handle('updater:check', async (event) => (fromMain(event) ? (await ready).check() : null));
  ipcMain.handle('updater:download', async (event) => (fromMain(event) ? (await ready).download() : null));
  ipcMain.handle('updater:install', async (event) => (fromMain(event) ? (await ready).install() : false));
  ipcMain.handle('updater:set-auto-download', async (event, value: unknown) => {
    if (!fromMain(event)) return null;
    const controller = await ready;
    return typeof value === 'boolean' ? controller.setAutoDownload(value) : controller.snapshot();
  });

  const feed = devFeedUrl(app.isPackaged, process.env);
  const isAppImage = Boolean(process.env.APPIMAGE);
  const mode = updateMode({
    platform: process.platform,
    isPackaged: app.isPackaged,
    isMas: process.mas === true,
    isWindowsStore: process.windowsStore === true,
    isAppImage,
    // Only asked where it can matter: one short dpkg query at startup.
    isDebInstall: process.platform === 'linux' && app.isPackaged && !isAppImage && await isDebInstall(process.execPath),
    devFeed: feed != null,
  });

  let updater: UpdaterLike | null = null;
  if (mode !== 'none') {
    try {
      updater = await loadUpdater(mode, feed, deps.log);
    } catch (err) {
      // A build with no feed written into it (app-update.yml) lands here.
      deps.log(`updater: could not start, this build will not update itself: ${errorLine(err)}`);
    }
  }

  const installer: PackageInstaller | null = mode === 'deb'
    ? createDebInstaller({ isRoot: process.getuid?.() === 0, log: deps.log })
    : null;

  const controller: UpdateController = createUpdateController({
    updater,
    installer,
    // After apt has installed the new version over this one: the files on
    // disk are the new app, so reopening it is the update.
    relaunch: () => {
      deps.prepareToQuit();
      app.relaunch();
      app.quit();
    },
    // On macOS electron-updater hands the download to Squirrel.Mac (Electron's
    // own autoUpdater), which has to stage it before a restart can install
    // it. The controller waits for it, and shows its failure.
    stager: process.platform === 'darwin' && updater ? nativeAutoUpdater : null,
    currentVersion: app.getVersion(),
    getAutoDownload: deps.getAutoDownload,
    setAutoDownload: deps.setAutoDownload,
    onChange: (snapshot) => {
      const contents = deps.mainWebContents();
      if (contents && !contents.isDestroyed()) contents.send('updater:state', snapshot);
    },
    log: deps.log,
    now: () => Date.now(),
  });

  controllerReady(controller);

  if (updater) {
    // Emitted when a quit for an update really starts: by Electron on macOS,
    // and by electron-updater on Windows and Linux. On macOS the windows are
    // closed BEFORE before-quit fires, so without this the main window's close
    // handler would hide it instead and the app would never quit.
    nativeAutoUpdater.on('before-quit-for-update', () => deps.prepareToQuit());

    // One timer, re-armed after each check: every six hours, sooner after a
    // check that got no answer. Unref'd, so it never holds the app open.
    const schedule = (delay: number): void => {
      setTimeout(() => {
        void controller.backgroundCheck().finally(() => schedule(nextCheckDelay(controller.snapshot())));
      }, delay).unref?.();
    };
    schedule(FIRST_CHECK_DELAY_MS);
    deps.log(`updater: on${mode === 'deb' ? ' (.deb: downloads here, installs through apt when asked)' : ''}, first check shortly`);
  } else {
    deps.log(`updater: off for this build (${mode === 'none' ? 'not a self-updating package' : 'failed to load'})`);
  }

  return {
    readyVersion: () => controller.readyVersion(),
    install: () => controller.install(),
  };
}
