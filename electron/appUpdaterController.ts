// In-app updates for the direct-download desktop builds: the decisions, with
// no Electron import, so they are tested without booting it. appUpdater.ts
// binds this to electron-updater and to IPC; docs/desktop-auto-update.md is
// the design.
//
// Both files are named appUpdater* on purpose: electron-builder.config.cjs
// excludes that prefix from the Mac App Store build, where the store delivers
// updates and a second mechanism is not allowed.

/**
 * How this build is updated: it replaces itself ('auto'); it is a .deb, which
 * the app downloads and the system's package manager installs ('deb'); or
 * updating is left to the user or a store ('none').
 */
export type UpdateMode = 'auto' | 'deb' | 'none';

export interface UpdateModeInput {
  platform: NodeJS.Platform;
  isPackaged: boolean;
  /** Mac App Store build (process.mas). */
  isMas: boolean;
  /** Microsoft Store build (process.windowsStore). */
  isWindowsStore: boolean;
  /** Running from an AppImage (the APPIMAGE environment variable is set). */
  isAppImage: boolean;
  /** The running executable belongs to the installed dayglance .deb (dpkg says so). */
  isDebInstall: boolean;
  /** A development run pointed at a test feed (DAYGLANCE_UPDATE_FEED, unpackaged only). */
  devFeed: boolean;
}

/**
 * Which builds update themselves.
 *
 *  - Store builds: never. The store owns their updates.
 *  - Windows (NSIS installer) and macOS (signed, from the zip): yes.
 *  - Linux: the AppImage, which is one file the user owns, replaces itself.
 *    A .deb belongs to the package manager and replacing it means root: the
 *    app downloads the new one and hands it to apt behind the system's
 *    password prompt, when the user asks and never on quit (appUpdaterDeb.ts).
 *    Anything else (an unpacked directory, another package format) keeps the
 *    notice that links to the release.
 *  - An unpackaged run: only against a test feed.
 */
export function updateMode(o: UpdateModeInput): UpdateMode {
  if (o.isMas || o.isWindowsStore) return 'none';
  if (!o.isPackaged) return o.devFeed ? 'auto' : 'none';
  if (o.platform === 'win32' || o.platform === 'darwin') return 'auto';
  if (o.platform === 'linux') {
    // The AppImage first: it is the file that is running, whatever else is installed.
    if (o.isAppImage) return 'auto';
    return o.isDebInstall ? 'deb' : 'none';
  }
  return 'none';
}

/**
 * The test feed for a development run, or null. Ignored in a packaged app: an
 * environment variable must not be able to point an installed copy at another
 * server. Loopback only, for the same reason.
 */
export function devFeedUrl(isPackaged: boolean, env: Record<string, string | undefined>): string | null {
  if (isPackaged) return null;
  const raw = env.DAYGLANCE_UPDATE_FEED;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export type UpdatePhase =
  /** Nothing checked yet in this session. */
  | 'idle'
  | 'checking'
  /** A newer version exists and nothing has been downloaded. */
  | 'available'
  | 'downloading'
  /** Downloaded and verified: installs on restart, and (except a .deb) on the next quit. */
  | 'ready'
  /**
   * The user asked to restart and the install is under way: a .deb's package
   * manager behind the system's password prompt, or, on macOS, the wait for
   * Squirrel.Mac to finish preparing the update before the app quits.
   */
  | 'installing'
  /** The last check found nothing newer. */
  | 'current'
  /** Something the user started has failed. */
  | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  /** The newer version, once one is known. */
  version: string | null;
  /** Download progress, 0 to 100. */
  percent: number | null;
  /** One line of the failure, for a bug report. */
  error: string | null;
  /** When a check last completed (epoch ms). */
  checkedAt: number | null;
  /** The running operation was started by the user, so its failure is shown. */
  manual: boolean;
  /**
   * The last check did not get an answer from the feed. The page then falls
   * back to its own release notice, so a feed that is down or broken costs
   * the in-app install, not the news that a version exists.
   */
  checkFailed: boolean;
}

export const INITIAL_UPDATE_STATE: UpdateState = {
  phase: 'idle', version: null, percent: null, error: null, checkedAt: null, manual: false, checkFailed: false,
};

export type UpdateEvent =
  | { type: 'checking'; manual: boolean }
  | { type: 'available'; version: string; at: number }
  | { type: 'not-available'; at: number }
  | { type: 'download-started'; manual: boolean }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; version: string }
  | { type: 'install-started' }
  /** `message` null: the user dismissed the password prompt, which is not a failure to report. */
  | { type: 'install-failed'; message: string | null }
  | { type: 'error'; message: string };

/** The first line of an error, bounded: electron-updater's messages carry a stack and, for a feed, the whole response. */
export function errorLine(message: unknown): string {
  const text = message instanceof Error ? message.message : String(message ?? '');
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

/**
 * What the app shows after an updater event. The rules that are not obvious:
 *
 *  - A downloaded update stays 'ready'. The checks that keep running in the
 *    background must not take the Restart button away, whether they find the
 *    same version, nothing, or fail.
 *  - A failure is shown only when the user asked for the operation. A check
 *    the app made on its own goes back to where it was (a laptop offline at
 *    startup is not an error to report), and a download the app started falls
 *    back to 'available', so the update is still offered.
 *  - An install that fails leaves the update 'ready', with the reason beside
 *    the Restart button: the download is still good. Nothing else moves an
 *    install that is running.
 */
export function reduceUpdate(state: UpdateState, event: UpdateEvent): UpdateState {
  if (state.phase === 'installing' && event.type !== 'install-failed') return state;
  switch (event.type) {
    case 'checking':
      if (state.phase === 'ready' || state.phase === 'downloading') return state;
      // A background check leaves an update that is on offer where it is.
      if (!event.manual && state.phase === 'available') return state;
      return { ...state, phase: 'checking', error: null, percent: null, manual: event.manual };
    case 'available':
      if (state.phase === 'ready' && state.version === event.version) return { ...state, checkedAt: event.at, checkFailed: false };
      if (state.phase === 'downloading' && state.version === event.version) return { ...state, checkedAt: event.at, checkFailed: false };
      return { ...state, phase: 'available', version: event.version, percent: null, error: null, checkedAt: event.at, checkFailed: false };
    case 'not-available':
      if (state.phase === 'ready' || state.phase === 'downloading') return { ...state, checkedAt: event.at, checkFailed: false };
      return { ...state, phase: 'current', version: null, percent: null, error: null, checkedAt: event.at, manual: false, checkFailed: false };
    case 'download-started':
      if (state.phase === 'ready') return state;
      return { ...state, phase: 'downloading', percent: state.phase === 'downloading' ? state.percent : 0, error: null, manual: event.manual };
    case 'progress':
      if (state.phase !== 'downloading') return state;
      return { ...state, percent: clampPercent(event.percent) };
    case 'downloaded':
      return { ...state, phase: 'ready', version: event.version, percent: 100, error: null, manual: false };
    case 'install-started':
      if (state.phase !== 'ready') return state;
      return { ...state, phase: 'installing', error: null };
    case 'install-failed':
      if (state.phase !== 'installing' && state.phase !== 'ready') return state;
      return { ...state, phase: 'ready', error: event.message == null ? null : errorLine(event.message) };
    case 'error': {
      if (state.phase === 'ready') return state;
      const error = errorLine(event.message);
      // Only a failed check means the feed did not answer. A failed download
      // had its answer: the update is known, and stays on offer.
      const checkFailed = state.phase === 'checking' ? true : state.checkFailed;
      if (state.manual) return { ...state, phase: 'error', percent: null, error, manual: false, checkFailed };
      if (state.phase === 'downloading') return { ...state, phase: 'available', percent: null, error: null };
      if (state.phase === 'checking') {
        return { ...state, phase: state.version ? 'available' : 'idle', percent: null, error: null, checkFailed };
      }
      return state;
    }
    default:
      return state;
  }
}

/**
 * macOS only: Electron's own autoUpdater (Squirrel.Mac), which electron-updater
 * hands the download to. The library reports 'update-downloaded' as soon as
 * the zip is on disk, BEFORE Squirrel has fetched it from the library's
 * loopback server, checked its code signature and staged it. Until Squirrel
 * says 'update-downloaded' itself, the library's quitAndInstall only waits;
 * after a Squirrel 'error' it waits forever, and the Restart button appears
 * to do nothing. So the controller listens to Squirrel too.
 */
export interface StagingUpdaterLike {
  on(event: 'update-downloaded' | 'error', listener: (...args: any[]) => void): unknown;
  /** Asks Squirrel to fetch and stage the download again (after it failed). */
  checkForUpdates(): void;
}

/** How long a restart waits for the platform to prepare the update before saying it could not. */
export const STAGE_WAIT_MS = 3 * 60 * 1000;

/** The part of electron-updater's autoUpdater this drives. A fake stands in for it under test. */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: string, listener: (...args: any[]) => void): unknown;
  /**
   * Resolves to the check's result. With autoDownload on and a version found,
   * that result carries `downloadPromise`: the download the library started
   * and awaits nowhere itself.
   */
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

/** What electron-updater downloaded, as its 'update-downloaded' event reports it. */
export interface DownloadedUpdate {
  version: string;
  /** Where the verified download is. */
  file: string;
  /** The feed's entries, each with the checksum the release recorded. */
  files: Array<{ url: string; sha512: string }>;
}

export type InstallResult =
  | { ok: true }
  /** The user dismissed the password prompt. */
  | { ok: false; cancelled: true }
  | { ok: false; cancelled?: false; message: string };

/**
 * Installs a downloaded package through the system's package manager, for a
 * build that cannot replace itself (the .deb: appUpdaterDeb.ts). Where there
 * is one, electron-updater checks and downloads and this installs; the
 * library's own install is not used.
 */
export interface PackageInstaller {
  install(update: DownloadedUpdate): Promise<InstallResult>;
}

export interface UpdateSnapshot extends Omit<UpdateState, 'manual'> {
  /** This build updates itself. False means the page keeps its own notice. */
  supported: boolean;
  /**
   * A downloaded update goes in when the app quits. False for a .deb, whose
   * install asks for a password: that happens when the user restarts to
   * update, never as a prompt on the way out.
   */
  installsOnQuit: boolean;
  autoDownload: boolean;
  currentVersion: string;
  /** The release page for `version`, or the releases list. */
  releaseUrl: string;
}

export const RELEASES_URL = 'https://github.com/krelltunez/dayGLANCE/releases';

export function releaseUrlFor(version: string | null): string {
  return version ? `${RELEASES_URL}/tag/v${version}` : `${RELEASES_URL}/latest`;
}

/** First check a little after startup, so it never competes with the launch. */
export const FIRST_CHECK_DELAY_MS = 15 * 1000;
/** Then at the interval the app's update notice has always used. */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Sooner after a check that got no answer: a laptop opened offline is usually online within minutes. */
export const RETRY_INTERVAL_MS = 15 * 60 * 1000;

/** How long to wait before the next background check. */
export function nextCheckDelay(snapshot: { checkFailed: boolean }): number {
  return snapshot.checkFailed ? RETRY_INTERVAL_MS : CHECK_INTERVAL_MS;
}

export interface UpdateControllerDeps {
  /** The updater, or null where this build does not update itself. */
  updater: UpdaterLike | null;
  /** Where the package manager installs the download (a .deb), else absent. */
  installer?: PackageInstaller | null;
  /** Quit and reopen, after the package manager has installed the update. */
  relaunch?(): void;
  /** macOS: Squirrel.Mac, which must have staged the update before a restart can install it. */
  stager?: StagingUpdaterLike | null;
  /** A one-shot timer; setTimeout (unref'd) when absent. */
  setTimer?(fn: () => void, ms: number): () => void;
  currentVersion: string;
  getAutoDownload(): boolean;
  setAutoDownload(value: boolean): void;
  /** Called on every change, with what the page should show. */
  onChange(snapshot: UpdateSnapshot): void;
  log(message: string): void;
  now(): number;
}

export interface UpdateController {
  snapshot(): UpdateSnapshot;
  /** A check the user asked for: its failure is shown. */
  check(): Promise<UpdateSnapshot>;
  /** A check the app makes on its own schedule: its failure is logged. */
  backgroundCheck(): Promise<void>;
  /** Download the update on offer (auto-download off, or after a failure). */
  download(): Promise<UpdateSnapshot>;
  /**
   * Install and reopen. False when nothing is ready. For a .deb, true means
   * the install has started: it ends with the app reopening, or back at
   * 'ready' when the password prompt was dismissed or the install failed.
   */
  install(): boolean;
  setAutoDownload(value: boolean): UpdateSnapshot;
  /** A downloaded update is waiting (for the tray menu). */
  readyVersion(): string | null;
}

/**
 * The updater's state machine and the only caller of electron-updater.
 *
 * With auto-download on (the default) a check that finds a version downloads
 * it, and the page offers a restart; either way it installs when the app next
 * quits. With it off, the check only reports, and nothing is fetched until
 * the user asks.
 *
 * With a package installer (a .deb) the library still checks and downloads,
 * but the install is the installer's, started only by the user and never on
 * quit, because it asks for a password.
 */
export function createUpdateController(deps: UpdateControllerDeps): UpdateController {
  const { updater } = deps;
  const installer = updater ? deps.installer ?? null : null;
  let state: UpdateState = { ...INITIAL_UPDATE_STATE };
  let downloaded: DownloadedUpdate | null = null;
  const stager = updater ? deps.stager ?? null : null;
  /** Where Squirrel.Mac is with the current download (macOS only). */
  let stage: { status: 'pending' } | { status: 'staged' } | { status: 'failed'; message: string } = { status: 'pending' };
  let cancelWait: (() => void) | null = null;
  /** The version the library last handed to Squirrel. */
  let stagedVersion: string | null = null;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => {
    const t = setTimeout(fn, ms);
    (t as { unref?: () => void }).unref?.();
    return () => clearTimeout(t);
  });

  const snapshot = (): UpdateSnapshot => {
    const { manual: _manual, ...shown } = state;
    return {
      ...shown,
      supported: updater != null,
      installsOnQuit: updater != null && installer == null,
      autoDownload: deps.getAutoDownload(),
      currentVersion: deps.currentVersion,
      releaseUrl: releaseUrlFor(state.version),
    };
  };

  const apply = (event: UpdateEvent): void => {
    const next = reduceUpdate(state, event);
    if (next === state) return;
    state = next;
    deps.onChange(snapshot());
  };

  if (updater) {
    updater.autoDownload = deps.getAutoDownload();
    // A downloaded update goes in when the app quits, without a restart being
    // asked for: the user who never opens Settings is still kept current. Not
    // a package the system installs: that asks for a password, and a prompt
    // appearing as the app closes is one nobody expects or waits for.
    updater.autoInstallOnAppQuit = installer == null;

    updater.on('update-available', (info: { version?: unknown }) => {
      const version = typeof info?.version === 'string' ? info.version : '';
      if (!version) return;
      deps.log(`update: ${version} is available`);
      apply({ type: 'available', version, at: deps.now() });
      // electron-updater starts the download itself when autoDownload is on.
      if (updater.autoDownload) apply({ type: 'download-started', manual: state.manual });
    });
    updater.on('update-not-available', () => apply({ type: 'not-available', at: deps.now() }));
    updater.on('download-progress', (progress: { percent?: unknown }) => {
      if (typeof progress?.percent === 'number') apply({ type: 'progress', percent: progress.percent });
    });
    updater.on('update-downloaded', (info: { version?: unknown; downloadedFile?: unknown; files?: unknown }) => {
      const version = typeof info?.version === 'string' ? info.version : state.version ?? '';
      const files = Array.isArray(info?.files)
        ? info.files.filter((f): f is { url: string; sha512: string } => typeof f?.url === 'string' && typeof f?.sha512 === 'string')
        : [];
      downloaded = typeof info?.downloadedFile === 'string' ? { version, file: info.downloadedFile, files } : null;
      // electron-updater now hands the file to Squirrel.Mac, which still has
      // to fetch, verify and stage it.
      // A background check that finds the same version again re-feeds the same
      // file; what Squirrel already staged for it stays staged.
      if (stager && !(stage.status === 'staged' && stagedVersion === version)) stage = { status: 'pending' };
      stagedVersion = version;
      deps.log(`update: ${version} downloaded, ${installer ? 'installs when the user restarts to update' : 'installs on restart or quit'}`);
      apply({ type: 'downloaded', version });
    });
    updater.on('error', (err: unknown) => {
      deps.log(`update: ${errorLine(err)}`);
      apply({ type: 'error', message: errorLine(err) });
    });
  }

  const endWait = (): void => {
    cancelWait?.();
    cancelWait = null;
  };

  /** A restart that cannot happen: back to ready, with the reason beside the button. */
  const installFailed = (message: string): void => {
    endWait();
    deps.log(`update: could not install: ${message}`);
    apply({ type: 'install-failed', message });
  };

  const quitAndInstall = (): boolean => {
    try {
      // Not silent: on Windows the installer shows its short progress
      // window, which is the only sign that anything is happening between
      // the app closing and reopening. It reopens the app either way.
      //
      // The windows are told a quit is coming by appUpdater.ts, from the
      // event Electron emits when the quit really starts, not from here:
      // this call can decline (no installer on disk) without throwing.
      updater!.quitAndInstall(false, true);
      return true;
    } catch (err) {
      deps.log(`update: could not start the install: ${errorLine(err)}`);
      endWait();
      apply({ type: 'install-failed', message: errorLine(err) });
      return false;
    }
  };

  if (stager) {
    stager.on('update-downloaded', () => {
      stage = { status: 'staged' };
      deps.log('update: macOS has the update ready to install');
      // The user already asked: restart now.
      if (state.phase === 'installing') quitAndInstall();
    });
    stager.on('error', (err: unknown) => {
      const message = errorLine(err) || 'macOS could not prepare the update';
      stage = { status: 'failed', message };
      deps.log(`update: macOS could not prepare the update: ${message}`);
      // Shown only if the user is waiting on it; otherwise the next press of
      // Restart asks Squirrel again and shows the outcome.
      if (state.phase === 'installing') installFailed(message);
    });
  }

  const runCheck = async (manual: boolean): Promise<void> => {
    if (!updater) return;
    // One operation at a time: electron-updater shares a single check promise,
    // and a check during a download would only report what is already known.
    if (state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'installing') return;
    apply({ type: 'checking', manual });
    try {
      const result = await updater.checkForUpdates() as { downloadPromise?: unknown } | null;
      // The download electron-updater starts on its own is handed back and
      // otherwise left alone. Its failure arrives as an 'error' event like any
      // other; this only keeps the rejection from going unhandled in the main
      // process. Not awaited: a check answers when the check is done.
      const download = result?.downloadPromise;
      if (download instanceof Promise) download.catch(() => {});
    } catch {
      // Reported through the 'error' event, which every failed check emits.
    }
  };

  // The package manager's install: asynchronous, so the app stays responsive
  // behind the password prompt, and ending in a relaunch only once the new
  // version is really installed.
  const installPackage = async (pkg: PackageInstaller, update: DownloadedUpdate): Promise<void> => {
    deps.log(`update: installing ${update.version} through the package manager`);
    let result: InstallResult;
    try {
      result = await pkg.install(update);
    } catch (err) {
      result = { ok: false, message: errorLine(err) };
    }
    if (result.ok) {
      deps.log(`update: ${update.version} installed, restarting`);
      deps.relaunch?.();
      return;
    }
    if (result.cancelled) {
      deps.log('update: the password prompt was dismissed; the update stays ready');
      apply({ type: 'install-failed', message: null });
      return;
    }
    deps.log(`update: the install failed: ${errorLine(result.message)}`);
    apply({ type: 'install-failed', message: result.message });
  };

  return {
    snapshot,
    async check() {
      await runCheck(true);
      return snapshot();
    },
    async backgroundCheck() {
      await runCheck(false);
    },
    async download() {
      if (!updater || (state.phase !== 'available' && state.phase !== 'error') || !state.version) return snapshot();
      apply({ type: 'download-started', manual: true });
      try {
        await updater.downloadUpdate();
      } catch {
        // Reported through the 'error' event.
      }
      return snapshot();
    },
    install() {
      if (!updater || state.phase !== 'ready') return false;
      if (installer) {
        const update = downloaded;
        if (!update) {
          deps.log('update: nothing on disk to install');
          apply({ type: 'install-failed', message: 'The downloaded update was not found' });
          return false;
        }
        apply({ type: 'install-started' });
        void installPackage(installer, update);
        return true;
      }
      deps.log(`update: restarting to install ${state.version ?? ''}`);
      if (!stager) return quitAndInstall();
      // macOS. The button says the restart has started, and a restart that
      // does not come back is reported rather than left as a dead button.
      apply({ type: 'install-started' });
      cancelWait = setTimer(() => {
        cancelWait = null;
        if (state.phase === 'installing') installFailed('macOS did not finish preparing the update');
      }, STAGE_WAIT_MS);
      if (stage.status === 'staged') return quitAndInstall();
      if (stage.status === 'failed') {
        // Squirrel is asked again: what failed may have been passing (a full
        // disk, a slow volume), and if not, the reason is now shown.
        deps.log('update: asking macOS to prepare the update again');
        stage = { status: 'pending' };
        try {
          stager.checkForUpdates();
        } catch (err) {
          installFailed(errorLine(err));
          return false;
        }
      }
      // Pending: the restart happens when Squirrel says the update is staged.
      deps.log('update: waiting for macOS to finish preparing the update');
      return true;
    },
    setAutoDownload(value: boolean) {
      deps.setAutoDownload(value);
      if (updater) updater.autoDownload = value;
      deps.onChange(snapshot());
      return snapshot();
    },
    readyVersion() {
      return state.phase === 'ready' ? state.version : null;
    },
  };
}
