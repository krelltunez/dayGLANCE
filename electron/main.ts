import { app, BrowserWindow, shell, ipcMain, net, protocol, Tray, Menu, nativeImage, nativeTheme, globalShortcut, session, screen, Notification, dialog } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { homedir } from 'node:os';
import dns from 'node:dns';
import nodeNet from 'node:net';
import { fileURLToPath } from 'node:url';
import { createWsServer, WS_PORT } from './ws-server.js';
import type { WebSocketServer } from 'ws';
import type http from 'node:http';
import { registerSubscriptionHandlers } from './subscription.js';
import { registerCalendarHandlers } from './calendar.js';
import { registerSpeechHandlers } from './speech.js';
import { registerIntelligenceHandlers } from './intelligence.js';
import { registerStorefrontHandlers } from './storefront.js';
import { registerICloudHandlers } from './icloud.js';
import { isNoteAppUri } from './noteAppUri.js';
import { registerObsidianHandlers } from './obsidian.js';
import { registerDirectAccessHandlers } from './directAccess.js';
import { APP_SCHEME, APP_HOST, APP_BASE_URL, resolveAppRequest } from './appProtocol.js';
import { shouldQuitOnAllWindowsClosed, shouldUnregisterShortcutsOnQuit } from './startupQuit.js';
import { initStartupLog, logStartup } from './startupLog.js';
import { shouldSetAppUserModelId, WINDOWS_APP_USER_MODEL_ID } from './windowsAppId.js';
import { startMcpServer } from './mcpServer.js';
import {
  generateMcpToken,
  appendEntry as appendJournalEntry,
  buildUndoPlan,
  createWriteGate,
  createIdempotencyStore,
  type HostBridge,
  type WriteGate,
} from '@glance-apps/mcp-host';
import { resolveMcpPort, describeBindFailure, DEFAULT_MCP_PORT } from './mcpPort.js';
import {
  defaultConfig as defaultIntegrationsConfig,
  recoverFromConfigFile,
  mcpGates,
  applyTransition as applyIntegrationsTransition,
  listenerEffects,
  type LocalIntegrationsConfig,
  type TransitionAction,
} from './localIntegrations.js';
import { createRendererBridge } from './mcpRendererBridge.js';
import type { WriteToolDeps } from './mcpWriteTools.js';
import { discoveryFilePath, discoveryPayload } from './mcpDiscovery.js';
import {
  journalSnapshot as buildJournalSnapshot,
  undoGroupKey,
  mcpIndicator,
  composeTrayTitle,
  type JournalEntry,
  type JournalRecord,
} from './mcpJournal.js';
import {
  defaultTrustedHosts,
  parseTrustedHosts,
  hostKeyOf,
  grantTrustedHost,
  revokeTrustedHost,
  decideProxyUrl,
  canRequestConsent,
  formatHostKey,
  sanitizeConsentLabels,
  type TrustedHostsFile,
} from './proxyUrlPolicy.js';
import { writeFileAtomicSync } from './atomicWrite.js';
import { proxyFetchInit } from './proxyFetchInit.js';
import {
  defaultSyncProxyConfig,
  parseSyncProxyConfig,
  parseSyncProxySettingsFile,
  fileCarriesCredentials,
  transportFor,
  proxyRulesFor,
  bypassRulesFor,
  snapshotFor,
  type SyncProxyConfig,
} from './syncProxySettings.js';
import { trayReloadDebounceMs } from './trayReloadPolicy.js';
import { decideRecovery } from './rendererRecovery.js';
import { buildApplicationMenuTemplate, isApplicationMenuLabels, supportsCustomApplicationMenu, type ApplicationMenuLabels } from './applicationMenu.js';
import { MENU_BAR_GLYPH_DROP_PT, MENU_BAR_GLYPH_PT, MENU_BAR_PT, padSquareBitmap, drawFocusBarBitmap, focusBarFilledPx, focusBarLayout, type FocusBarState } from './trayIcon.js';
import { isClickAfterBlurHide, popupPosition, trayTooltip, WINDOWS_TRAY_SCALES } from './trayPopup.js';
import type { AppUpdaterHandle } from './appUpdater.js';
import {
  closeAction, DEFAULT_DESKTOP_SETTINGS, hasTray, launchedHidden, loadDesktopSettings, loginItemQuery, loginItemSettings,
  openAtLoginState, quitOnMainWindowClose, saveDesktopSettings, supportsBackgroundSettings, supportsKeepRunning,
  type DesktopSettings,
} from './backgroundMode.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Register the custom app:// scheme as a proper web origin BEFORE app ready.
// standard+secure gives it a real, allowlistable origin (app://dayglance) with a
// secure context (streaming fetch, CSP, service-worker-grade trust) instead of
// the opaque null origin file:// produced. supportFetchAPI/corsEnabled/stream let
// the renderer fetch (incl. text/event-stream SSE) and let the handler stream
// large asset bodies. Must run at module load — registerSchemesAsPrivileged is a
// no-op once the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

// Pin userData explicitly to the productName-derived path. Electron's default
// derives from app.getName() (never the bundle ID), and this pin has shipped in
// every Electron build since main.ts was created, so existing users are already
// here. The MAS build's distinct bundle ID (com.dayglance) does not move it either.
app.setPath('userData', path.join(app.getPath('appData'), 'dayGLANCE'));

// One taskbar identity on Windows, whichever shortcut (or none) started the
// process (#2446, windowsAppId.ts). Before the first window, which takes the
// process's AUMID when it is created.
if (shouldSetAppUserModelId(process.platform, app.isPackaged)) {
  app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
}

// Startup logging — a bounded record in userData (dayglance-startup.log) that a
// user can send after a bad launch. Initialized as early as possible (right
// after userData is pinned) so it captures crashes that happen before app-ready.
// Best-effort: it never throws into startup. See electron/startupLog.ts.
initStartupLog(app.getPath('userData'));
logStartup('main process module loaded');
process.on('uncaughtException', (err) => {
  logStartup(`uncaughtException: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
});
process.on('unhandledRejection', (reason) => {
  logStartup(`unhandledRejection: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`);
});

const DEV = !app.isPackaged;
const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL'] ?? 'http://localhost:5173';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
// True once the main window has been created for the first time. Guards the
// window-all-closed → app.quit() handler so transient utility windows created
// DURING startup (the file:// storage-migration reader/writer) can't trip it
// before the real window exists. See the window-all-closed handler.
let didCreateMainWindow = false;
let trayWindow: BrowserWindow | null = null;
// Crash-recovery attempt clocks, one ladder per window (rendererRecovery.ts).
let mainRecoveryAttempts: number[] = [];
let trayRecoveryAttempts: number[] = [];
// Consumed by createWindow: a recreate of a window that was hidden when its
// renderer crashed (macOS closed-to-tray) must not surface it. Recovery keeps
// the renderer alive for the save pass and tray pushes; showing a window the
// user closed is not its call to make.
let suppressNextMainShow = false;
// Background mode and open at login (backgroundMode.ts). Loaded at app-ready;
// the defaults until then.
let desktopSettings: DesktopSettings = { ...DEFAULT_DESKTOP_SETTINGS };
// When blur last hid the tray popup (Windows click race, trayPopup.ts).
let lastTrayBlurHideAt: number | null = null;
let trayNeedsReload = false;
let trayReloadTimer: ReturnType<typeof setTimeout> | null = null;
// Clock reading of the last MCP-originated write, for the §3.6 tray reload
// policy (trayReloadPolicy.ts): while an agent is writing, the reload debounce
// stretches so a write storm coalesces instead of reloading the popup per write.
let lastMcpWriteAt: number | null = null;
let registeredHotkey: string | null = null;
let registeredMainWindowHotkey: string | null = null;
// In-app updates (appUpdater.ts), once the module has loaded. Null in the Mac
// App Store build, which does not contain it.
let appUpdater: AppUpdaterHandle | null = null;
let applicationMenuSignature: string | null = null;

// Tray menu bar title: focus countdown takes priority over the reminder dot.
let trayIndicatorOn = false;
let trayFocusTitle = '';
// The running focus session, for the menu bar's progress bar (#2623), and the
// mark's padded pixels it is drawn beside (trayImage). trayBarKey is what the
// image on show was drawn from, so it is redrawn only when that changes.
let trayFocusState: FocusBarState | null = null;
let trayBaseImage: Electron.NativeImage | null = null;
let menuBarMark: Buffer | null = null;
let trayBarKey: string | null = null;
function refreshTrayTitle() {
  // Focus and reminder state only. The MCP tier deliberately does NOT reach
  // the menu-bar title: the §6.5 ambient signal is the in-app bolt button
  // (settings cluster + tray popup), which exists on every platform, while
  // this title exists only on macOS.
  if (!tray || tray.isDestroyed()) return;
  if (process.platform === 'darwin') {
    if (trayFocusState && menuBarMark && showFocusBar(trayFocusState, menuBarMark)) {
      // The bar says how far along; the time is in the tooltip and the popup.
      tray.setTitle('');
      tray.setToolTip(trayTooltip({ focusTitle: trayFocusTitle, reminderOn: trayIndicatorOn }));
      return;
    }
    if (trayBarKey !== null && trayBaseImage) {
      tray.setImage(trayBaseImage);
      tray.setToolTip('dayGLANCE');
      trayBarKey = null;
    }
    // Fixed-width digits, so a countdown shown as text (when the bar cannot be
    // drawn) does not widen and narrow the menu bar item (#2623).
    tray.setTitle(composeTrayTitle({ focusTitle: trayFocusTitle, reminderOn: trayIndicatorOn }), { fontType: 'monospacedDigit' });
  } else {
    // Windows has no tray title: the same focus/reminder state goes in the tooltip.
    tray.setToolTip(trayTooltip({ focusTitle: trayFocusTitle, reminderOn: trayIndicatorOn }));
  }
}

// The menu bar image with the focus progress bar, redrawn only when the
// filled part or the pause changes. False when it cannot be drawn, so the
// countdown shows as text instead.
function showFocusBar(state: FocusBarState, mark: Buffer): boolean {
  const logoPx = MENU_BAR_PT * 2, dropPx = MENU_BAR_GLYPH_DROP_PT * 2;
  const key = `${state.phase}:${focusBarFilledPx(state, focusBarLayout(logoPx, dropPx).inner.w)}:${state.running ? 'run' : 'pause'}`;
  if (key === trayBarKey) return true;
  try {
    const { buffer, width, height } = drawFocusBarBitmap(mark, logoPx, dropPx, state);
    const image = nativeImage.createFromBitmap(buffer, { width, height, scaleFactor: 2 });
    if (image.isEmpty()) return false;
    image.setTemplateImage(true);
    tray?.setImage(image);
    trayBarKey = key;
    return true;
  } catch (err) {
    console.error('[tray] focus bar could not be drawn; showing the time', err);
    return false;
  }
}

// Show the main window, recreating it if it is gone (tray-only after a crash
// or a close). Used by the tray menu, a second launch and the global shortcut.
function showMainWindow(): void {
  const mw = live(mainWindow);
  if (!mw) { createWindow(); return; }
  if (mw.isMinimized()) mw.restore();
  if (!mw.isVisible()) mw.show();
  mw.focus();
}

// The first time closing hides the window on Windows, say so: dayGLANCE is
// still running in the tray (lastGLANCE's noteFirstBackgroundHide).
function noteFirstBackgroundHide(): void {
  if (process.platform !== 'win32' || desktopSettings.backgroundNoticeShown) return;
  desktopSettings = { ...desktopSettings, backgroundNoticeShown: true };
  saveDesktopSettings(app.getPath('userData'), desktopSettings);
  if (!Notification.isSupported()) return;
  new Notification({
    title: 'dayGLANCE is still running',
    body: 'Reminders keep coming while the window is closed. Open dayGLANCE from the tray, or turn this off in Settings.',
  }).show();
}

// Safe accessor — returns null if the window has been destroyed so callers
// never have to scatter isDestroyed() checks throughout the file.
function live(win: BrowserWindow | null): BrowserWindow | null {
  return win && !win.isDestroyed() ? win : null;
}

function updateApplicationMenu(labels: ApplicationMenuLabels): void {
  if (!supportsCustomApplicationMenu(process.platform)) return;
  const signature = JSON.stringify(labels);
  if (signature === applicationMenuSignature) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildApplicationMenuTemplate(labels)));
  applicationMenuSignature = signature;
}

// Only open http/https URLs in the system browser — prevents javascript:,
// file:, custom-protocol, and other potentially dangerous scheme abuse.
function openExternalSafe(url: string): void {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:' || protocol === 'http:') shell.openExternal(url);
  } catch { /* malformed URL — ignore */ }
}

// The app's own built renderer directory — the root the app:// handler serves
// from, and the only files renderer navigations may reach.
const APP_DIST_DIR = path.join(__dirname, '../dist');

// True if the navigation target is the app itself: the Vite dev server in dev, or
// the app's own custom-scheme origin (app://dayglance, any path/query/hash — the
// tray uses ?tray=1) in production. Used to block renderer-initiated navigations
// to external origins (defense-in-depth against XSS). Production no longer loads
// via file://, so that branch is gone; the app:// origin is the trusted one.
function isSameAppOrigin(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (DEV && parsed.origin === new URL(VITE_DEV_SERVER_URL).origin) return true;
    if (parsed.protocol === `${APP_SCHEME}:` && parsed.host === APP_HOST) return true;
    return false;
  } catch { return false; }
}

// ── Window state persistence ─────────────────────────────────────────────────
interface WindowState { x?: number; y?: number; width: number; height: number; maximized: boolean; }

function winStatePath() { return path.join(app.getPath('userData'), 'window-state.json'); }

function loadWindowState(): WindowState {
  try {
    const data = JSON.parse(fs.readFileSync(winStatePath(), 'utf-8')) as WindowState;
    if (typeof data.width === 'number' && typeof data.height === 'number') return data;
  } catch { /* first launch or corrupt file — use defaults */ }
  return { width: 1280, height: 800, maximized: false };
}

function saveWindowState(state: WindowState): void {
  try { fs.writeFileSync(winStatePath(), JSON.stringify(state)); } catch { /* ignore */ }
}

// ── Window background theme ──────────────────────────────────────────────────
// A BrowserWindow's backing surface is WHITE by default, and it shows whenever
// the window is visible before the renderer's first paint — the startup white
// flash (worst when the 10s fallback show fires before ready-to-show on a slow
// cold start). Dark-mode is renderer state (localStorage), which the main
// process can't read, so the renderer reports theme changes over IPC and we
// persist them here for the NEXT launch's window creation. First launch ever
// falls back to the OS theme. Colors match theme-init.js / the app shell.
const WINDOW_THEME_FILE = () => path.join(app.getPath('userData'), 'window-theme.json');
const DARK_BG = '#1f2937';
const LIGHT_BG = '#ffffff';

function windowBackgroundColor(): string {
  try {
    const raw = fs.readFileSync(WINDOW_THEME_FILE(), 'utf-8');
    const parsed = JSON.parse(raw) as { darkMode?: boolean };
    if (typeof parsed.darkMode === 'boolean') return parsed.darkMode ? DARK_BG : LIGHT_BG;
  } catch { /* first launch or unreadable — fall through to OS theme */ }
  return nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG;
}

ipcMain.on('window:set-theme', (_event, darkMode: unknown) => {
  const dark = !!darkMode;
  try {
    fs.writeFileSync(WINDOW_THEME_FILE(), JSON.stringify({ darkMode: dark }));
  } catch { /* best-effort — worst case the next launch uses the OS theme */ }
  // Update live surfaces too, so resize exposure mid-session matches the theme.
  for (const win of BrowserWindow.getAllWindows()) {
    win.setBackgroundColor(dark ? DARK_BG : LIGHT_BG);
  }
});

ipcMain.on('application-menu:set-labels', (event, labels: unknown) => {
  if (event.sender !== live(mainWindow)?.webContents || !isApplicationMenuLabels(labels)) return;
  updateApplicationMenu(labels);
});

function createWindow(): BrowserWindow {
  const saved = loadWindowState();
  didCreateMainWindow = true;
  logStartup('createWindow: called');

  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...(saved.x != null && saved.y != null ? { x: saved.x, y: saved.y } : {}),
    show: false,
    backgroundColor: windowBackgroundColor(),
    minWidth: 800,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 12, y: 8 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Track the last non-maximized bounds so we can restore them correctly.
  let normalBounds = { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
  const trackBounds = () => {
    const win = live(mainWindow);
    if (win && !win.isMaximized() && !win.isMinimized()) normalBounds = win.getBounds();
  };
  mainWindow.on('resize', trackBounds);
  mainWindow.on('move', trackBounds);
  mainWindow.on('close', (event) => {
    // Closing hides on macOS, and on Windows while "Keep running in the
    // background" is on (backgroundMode.ts); otherwise it closes.
    if (closeAction({ platform: process.platform, isQuitting, keepRunning: desktopSettings.keepRunning }) === 'hide') {
      event.preventDefault();
      const win = live(mainWindow);
      if (!win) return;
      if (process.platform === 'win32') {
        saveWindowState({ ...normalBounds, maximized: win.isMaximized() });
      }
      // Hiding a window that's in native macOS fullscreen strands its fullscreen
      // Space as an empty black screen — leave fullscreen first, then hide once
      // the transition completes.
      if (win.isFullScreen()) {
        win.once('leave-full-screen', () => live(mainWindow)?.hide());
        win.setFullScreen(false);
      } else {
        win.hide();
      }
      noteFirstBackgroundHide();
      return;
    }
    saveWindowState({ ...normalBounds, maximized: live(mainWindow)?.isMaximized() ?? false });
    // On Windows the hidden tray popup is a second window, so window-all-closed
    // never fires: a real close (background mode off) quits from here.
    if (quitOnMainWindowClose({ platform: process.platform, isQuitting, trayPresent: tray != null })) {
      setImmediate(() => app.quit());
    }
  });

  if (saved.maximized) mainWindow.maximize();

  // Show the window only after the renderer has painted its first frame,
  // preventing the white screen that appears when the window is shown before
  // React has had a chance to render anything.
  //
  // Safety net: if ready-to-show never fires (a renderer that fails to load or
  // paint), force the window visible after a grace period rather than leaving an
  // invisible process the user can only find in Task Manager. A visible window —
  // even blank — is reportable; a silent one is the "installed but never
  // launched" black hole. The timeout is long enough never to race a normal
  // startup. Both paths are logged so dayglance-startup.log shows which fired.
  const SHOW_FALLBACK_MS = 10_000;
  let shown = false;
  // Crash recovery can recreate a window that was hidden when its renderer
  // died (macOS closed-to-tray). That recreate must not surface the window,
  // so it sets suppressNextMainShow and this consumes it: the renderer comes
  // back alive but invisible, exactly as the user left it.
  const suppressShow = suppressNextMainShow;
  suppressNextMainShow = false;
  const showOnce = (why: string) => {
    if (shown) return;
    shown = true;
    if (suppressShow) {
      logStartup(`main window show suppressed after hidden-recreate (${why})`);
      return;
    }
    logStartup(`main window show (${why})`);
    live(mainWindow)?.show();
  };
  const fallbackShow = setTimeout(() => showOnce('fallback-timeout'), SHOW_FALLBACK_MS);
  mainWindow.once('ready-to-show', () => { clearTimeout(fallbackShow); showOnce('ready-to-show'); });

  // Startup diagnostics — high-signal failure events written to the startup log.
  mainWindow.webContents.on('did-finish-load', () => logStartup('main window did-finish-load'));
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) =>
    logStartup(`did-fail-load: code=${code} "${desc}" url=${url}`));
  // Crash recovery (rendererRecovery.ts holds the tested decision ladder):
  // reload the surviving window on the first qualifying crash, recreate on a
  // second within the window, then stop. A crashed renderer leaves a window
  // isDestroyed() calls healthy, so without this the app is a blank frame
  // whose save pass and tray pushes are silently dead.
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    logStartup(`render-process-gone: reason=${details.reason} exitCode=${details.exitCode}`);
    const decision = decideRecovery({
      reason: details.reason, isQuitting, attempts: mainRecoveryAttempts, now: Date.now(),
    });
    mainRecoveryAttempts = decision.attempts;
    if (decision.action === 'ignore' || decision.action === 'give-up') {
      if (decision.action === 'give-up') logStartup('crash recovery: giving up (crash loop)');
      return;
    }
    // Deferred so a crash arriving a moment before quit re-checks the flag
    // after before-quit has had the chance to set it.
    setTimeout(() => {
      if (isQuitting) return;
      const win = live(mainWindow);
      if (!win) return;
      logStartup(`crash recovery: ${decision.action}`);
      if (decision.action === 'reload') {
        win.webContents.reload();
      } else if (decision.action === 'load-url') {
        win.loadURL(DEV ? VITE_DEV_SERVER_URL : APP_BASE_URL);
      } else {
        // recreate: destroy the zombie first, and keep a hidden window hidden.
        suppressNextMainShow = !win.isVisible();
        win.destroy();
        createWindow();
      }
    }, 250);
  });
  mainWindow.webContents.on('preload-error', (_e, preloadPath, err) =>
    logStartup(`preload-error: ${preloadPath}: ${err?.message ?? err}`));

  if (DEV) {
    // concurrently starts vite and electron together, so the first load can
    // beat the dev server and fail with ERR_CONNECTION_REFUSED. A failed dev
    // load used to leave the window white forever; keep retrying until the
    // server comes up (also covers vite restarts). ERR_ABORTED (-3) is a
    // superseded navigation, not a server failure — never retry those.
    mainWindow.webContents.on('did-fail-load', (_e, code, _desc, url) => {
      if (code === -3 || !url?.startsWith(VITE_DEV_SERVER_URL)) return;
      setTimeout(() => {
        logStartup(`dev server load failed (${code}) — retrying`);
        mainWindow?.loadURL(VITE_DEV_SERVER_URL);
      }, 1000);
    });
    mainWindow.loadURL(VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadURL(APP_BASE_URL);
  }

  // Only the main window also supports validated note links.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isNoteAppUri(url)) {
      shell.openExternal(url).catch(() => { /* No registered note app. */ });
    } else {
      openExternalSafe(url);
    }
    return { action: 'deny' };
  });

  // Prevent the renderer from navigating away from the app origin.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isSameAppOrigin(url)) event.preventDefault();
  });

  return mainWindow;
}

function createTrayWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 320,
    height: 560,
    show: false,
    backgroundColor: windowBackgroundColor(),
    frame: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (DEV) {
    win.loadURL(`${VITE_DEV_SERVER_URL}?tray=1`);
  } else {
    win.loadURL(`${APP_BASE_URL}?tray=1`);
  }

  // After every (re)load, re-push cached reminders once React has mounted and
  // registered its onReminders listener. 800ms is enough for the renderer to
  // finish hydrating; focus state self-corrects within 1s so no re-push needed.
  win.webContents.on('did-finish-load', () => {
    setTimeout(() => { pushRemindersToTray(); pushCurrentTaskToTray(); pushTrayVisibilityToTray(); }, 800);
  });

  // Tray crash recovery, same ladder as the main window. The popup's
  // accidental self-healing (tray:data-changed reload) only works while the
  // MAIN renderer is alive to emit a save pass; this handler covers the case
  // where the tray dies alone or both are down. Recreate is safe here: the
  // popup is created hidden by design, and the cached pushes re-send on
  // did-finish-load above.
  win.webContents.on('render-process-gone', (_e, details) => {
    logStartup(`tray render-process-gone: reason=${details.reason} exitCode=${details.exitCode}`);
    const decision = decideRecovery({
      reason: details.reason, isQuitting, attempts: trayRecoveryAttempts, now: Date.now(),
    });
    trayRecoveryAttempts = decision.attempts;
    if (decision.action === 'ignore' || decision.action === 'give-up') {
      if (decision.action === 'give-up') logStartup('tray crash recovery: giving up (crash loop)');
      return;
    }
    setTimeout(() => {
      if (isQuitting) return;
      const tw = live(trayWindow);
      if (!tw) return;
      logStartup(`tray crash recovery: ${decision.action}`);
      if (decision.action === 'reload') {
        tw.webContents.reload();
      } else if (decision.action === 'load-url') {
        tw.loadURL(DEV ? `${VITE_DEV_SERVER_URL}?tray=1` : `${APP_BASE_URL}?tray=1`);
      } else {
        const wasVisible = tw.isVisible();
        tw.destroy();
        trayWindow = createTrayWindow();
        if (wasVisible) setTrayVisible(false); // popup positioning is show-time logic; reopen from the tray icon
      }
    }, 250);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isSameAppOrigin(url)) event.preventDefault();
  });

  // Hide when the user clicks outside the popup; reload if state changed while it was open
  win.on('blur', () => {
    if (win.isDestroyed()) return;
    if (win.isVisible()) lastTrayBlurHideAt = Date.now();
    win.hide();
    setTrayVisible(false);
    if (trayNeedsReload) {
      trayNeedsReload = false;
      win.webContents.reload();
    }
  });

  return win;
}

// Position the tray popup against the tray icon (trayPopup.ts): under the
// macOS menu-bar icon, above the icon on a bottom Windows taskbar, clamped to
// the work area of the display the icon is on. When the icon's bounds are
// unavailable/zero — which happens if the menu-bar item failed to render, e.g.
// an icon that didn't load — it falls back to the corner of the primary work
// area where the tray lives instead of the (0,0) top-left corner.
function positionTrayPopup(tw: BrowserWindow, iconBounds?: Electron.Rectangle): void {
  const { width, height } = tw.getBounds();
  const usable = iconBounds && iconBounds.width > 0 && iconBounds.height > 0;
  const display = usable
    ? screen.getDisplayNearestPoint({ x: iconBounds.x, y: iconBounds.y })
    : screen.getPrimaryDisplay();
  const { x, y } = popupPosition(usable ? iconBounds : null, { width, height }, display.workArea, {
    // macOS: flush under the menu bar, as before; Windows: a small gap off the taskbar.
    gap: process.platform === 'darwin' ? 0 : 8,
    platform: process.platform,
  });
  tw.setPosition(x, y);
}

// The tray icon image. macOS: the app mark as a 22pt template image, so the
// menu bar tints it (trayIcon.ts). Windows: a mark drawn for the notification
// area (scripts/gen-tray-icons.mjs, electron/resources/tray/), not the app
// icon shrunk: that is thin strokes which smear into a faint, off-centre
// outline at 16px. tray.ico holds every size from 100% to 300% display
// scale, so Windows picks the exact one; the PNGs are the fallback.
function windowsTrayImage(): Electron.NativeImage | null {
  const dir = app.isPackaged
    ? path.join(process.resourcesPath, 'tray')
    : path.join(process.cwd(), 'electron/resources/tray');
  const ico = nativeImage.createFromPath(path.join(dir, 'tray.ico'));
  if (!ico.isEmpty()) return ico;
  const image = nativeImage.createEmpty();
  for (const [scaleFactor, px] of WINDOWS_TRAY_SCALES) {
    const rep = nativeImage.createFromPath(path.join(dir, `tray-${px}.png`));
    if (!rep.isEmpty()) image.addRepresentation({ scaleFactor, width: px, height: px, buffer: rep.toPNG() });
  }
  if (image.isEmpty()) {
    console.error('[tray] tray icon failed to load from', dir);
    return null;
  }
  return image;
}

function trayImage(): Electron.NativeImage {
  if (process.platform !== 'darwin') {
    const image = windowsTrayImage();
    if (image) return image;
  }
  const srcPath = DEV
    ? path.join(process.cwd(), 'public/icon-512.png')
    : path.join(__dirname, '../dist/icon-512.png');
  const rawIcon = nativeImage.createFromPath(srcPath);
  if (rawIcon.isEmpty()) console.error('[tray] tray icon failed to load from', srcPath);
  if (process.platform !== 'darwin') return rawIcon.resize({ width: 16, height: 16, quality: 'best' });
  // Downsample the high-res app icon to a 19pt mark (38 px), place it in the
  // menu bar's 22pt image (44 px), centred across and 1pt below centre, and tell Electron it's a @2x image so macOS
  // renders it at 22 logical points (trayIcon.ts). setTemplateImage makes it
  // white on dark bars, dark on light bars.
  const glyphPx = MENU_BAR_GLYPH_PT * 2, canvasPx = MENU_BAR_PT * 2;
  let icon = rawIcon;
  try {
    const glyph = rawIcon.resize({ width: glyphPx, height: glyphPx, quality: 'best' }).toBitmap();
    const mark = padSquareBitmap(glyph, glyphPx, canvasPx, MENU_BAR_GLYPH_DROP_PT * 2);
    const padded = nativeImage.createFromBitmap(mark, { width: canvasPx, height: canvasPx, scaleFactor: 2 });
    if (!padded.isEmpty()) {
      icon = padded;
      menuBarMark = mark;
    }
  } catch (err) {
    console.error('[tray] menu-bar icon could not be sized; using the app icon as is', err);
  }
  icon.setTemplateImage(true);
  return icon;
}

function createTray(): void {
  trayBaseImage = trayImage();
  tray = new Tray(trayBaseImage);
  tray.setToolTip('dayGLANCE');
  trayWindow = createTrayWindow();

  // Left-click: toggle the Glance popup; clear any pending reminder indicator.
  tray.on('click', (_event, bounds) => {
    const tw = live(trayWindow);
    if (!tw) return;
    if (tw.isVisible()) { tw.hide(); setTrayVisible(false); return; }
    // Windows: the click that just blurred the popup closed is this click.
    if (process.platform === 'win32' && isClickAfterBlurHide(Date.now(), lastTrayBlurHideAt)) return;
    positionTrayPopup(tw, bounds && bounds.width > 0 ? bounds : tray?.getBounds());
    trayIndicatorOn = false;
    refreshTrayTitle();
    tw.show();
    tw.focus();
    setTrayVisible(true);
    pushRemindersToTray();
    pushCurrentTaskToTray();
  });

  // Right-click: native Open / Quit menu. When the MCP listener is bound, the
  // menu also names the current tier and offers the §6.5 kill switch — this
  // path is pure main-process (runIntegrationsTransition), so it works with
  // NO window at all: no main window, no popup, no relay to drop.
  tray.on('right-click', () => {
    const gates = mcpGates(integrationsConfig);
    const template: Electron.MenuItemConstructorOptions[] = [
      { label: 'Open dayGLANCE', click: () => showMainWindow() },
    ];
    if (gates.bound) {
      template.push(
        { type: 'separator' },
        { label: mcpIndicator(gates).label, enabled: false },
        { label: 'Turn off MCP server', click: () => killMcpServer() },
      );
    }
    // A downloaded update installs on quit anyway; this is the way to take it
    // now for someone whose window stays closed to the tray.
    const readyVersion = appUpdater?.readyVersion();
    if (readyVersion) {
      template.push(
        { type: 'separator' },
        { label: `Restart to update to ${readyVersion}`, click: () => { appUpdater?.install(); } },
      );
    }
    template.push({ type: 'separator' }, { label: 'Quit', click: () => app.quit() });
    tray?.popUpContextMenu(Menu.buildFromTemplate(template));
  });
}

// Allowed HTTP methods for the proxy — covers CalDAV/WebDAV needs.
const PROXY_ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'PROPFIND', 'MKCOL', 'REPORT', 'OPTIONS']);

// The SSRF policy (ranges, the never-exemptible set, grant bookkeeping, the
// allow/deny/consent decision) is pure and tested in proxyUrlPolicy.ts. This
// block owns only what cannot be pure: DNS, the grant file, and the dialog.
//
// Before issue #1642 this was a flat block on every private range, which made a
// self-hosted GLANCEvault unreachable from the desktop app specifically: a LAN
// box, a Docker host, or a Tailscale node (CGNAT 100.64.0.0/10 plus ULA
// fd7a:115c:a1e0::/48) all landed in it, while Android, iOS and the browser
// build reached the same server fine. Private addresses are still refused by
// default; the user can now grant ONE origin at a time, and only from the
// explicit button that reaches requestProxyTrust() below. That includes a vault
// on this very machine (localhost), which is grantable per PORT and carries its
// own dialog copy: permitting the vault on :8080 grants nothing to whatever else
// is listening locally. Link-local and the unspecified address stay refused
// outright. See proxyUrlPolicy.ts for why each line of that is where it is.

const TRUSTED_HOSTS_FILE = 'proxy-trusted-hosts.json';
function trustedHostsPath(): string {
  return path.join(app.getPath('userData'), TRUSTED_HOSTS_FILE);
}

let trustedHosts: TrustedHostsFile = defaultTrustedHosts();

// A file that is missing, unreadable or corrupt yields NO grants. Failing that
// direction forgets a consent (the user re-grants with one click); failing the
// other way would invent one.
function loadTrustedHosts(): void {
  try {
    if (!fs.existsSync(trustedHostsPath())) return;
    trustedHosts = parseTrustedHosts(fs.readFileSync(trustedHostsPath(), 'utf-8'));
  } catch (err) {
    console.error('[dayGLANCE] proxy trusted-hosts file could not be read:', err);
    trustedHosts = defaultTrustedHosts();
  }
}

function saveTrustedHosts(): void {
  try {
    writeFileAtomicSync(trustedHostsPath(), JSON.stringify(trustedHosts, null, 2));
  } catch (err) {
    console.error('[dayGLANCE] Failed to save the proxy trusted-hosts file:', err);
  }
}

// Every A/AAAA record for a host, or the literal itself when the host is already
// an IP. Resolving EVERY record is what closes the bypass where a public
// hostname also carries an internal record.
async function resolveHostAddresses(host: string): Promise<string[]> {
  if (nodeNet.isIP(host)) return [host];
  // dns.lookup (not dns.resolve) goes through the OS resolver, which is what
  // makes Tailscale MagicDNS names such as host.tailnet.ts.net resolve at all.
  const addresses = await dns.promises.lookup(host, { all: true });
  return addresses.map(({ address }) => address);
}

// Throws on refusal; the message becomes the proxy's 400 body. `isRedirect`
// marks a redirect target, which no grant can unlock.
async function validateProxyUrl(urlString: string, isRedirect = false): Promise<void> {
  const key = hostKeyOf(urlString);
  if (!key) {
    // Unparseable or a non-http(s) scheme. decideProxyUrl tells the two apart,
    // so the reason wording stays in one place.
    const decision = decideProxyUrl({ urlString, resolvedAddresses: [], trusted: trustedHosts });
    throw new Error(decision.kind === 'deny' ? decision.reason : 'Invalid URL');
  }

  let resolvedAddresses: string[];
  try {
    resolvedAddresses = await resolveHostAddresses(key.host);
  } catch {
    throw new Error('DNS resolution failed');
  }

  const decision = decideProxyUrl({ urlString, resolvedAddresses, trusted: trustedHosts, isRedirect });
  if (decision.kind === 'allow') return;
  // 'needs-consent' is a refusal HERE. The proxy never raises a dialog of its
  // own: a 60-second background sync poll must not be able to put a modal on
  // screen, and a prompt the user did not ask for is one they click through.
  // The renderer turns this reason into the "Allow this address" affordance,
  // which calls proxy-trust:request and re-runs the connection test.
  throw new Error(decision.kind === 'deny' ? decision.reason : 'Private/reserved address');
}

// The consent step, reached ONLY from the proxy-trust:request IPC below, which
// the Cloud Sync settings form invokes on an explicit button press. Returns
// whether the origin is now granted.
async function requestProxyTrust(urlString: string, rawLabels: unknown): Promise<{ ok: boolean; reason?: string }> {
  const key = hostKeyOf(urlString);
  if (!key) return { ok: false, reason: 'Invalid URL' };

  let resolvedAddresses: string[];
  try {
    resolvedAddresses = await resolveHostAddresses(key.host);
  } catch {
    return { ok: false, reason: 'DNS resolution failed' };
  }

  const check = canRequestConsent(urlString, resolvedAddresses);
  if (!check.ok) return { ok: false, reason: check.reason };

  const origin = formatHostKey(check.key);
  const parent = live(mainWindow);
  // Translated chrome from the renderer; the origin and the resolved addresses
  // are appended HERE, positionally, so no label can reorder or suppress them.
  const labels = sanitizeConsentLabels(rawLabels);
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    buttons: [labels.cancel, labels.allow],
    defaultId: 0,
    cancelId: 0,
    title: labels.title,
    message: `${labels.question}\n\n${origin}`,
    detail: [
      `${labels.resolvesTo} ${check.addresses.join(', ')}`,
      check.loopback ? labels.warningLoopback : labels.warning,
      labels.scope,
    ].join('\n\n'),
  };
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  if (response !== 1) return { ok: false, reason: 'Permission declined.' };

  trustedHosts = grantTrustedHost(trustedHosts, {
    ...check.key,
    grantedAt: new Date().toISOString(),
    addresses: check.addresses,
  });
  saveTrustedHosts();
  logStartup(`proxy trust: granted ${origin}`);
  return { ok: true };
}

// The three grant IPCs. `request` is the only path that can raise the consent
// dialog, and the Cloud Sync settings form is its only caller, on a button press.
ipcMain.handle('proxy-trust:request', async (_event, url: unknown, labels: unknown) => {
  if (typeof url !== 'string') return { ok: false, reason: 'Invalid URL' };
  return requestProxyTrust(url, labels);
});

ipcMain.handle('proxy-trust:list', () =>
  trustedHosts.hosts.map((h) => ({
    origin: formatHostKey(h),
    host: h.host,
    protocol: h.protocol,
    port: h.port,
    grantedAt: h.grantedAt,
    addresses: h.addresses,
  })),
);

ipcMain.handle('proxy-trust:revoke', (_event, origin: unknown) => {
  if (typeof origin !== 'string') return { ok: false };
  const key = hostKeyOf(origin);
  if (!key) return { ok: false };
  trustedHosts = revokeTrustedHost(trustedHosts, key);
  saveTrustedHosts();
  return { ok: true };
});

// Whether this URL is currently blocked as a private address, and whether a
// grant could unlock it. The connection test calls this BEFORE probing, so the
// user is told what actually stopped the request instead of seeing the proxy's
// synthetic 400 reported as "the vault rejected the request".
ipcMain.handle('proxy-trust:inspect', async (_event, url: unknown) => {
  if (typeof url !== 'string') return { blocked: false };
  const key = hostKeyOf(url);
  if (!key) return { blocked: false };
  let resolvedAddresses: string[];
  try {
    resolvedAddresses = await resolveHostAddresses(key.host);
  } catch {
    return { blocked: false }; // a DNS failure is the probe's story to tell
  }
  const decision = decideProxyUrl({ urlString: url, resolvedAddresses, trusted: trustedHosts });
  if (decision.kind === 'allow') return { blocked: false };
  if (decision.kind === 'needs-consent') {
    return { blocked: true, canGrant: true, origin: formatHostKey(decision.key), addresses: decision.addresses };
  }
  return { blocked: true, canGrant: false, origin: formatHostKey(key), reason: decision.reason };
});

// Proxy outbound HTTP requests from the renderer (via IPC, origin-independent) so
// WebDAV/CalDAV/vault sync reach servers that don't send CORS headers for the
// renderer origin. Invoked through ipcRenderer.invoke('proxy-fetch'), so it is
// unaffected by the file:// → app:// origin switch — it never reads the origin.
// (Vault SSE does NOT use this path: the proxy buffers the whole body via
// response.text() below, which can't stream text/event-stream; SSE uses a direct
// renderer fetch from the app:// origin instead.)
//
// When the sync proxy is ON, requests here are issued from the DEDICATED
// `sync-proxy` session (see the sync-proxy section below) instead of net.fetch's
// default session, so the user's outbound proxy server is scoped to its own
// partition: sync requests connect through it, and everything else (vault SSE,
// AI, weather) keeps using the default session. That is UNAFFECTED BY THIS
// SETTING, which is not the same claim as "direct" — those requests still
// follow the OS proxy settings. It is why OFF uses net.fetch UNCHANGED: the
// default session already follows the OS proxy, and that is how people on a
// corporate proxy sync today.
type GuardedFetchInit = Parameters<typeof net.fetch>[1];
type GuardedFetchResponse = Awaited<ReturnType<typeof net.fetch>>;

// Send a request and follow its redirects by hand, re-running the SSRF guard
// on every hop. net.fetch and session.fetch follow redirects themselves but
// would NOT re-run validateProxyUrl on the target: a public URL could 302 to
// http://127.0.0.1/… and bypass the guard. The caller validates the first URL.
// Resolves to null after too many redirects; a refused hop throws.
async function fetchFollowingGuardedRedirects(
  send: (target: string, init: GuardedFetchInit) => Promise<GuardedFetchResponse>,
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | null,
  signal: AbortSignal,
): Promise<GuardedFetchResponse | null> {
  const MAX_REDIRECTS = 5;
  let currentUrl = url;
  let currentMethod = method;
  let currentBody = body;
  for (let hop = 0; ; hop++) {
    // Built in proxyFetchInit.ts: manual redirects, and the HTTP cache kept
    // out of it so a sync read is what the server holds now (#2409).
    const response = await send(currentUrl, proxyFetchInit(currentMethod, headers, currentBody, signal));
    // Not a 3xx, or a 3xx without a Location — this is the final response.
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!location) return response;
    if (hop >= MAX_REDIRECTS) return null;
    const nextUrl = new URL(location, currentUrl).toString();
    await validateProxyUrl(nextUrl, true); // re-validate the redirect target (throws)
    // Mirror fetch's method-rewrite semantics: 303 always, and 301/302 on POST,
    // switch to a bodyless GET; other redirects preserve method and body.
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
      currentMethod = 'GET';
      currentBody = null;
    }
    currentUrl = nextUrl;
  }
}

ipcMain.handle('proxy-fetch', async (_event, method: string, url: string, headers: Record<string, string>, body: string | null) => {
  const upperMethod = (method ?? '').toUpperCase();
  if (!PROXY_ALLOWED_METHODS.has(upperMethod)) {
    return { status: 400, ok: false, statusText: 'Bad Request', body: 'Method not allowed' };
  }
  try { await validateProxyUrl(url); } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Invalid URL';
    // The reason rides in statusText as well as the body: callers that only
    // report "status statusText" (the WebDAV providers' test and sync errors)
    // would otherwise blame the server for a 400 it never sent (#2024).
    return { status: 400, ok: false, statusText: msg, body: msg };
  }
  // Read the transport ONCE for the whole request, so a settings change
  // mid-redirect cannot make one hop go through the proxy and the next around
  // it. Resolved here, not inside `send`: a per-hop call would re-read the
  // config on every hop and the redirect loop runs up to five times.
  const transport = transportFor(syncProxyConfig);
  const send = (target: string, init: GuardedFetchInit) =>
    transport === 'proxy-session'
      ? getSyncProxySession().fetch(target, init)
      : net.fetch(target, init);
  // 30-second hard timeout — neither net.fetch nor session.fetch has a built-in
  // one, so a slow or unresponsive WebDAV server (e.g. a home server that went
  // offline) would hold the cloudSyncInProgressRef lock indefinitely, silently
  // blocking every subsequent 60-second poll until the app is force-quit.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetchFollowingGuardedRedirects(send, url, upperMethod, headers, body, controller.signal);
    if (!response) {
      return { status: 0, ok: false, statusText: 'Too many redirects', body: '', headers: { etag: null } };
    }
    const text = await response.text();
    return { status: response.status, ok: response.ok, statusText: response.statusText, body: text, headers: { etag: response.headers.get('etag') || null } };
  } catch (e: unknown) {
    const isAbort = e instanceof Error && e.name === 'AbortError';
    const msg = isAbort ? 'Sync request timed out (server did not respond within 30 s)' : (e instanceof Error ? e.message : 'Network error');
    return { status: 0, ok: false, statusText: msg, body: '', headers: { etag: null } };
  } finally {
    clearTimeout(timeoutId);
  }
});

// A custom (OpenAI-compatible) AI endpoint that sends no CORS headers for the
// app's origin, asked from here instead of the renderer (#2536). The renderer
// asks first and comes here only when its own request failed the way a CORS
// refusal fails (src/utils/aiTransport.js), so a local server that does send
// the headers is never routed through this.
//
// It is NOT the sync funnel above, on purpose:
//   - The SSRF guard is the same one and runs the same way, with no dialog: a
//     private address nobody granted is answered `refused`, and the renderer
//     keeps its own error. This handler grants nothing.
//   - It uses the default session, never the sync proxy's: the sync proxy
//     covers sync traffic only (syncProxySettings.ts), and AI never went
//     through it.
//   - Its timeout is a model's, not a sync poll's: an answer that thinks
//     first can take minutes. The caller's cancel reaches it through
//     `ai-fetch:abort`, by the id the renderer chose.
//   - GET (the model list) and POST (a completion) only.
const AI_FETCH_METHODS = new Set(['GET', 'POST']);
const AI_FETCH_TIMEOUT_MS = 5 * 60_000;
const AI_FETCH_ID = /^[A-Za-z0-9-]{1,64}$/;
const aiFetchControllers = new Map<string, AbortController>();

function stringHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') out[name] = value;
  }
  return out;
}

ipcMain.handle('ai-fetch', async (_event, id: unknown, method: unknown, url: unknown, headers: unknown, body: unknown) => {
  if (typeof id !== 'string' || !AI_FETCH_ID.test(id) || aiFetchControllers.has(id)) {
    return { refused: 'Invalid request id' };
  }
  const upperMethod = typeof method === 'string' ? method.toUpperCase() : '';
  if (!AI_FETCH_METHODS.has(upperMethod)) return { refused: 'Method not allowed' };
  if (typeof url !== 'string') return { refused: 'Invalid URL' };
  if (body != null && typeof body !== 'string') return { refused: 'Only a text body is sent' };
  try { await validateProxyUrl(url); } catch (e: unknown) {
    return { refused: e instanceof Error ? e.message : 'Invalid URL' };
  }

  const controller = new AbortController();
  aiFetchControllers.set(id, controller);
  let timedOut = false;
  const timeoutId = setTimeout(() => { timedOut = true; controller.abort(); }, AI_FETCH_TIMEOUT_MS);
  try {
    const send = (target: string, init: GuardedFetchInit) => net.fetch(target, init);
    const response = await fetchFollowingGuardedRedirects(
      send, url, upperMethod, stringHeaders(headers), (body as string | null) ?? null, controller.signal,
    );
    if (!response) return { status: 0, error: 'Too many redirects' };
    const text = await response.text();
    return { status: response.status, statusText: response.statusText, body: text };
  } catch (e: unknown) {
    const isAbort = e instanceof Error && e.name === 'AbortError';
    if (isAbort && !timedOut) return { aborted: true };
    const msg = isAbort ? 'The AI endpoint did not answer within 5 minutes' : (e instanceof Error ? e.message : 'Network error');
    return { status: 0, error: msg };
  } finally {
    clearTimeout(timeoutId);
    aiFetchControllers.delete(id);
  }
});

ipcMain.handle('ai-fetch:abort', (_event, id: unknown) => {
  if (typeof id === 'string') aiFetchControllers.get(id)?.abort();
});

// ── Sync proxy (outbound proxy server) ──────────────────────────────────────
// A user-configured HTTP/HTTPS/SOCKS5 proxy that the proxy-fetch funnel above
// connects through. Pure logic lives in syncProxySettings.ts (tested); this
// block owns what cannot be pure: the file, the dedicated session and the IPC.
// That file's header documents what the proxy covers (the proxy-fetch funnel,
// never vault SSE or AI), why OFF stays on net.fetch, and how it interacts with
// the SSRF guard above. There are no credentials: this version stores no
// secret, so there is no password file and no auth handler.

const SYNC_PROXY_FILE = 'sync-proxy-settings.json';
function syncProxyPath(): string {
  return path.join(app.getPath('userData'), SYNC_PROXY_FILE);
}

let syncProxyConfig: SyncProxyConfig = defaultSyncProxyConfig();

// Fail-safe load: missing, unreadable or corrupt means OFF, never a half-known
// proxy — the failure direction forgets the proxy, it never invents one
// (mirrors loadTrustedHosts above).
function loadSyncProxySettings(): void {
  try {
    if (!fs.existsSync(syncProxyPath())) return;
    const raw = fs.readFileSync(syncProxyPath(), 'utf-8');
    syncProxyConfig = parseSyncProxySettingsFile(raw);
    // A pre-release build wrote proxy credentials here. Parsing drops them, but
    // dropping them from memory would leave the password in the file, so
    // rewrite it once on startup rather than waiting for the next save.
    if (fileCarriesCredentials(raw)) saveSyncProxySettings();
  } catch (err) {
    console.error('[dayGLANCE] sync-proxy settings file could not be read:', err);
    syncProxyConfig = defaultSyncProxyConfig();
  }
}

function saveSyncProxySettings(): void {
  try {
    writeFileAtomicSync(syncProxyPath(), JSON.stringify(syncProxyConfig, null, 2));
  } catch (err) {
    console.error('[dayGLANCE] Failed to save the sync-proxy settings file:', err);
  }
}

// The dedicated in-memory session every proxy-fetch request is issued from.
// session.fetch keeps the net.fetch surface (same init, same Response) while
// binding the request to THIS partition instead of the default session all
// windows share — so the user's proxy applies to sync requests only, and vault
// SSE / AI / weather (renderer fetches on the default session) stay direct.
// cache:false: the callers track ETags themselves; no Chromium HTTP cache in
// between. Created lazily, and only while the feature is on, so an app that
// never enables the proxy never creates it at all.
let syncProxySession: Electron.Session | null = null;
function getSyncProxySession(): Electron.Session {
  if (!syncProxySession) {
    syncProxySession = session.fromPartition('sync-proxy', { cache: false });
  }
  return syncProxySession;
}

// Apply the given config (default: the live one) to the dedicated session.
// When OFF this creates nothing and touches nothing — those requests go out
// through net.fetch on the default session, exactly as before this feature —
// except that a session already created by an earlier enable is reset, so a
// stale proxy can never be picked up again without being configured first.
async function applySyncProxySettings(config: SyncProxyConfig = syncProxyConfig): Promise<void> {
  if (!config.enabled) {
    if (syncProxySession) await syncProxySession.setProxy({ mode: 'direct' });
    return;
  }
  await getSyncProxySession().setProxy({
    mode: 'fixed_servers',
    proxyRules: proxyRulesFor(config),
    proxyBypassRules: bypassRulesFor(config),
  });
  logStartup(`sync proxy: ${config.scheme}://${config.host}:${config.port}`);
}

// Settings IPC. `get` is a read and carries no sender discipline (like
// local-integrations:get); `set` is the mainWindow-only write: validated,
// applied to the session FIRST, then committed to the file — so a rejected
// setProxy never leaves the file claiming a proxy the session is not using.
ipcMain.handle('sync-proxy:get', () => snapshotFor(syncProxyConfig));

ipcMain.handle('sync-proxy:set', async (event, raw: unknown) => {
  if (event.sender !== live(mainWindow)?.webContents) return { ok: false, reason: 'Unauthorized sender' };
  const parsed = parseSyncProxyConfig(raw);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  try {
    await applySyncProxySettings(parsed.config);
  } catch (err) {
    console.error('[dayGLANCE] Failed to apply the sync proxy:', err);
    return { ok: false, reason: 'Failed to apply the proxy settings' };
  }
  syncProxyConfig = parsed.config;
  saveSyncProxySettings();
  return { ok: true, snapshot: snapshotFor(syncProxyConfig) };
});

// Dock badge — macOS only
ipcMain.on('set-badge-count', (_event, count: number) => {
  if (process.platform === 'darwin') app.setBadgeCount(count);
});

// A running focus or HyperGlance countdown (src/utils/backgroundTimers.js) asks
// for its window's timers at full speed while hidden or covered, and gives them
// back when it stops (#2623). Only the sender's own window.
ipcMain.on('window:set-background-throttling', (event, allowed: unknown) => {
  const contents = event.sender;
  if (!contents.isDestroyed()) contents.setBackgroundThrottling(allowed !== false);
});

// Escape → leave native (green-button) fullscreen. macOS doesn't do this by
// default; the renderer sends this only for an Escape no modal/editor consumed
// (see src/hooks/useFullscreenEscape.js). No-op when the window isn't fullscreen.
ipcMain.on('window:exit-fullscreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false);
});

// Tray popup requests the main window to show and navigate to a specific location.
// This is a user action and must never silently vanish: when the main window is
// gone (closed on non-macOS) OR a zombie (renderer crashed, which live() cannot
// see because the window is not destroyed), recreate it and deliver the
// navigation once the fresh renderer has loaded. Mirrors the second-instance
// recreate branch, plus the zombie destroy that branch does not need.
ipcMain.on('tray:open-main', (_event, payload: unknown) => {
  live(trayWindow)?.hide();
  setTrayVisible(false);
  const mw = live(mainWindow);
  if (mw && !mw.webContents.isCrashed()) {
    mw.show();
    mw.focus();
    mw.webContents.send('tray:navigate', payload);
    return;
  }
  if (mw) mw.destroy();
  const win = createWindow();
  win.webContents.once('did-finish-load', () => {
    const fresh = live(mainWindow);
    if (!fresh) return;
    fresh.show();
    fresh.focus();
    fresh.webContents.send('tray:navigate', payload);
  });
});

// Tray sends background mutations (e.g. toggle-complete) to the main window without showing it.
// Fire-and-forget BY DESIGN at this hop: delivery is confirmed end-to-end by
// the tray:action-applied ack below, and the tray treats silence past its
// timeout as failure. A liveness check here would be redundant and, for a
// crashed renderer, wrong (live() cannot see a zombie).
ipcMain.on('tray:background-action', (_event, payload: unknown) => {
  live(mainWindow)?.webContents.send('tray:background-action', payload);
});

// The main renderer reports an action applied; relay to the tray popup so it
// settles its pending map (src/utils/trayActionAcks.js).
ipcMain.on('tray:action-applied', (_event, ackId: unknown) => {
  live(trayWindow)?.webContents.send('tray:action-applied', ackId);
});

// Reminder indicator: show/clear the dot next to the tray icon.
ipcMain.on('tray:set-indicator', (_event, on: boolean) => {
  trayIndicatorOn = on;
  refreshTrayTitle();
});

// Last-known reminder list — re-sent to the tray popup after a reload or on show,
// so reminders aren't lost when the tray reloads in the background.
let lastKnownReminders: unknown = [];

function pushRemindersToTray() {
  if (Array.isArray(lastKnownReminders) && lastKnownReminders.length > 0) {
    live(trayWindow)?.webContents.send('tray:reminders', lastKnownReminders);
  }
}

// Last-known in-progress task — re-sent to the tray popup after a reload or on show.
let lastKnownCurrentTask: unknown = null;

function pushCurrentTaskToTray() {
  live(trayWindow)?.webContents.send('tray:current-task', lastKnownCurrentTask);
}

// Last-known popup visibility. The main process is the authority here — it owns
// every show/hide call site below — so the renderer never has to infer it from
// document.visibilityState.
//
// The popup is created hidden (createTrayWindow passes show: false), so false is
// the correct initial value. Cached and re-pushed on did-finish-load for the
// same reason as the reminder list: the popup reloads in the background, and a
// reload that lands while it is open must not leave the renderer believing it is
// hidden until the next transition.
let lastKnownTrayVisible = false;

function pushTrayVisibilityToTray() {
  live(trayWindow)?.webContents.send('tray:visibility', lastKnownTrayVisible);
}

// Single choke point for the popup's visibility so no show/hide path can update
// the window without telling the renderer.
function setTrayVisible(visible: boolean) {
  lastKnownTrayVisible = visible;
  pushTrayVisibilityToTray();
}

// Reminder list: cache + forward to tray popup whenever it changes.
ipcMain.on('tray:push-reminders', (_event, reminders: unknown) => {
  lastKnownReminders = reminders;
  live(trayWindow)?.webContents.send('tray:reminders', reminders);
});

// Current task: cache + forward to tray popup whenever it changes.
ipcMain.on('tray:push-current-task', (_event, task: unknown) => {
  lastKnownCurrentTask = task;
  live(trayWindow)?.webContents.send('tray:current-task', task);
});

// Focus state: update menu bar countdown and forward to tray popup.
ipcMain.on('tray:push-focus-state', (_event, state: { active: boolean; secondsRemaining: number; phase?: string; running?: boolean; totalSeconds?: number }) => {
  if (state.active) {
    const m = Math.floor(state.secondsRemaining / 60);
    const s = state.secondsRemaining % 60;
    trayFocusTitle = `${m}:${s.toString().padStart(2, '0')}`;
    trayFocusState = {
      phase: state.phase ?? 'work',
      secondsRemaining: state.secondsRemaining,
      totalSeconds: state.totalSeconds ?? state.secondsRemaining,
      running: state.running !== false,
    };
  } else {
    trayFocusTitle = '';
    trayFocusState = null;
  }
  refreshTrayTitle();
  live(trayWindow)?.webContents.send('tray:focus-state', state);
});

// Background settings: keep running in the tray (Windows) and open at login
// (macOS, Windows). Main-window only; the page shows them in Settings → General.
// Open at login is read back from the OS, which the user can change outside
// the app (System Settings > Login Items, Task Manager > Startup apps).
function backgroundSettingsView() {
  let report: { openAtLogin?: boolean; status?: string } | null = null;
  if (supportsBackgroundSettings(process.platform)) {
    try { report = app.getLoginItemSettings(loginItemQuery(process.platform)); } catch { report = null; }
  }
  const login = openAtLoginState(report, desktopSettings.openAtLogin);
  return {
    supported: supportsBackgroundSettings(process.platform),
    keepRunningSupported: supportsKeepRunning(process.platform),
    keepRunning: desktopSettings.keepRunning,
    openAtLogin: login.openAtLogin,
    openAtLoginNeedsApproval: login.needsApproval,
  };
}

ipcMain.handle('shell:get-background-settings', (event) => {
  if (event.sender !== live(mainWindow)?.webContents) return null;
  return backgroundSettingsView();
});

ipcMain.handle('shell:set-background-settings', (event, patch: unknown) => {
  if (event.sender !== live(mainWindow)?.webContents) return null;
  if (!supportsBackgroundSettings(process.platform) || !patch || typeof patch !== 'object') return backgroundSettingsView();
  const p = patch as Record<string, unknown>;
  if (typeof p.keepRunning === 'boolean' && supportsKeepRunning(process.platform)) {
    desktopSettings = { ...desktopSettings, keepRunning: p.keepRunning };
  }
  // Compared with what the OS reports, not the file: a login item the user
  // removed in System Settings must be re-addable from here.
  if (typeof p.openAtLogin === 'boolean' && p.openAtLogin !== backgroundSettingsView().openAtLogin) {
    try {
      app.setLoginItemSettings(loginItemSettings(process.platform, p.openAtLogin));
      desktopSettings = { ...desktopSettings, openAtLogin: p.openAtLogin };
    } catch (err) {
      logStartup(`open at login could not be changed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  saveDesktopSettings(app.getPath('userData'), desktopSettings);
  return backgroundSettingsView();
});

// Global hotkey: show tray popup and focus quick-add input.
ipcMain.handle('hotkey:register', (_event, accelerator: string) => {
  if (registeredHotkey) {
    try { globalShortcut.unregister(registeredHotkey); } catch { /* ignore */ }
    registeredHotkey = null;
  }
  if (!accelerator) return true;
  const ok = globalShortcut.register(accelerator, () => {
    const tw = live(trayWindow);
    if (!tw) return;
    if (tw.isVisible()) { tw.hide(); setTrayVisible(false); return; }
    positionTrayPopup(tw, tray?.getBounds());
    trayIndicatorOn = false;
    refreshTrayTitle();
    tw.show();
    tw.focus();
    setTrayVisible(true);
    pushRemindersToTray();
    pushCurrentTaskToTray();
    tw.webContents.send('tray:focus-quick-add');
  });
  if (ok) registeredHotkey = accelerator;
  return ok;
});

// Global hotkey: show and focus the main app window.
ipcMain.handle('hotkey:register-main-window', (_event, accelerator: string) => {
  if (registeredMainWindowHotkey) {
    try { globalShortcut.unregister(registeredMainWindowHotkey); } catch { /* ignore */ }
    registeredMainWindowHotkey = null;
  }
  if (!accelerator) return true;
  const ok = globalShortcut.register(accelerator, () => showMainWindow());
  if (ok) registeredMainWindowHotkey = accelerator;
  return ok;
});

// Keep tray popup in sync: reload it in the background whenever persisted data
// changes. Driven by 'tray:data-changed' — emitted once per save pass from the
// main window — and NOT by 'ws:push-state', which is the Stream Deck broadcast.
// That channel re-fires every 15 s off the renderer's clock tick (currentTime is
// in its dependency array), so it reloaded the popup four times a minute with
// identical data; it also omits slices the tray renders (recycle bin, daily
// notes, areas, GTD frames), so some real edits never reached the tray at all.
// The save pass covers both, and carries no clock dependency.
ipcMain.on('tray:data-changed', (event) => {
  const tw = live(trayWindow);
  if (!tw) return;
  if (event.sender === tw.webContents) return;
  if (tw.isVisible()) {
    trayNeedsReload = true;
  } else {
    if (trayReloadTimer) clearTimeout(trayReloadTimer);
    // 500ms for user saves; stretched while MCP writes are recent, so an
    // agent writing at the §4.3 rate limit coalesces to one reload after the
    // storm instead of one per write. See electron/trayReloadPolicy.ts.
    trayReloadTimer = setTimeout(() => {
      trayReloadTimer = null;
      live(trayWindow)?.webContents.reload();
    }, trayReloadDebounceMs(Date.now(), lastMcpWriteAt));
  }
});

// Native macOS "About dayGLANCE" panel. macOS builds it from the bundle's
// Info.plist, but setAboutPanelOptions lets us override the copyright and add
// contact/website lines via the credits field (rendered below the copyright).
// applicationName/version are left to Info.plist so they stay in sync with the
// build (CFBundleShortVersionString + CFBundleVersion).
app.setAboutPanelOptions({
  copyright: 'Copyright © 2026 GLANCE Apps',
  // credits is a plain string (Electron doesn't accept an attributed/RTF value
  // here), so the URLs render as readable, copyable text rather than links.
  credits: [
    'Support: support@glance-apps.com',
    'Web: https://www.glance-apps.com/',
    'Privacy: https://www.glance-apps.com/dayglance/privacy',
    'Terms: https://www.glance-apps.com/eula',
  ].join('\n'),
});

// Single-instance lock: only one dayGLANCE process may run at a time. A second
// launch would race for the fixed 7892 WebSocket port and the window-state file,
// so if we can't get the lock another instance already owns it — quit, and let
// that primary instance surface its window via the 'second-instance' handler.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  // A second launch (including the Start menu while dayGLANCE sits in the
  // tray) surfaces the window, recreating it if there is no live one.
  app.on('second-instance', () => showMainWindow());
}

// One-time origin storage migration (file:// → app://dayglance).
//
// Browser storage is PARTITIONED BY ORIGIN. Switching the renderer from file:// to
// app:// gave the app a fresh, empty localStorage bucket, orphaning every existing
// user's data under the old file:// origin (it booted empty and rehydrated from
// iCloud — effective local data loss). This copies the old file:// localStorage
// into the app:// bucket ONCE, before the main window loads, so existing users keep
// their data after the switch. Conflict rule: file:// wins (the user's original
// local data is authoritative), applied a single time and then flagged done.
//
// IndexedDB is deliberately NOT migrated: it holds only origin-bound, generally
// non-extractable CryptoKeys (which cannot be moved across origins by any means and
// are re-derived from the sync passphrase on the next sync) plus minor caches
// (durable intents outbox, Obsidian dir handle). So after migration a user may see
// a one-time passphrase prompt to re-cache sync keys — expected, not data loss.
const STORAGE_MIGRATION_FLAG = '.origin-migrated-file-to-app-v1';

// Read a whole origin's localStorage as a plain object, robustly (index iteration
// avoids Storage-method name collisions). Runs in the page's main world.
const READ_LOCALSTORAGE_JS =
  'JSON.stringify((function(){var o={};for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);o[k]=localStorage.getItem(k);}return o;})())';

async function migrateFileToAppStorage(): Promise<void> {
  const flagPath = path.join(app.getPath('userData'), STORAGE_MIGRATION_FLAG);
  if (fs.existsSync(flagPath)) return;

  const bridgePath = path.join(APP_DIST_DIR, 'storage-bridge.html');
  if (!fs.existsSync(bridgePath)) return; // build without the bridge — skip safely

  const mkHidden = () => new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });

  try {
    // 1) READ the old file:// localStorage from a blank file:// document. All
    //    file:// documents share one localStorage bucket, so this sees exactly what
    //    the old file://…/index.html build wrote — without booting the app.
    const reader = mkHidden();
    let dump = '{}';
    try {
      await reader.loadFile(bridgePath); // file:// origin
      dump = await reader.webContents.executeJavaScript(READ_LOCALSTORAGE_JS);
    } finally {
      if (!reader.isDestroyed()) reader.destroy();
    }

    let fileData: Record<string, string> = {};
    try { fileData = JSON.parse(dump) || {}; } catch { fileData = {}; }
    const keys = Object.keys(fileData);
    if (keys.length === 0) {
      // Nothing under file:// (fresh install / already-migrated machine) — flag done.
      fs.writeFileSync(flagPath, new Date().toISOString());
      return;
    }

    // 2) WRITE into the app:// localStorage. Only keys that do NOT already exist in
    //    the target are set (app://-only keys are left intact regardless). This is
    //    IDENTICAL to "file:// wins" on a true first run (the target bucket is empty,
    //    so every file:// key is written), but makes a RETRY non-destructive: if a
    //    previous launch migrated but crashed before writing the done-flag, the retry
    //    must not clobber newer app:// data the running app has since written with the
    //    stale file:// snapshot. Skipping already-present keys makes retries purely
    //    additive. Same session as the main window, so the writes are visible to it
    //    immediately.
    const writer = mkHidden();
    try {
      await writer.loadURL(APP_BASE_URL + 'storage-bridge.html'); // app://dayglance origin
      await writer.webContents.executeJavaScript(
        `(function(){var d=${JSON.stringify(fileData)};for(var k in d){if(localStorage.getItem(k)===null){localStorage.setItem(k,d[k]);}}return true;})()`,
      );
    } finally {
      if (!writer.isDestroyed()) writer.destroy();
    }

    fs.writeFileSync(flagPath, new Date().toISOString());
    console.info(`[migrate] copied ${keys.length} localStorage keys file:// → app://dayglance`);
  } catch (err) {
    // Never block startup, and do NOT flag done on failure — retry next launch.
    console.error('[migrate] file:// → app:// storage migration failed:', err);
  }
}

// ── Local integrations: Stream Deck + MCP (spec §6.2/§6.3, Phase 5a) ────────
// Every DECISION (migration, tier resolution, consent transitions, listener
// reconciliation) lives in localIntegrations.ts, pure and unit-tested. This
// block owns only what cannot be pure: file I/O, listener lifecycle, and IPC.

const LOCAL_INTEGRATIONS_FILE = 'local-integrations.json';
function integrationsConfigPath(): string {
  return path.join(app.getPath('userData'), LOCAL_INTEGRATIONS_FILE);
}

let integrationsConfig: LocalIntegrationsConfig = defaultIntegrationsConfig();
let wsServerHandle: WebSocketServer | null = null;
let mcpServerHandle: http.Server | null = null;
let streamDeckStatus: { running: boolean; error: string | null } = { running: false, error: null };
let mcpStatus: { running: boolean; error: string | null } = { running: false, error: null };

// Created on first MCP start and reused across stop/start cycles: the bridge
// registers an ipcMain listener (restarting must not stack another one), and
// a long-lived gate + idempotency store mean toggling the port cannot be used
// to reset rate-limit strikes or the write-replay window.
let mcpBridge: HostBridge | null = null;
let mcpWriteGate: WriteGate | null = null;
let mcpIdempotencyStore: WriteToolDeps['store'] | null = null;

function saveIntegrationsConfig(): void {
  try {
    fs.writeFileSync(integrationsConfigPath(), JSON.stringify(integrationsConfig, null, 2));
  } catch (err) {
    console.error('[dayGLANCE] Failed to save local-integrations config:', err);
  }
}

// MUST run before migrateFileToAppStorage(): that migration stamps its
// done-flag even on a FRESH install, so reading the prior-install evidence
// after it would make every fresh install look like an upgrade and switch
// Stream Deck on for users who never had it (§6.2 inverted).
function loadOrMigrateIntegrationsConfig(): void {
  const cfgPath = integrationsConfigPath();

  // Read the file; every decision about the CONTENT is pure and tested
  // (localIntegrations.ts). A file that exists but cannot be read maps to ''
  // (unparseable), so it takes the same corrupt-recovery path below.
  let fileContent: string | null = null;
  if (fs.existsSync(cfgPath)) {
    try {
      fileContent = fs.readFileSync(cfgPath, 'utf-8');
    } catch (err) {
      console.error('[dayGLANCE] local-integrations config could not be read:', err);
      fileContent = '';
    }
  }

  // Any userData artifact only a previous RUN could have written. The startup
  // log is deliberately not usable here — initStartupLog() already created it
  // for THIS run at module load.
  const priorInstallEvidence =
    fs.existsSync(winStatePath()) ||
    fs.existsSync(WINDOW_THEME_FILE()) ||
    fs.existsSync(path.join(app.getPath('userData'), STORAGE_MIGRATION_FLAG));

  const result = recoverFromConfigFile(fileContent, priorInstallEvidence);
  integrationsConfig = result.config;
  if (result.action === 'use') return;

  if (result.corrupt) {
    // A corrupt file is not a choice the user made: MCP fails closed (the
    // migration never enables it), but Stream Deck re-migrates from the
    // evidence so existing users keep their buttons. Preserve the corrupt
    // file rather than overwriting it in place — it is the only record of
    // what the user actually had.
    const asidePath = `${cfgPath}.corrupt`;
    try {
      fs.rmSync(asidePath, { force: true }); // Windows rename refuses to overwrite
      fs.renameSync(cfgPath, asidePath);
      logStartup('local integrations: config unreadable; preserved as local-integrations.json.corrupt');
      console.error(
        `[dayGLANCE] local-integrations.json was unreadable. It was preserved as ${asidePath} and the Stream Deck migration re-ran.`,
      );
    } catch (err) {
      console.error('[dayGLANCE] Failed to move the corrupt local-integrations config aside:', err);
    }
  }

  saveIntegrationsConfig();
  logStartup(
    `local integrations: config ${result.corrupt ? 'recovered from corrupt file' : 'created'} ` +
    `(streamDeck ${integrationsConfig.streamDeck.enabled ? 'ON — upgrade migration' : 'off — fresh install'})`,
  );
}

// ── Multi-user flag for the MCP tool schemas ─────────────────────────────────
// A per-device toggle that lives in RENDERER state (unlike the consent tiers,
// which main owns in local-integrations.json), so the renderer pushes it here:
// once on mount and again on every change. It gates the EXISTENCE of
// create_task's assignee_id argument and the dayglance_list_users tool, both
// evaluated per request by the §3.7 server factory — a toggle mid-session
// changes the schema on the client's very next request, never a stale one.
// Only the flag crosses the IPC boundary; the user roster stays renderer-side.
let mcpMultiUserEnabled = false;

function registerMcpMultiUserHandler(): void {
  ipcMain.on('mcp:multi-user-enabled', (event, enabled: unknown) => {
    // Same sender discipline as mcpRendererBridge: only the main window's
    // live state is authoritative (the tray popup holds a stale snapshot).
    if (event.sender !== live(mainWindow)?.webContents) return;
    mcpMultiUserEnabled = enabled === true;
  });
}

// ── §4.3 write journal — session-scoped BY DESIGN ────────────────────────────
// Module scope in the main process (never on the McpServer instance, §3.7,
// never on disk): it covers the runaway-agent case, so dying with the process
// is correct. All decisions live in mcpJournal.ts and @glance-apps/mcp-host,
// pure and tested.
let mcpJournalEntries: JournalEntry[] = [];

function recordMcpJournal(record: JournalRecord): void {
  mcpJournalEntries = appendJournalEntry(mcpJournalEntries, record, new Date().toISOString());
  pushMcpJournal();
}

function pushMcpJournal(): void {
  const snapshot = buildJournalSnapshot(mcpJournalEntries);
  for (const win of [live(mainWindow), live(trayWindow)]) {
    win?.webContents.send('mcp-journal:changed', snapshot);
  }
}

function registerMcpJournalHandlers(): void {
  ipcMain.handle('mcp-journal:get', () => buildJournalSnapshot(mcpJournalEntries));
  // Bulk undo (§4.3): reverse every session MCP write, applied by the main
  // window's renderer through taskMutations.js applyUndoOps — the same store
  // layer as any write, so sync, GLANCEintents, and tray:data-changed all
  // engage. The journal clears only on a confirmed application.
  ipcMain.handle('mcp-journal:undo-all', async () => {
    if (mcpJournalEntries.length === 0) return { ok: false, error: 'No MCP changes to undo.' };
    if (!mcpBridge) return { ok: false, error: 'The dayGLANCE window is not available.' };
    const plan = buildUndoPlan(mcpJournalEntries);
    const r = await mcpBridge.request('undo_mcp_writes', { ops: plan.ops }, 10_000);
    if (!r.ok) return { ok: false, error: r.error.message };
    mcpJournalEntries = [];
    pushMcpJournal();
    const data = r.data as { undone?: number; skipped?: number };
    return { ok: true, undone: data?.undone ?? plan.count, skipped: data?.skipped ?? 0 };
  });
  // Per-task undo: reverse every journal entry for ONE task, back to its
  // state before MCP first touched it. Same pipeline as undo-all — filter
  // the FULL journal by group key, reverse chronologically, apply through
  // the renderer's applyUndoOps — so an undone create still becomes a
  // recycle-bin move. Only the undone task's entries leave the journal;
  // the rest stay undoable (each entry's before-state is self-contained).
  ipcMain.handle('mcp-journal:undo-task', async (_event, groupKey: unknown) => {
    if (typeof groupKey !== 'string' || groupKey.length === 0) {
      return { ok: false, error: 'No task specified.' };
    }
    const subset = mcpJournalEntries.filter((e) => undoGroupKey(e.op) === groupKey);
    if (subset.length === 0) return { ok: false, error: 'No MCP changes to undo for this task.' };
    if (!mcpBridge) return { ok: false, error: 'The dayGLANCE window is not available.' };
    const plan = buildUndoPlan(subset);
    const r = await mcpBridge.request('undo_mcp_writes', { ops: plan.ops }, 10_000);
    if (!r.ok) return { ok: false, error: r.error.message };
    mcpJournalEntries = mcpJournalEntries.filter((e) => undoGroupKey(e.op) !== groupKey);
    pushMcpJournal();
    const data = r.data as { undone?: number; skipped?: number };
    return { ok: true, undone: data?.undone ?? plan.count, skipped: data?.skipped ?? 0 };
  });
}

function pushIntegrationsStatus(): void {
  const snapshot = integrationsSnapshot();
  // The tray gets the same push (§6.5): its listener-state display is LIVE
  // over IPC, deliberately outside the popup's stale data-snapshot cycle.
  for (const win of [live(mainWindow), live(trayWindow)]) {
    win?.webContents.send('local-integrations:status', snapshot);
  }
  refreshTrayTitle();
}

function startStreamDeckListener(): void {
  if (wsServerHandle) return;
  streamDeckStatus = { running: false, error: null };
  const wss = createWsServer(() => live(mainWindow));
  wsServerHandle = wss;
  wss.on('listening', () => {
    streamDeckStatus = { running: true, error: null };
    pushIntegrationsStatus();
  });
  wss.on('error', (err: NodeJS.ErrnoException) => {
    // Loud, specific, and no port-scan fallback — same posture as MCP (§3.4).
    streamDeckStatus = {
      running: false,
      error: err.code === 'EADDRINUSE'
        ? `Port ${WS_PORT} is already in use by another process. The Stream Deck plugin expects this exact port, so dayGLANCE will not pick another one. Quit the conflicting process, then toggle Stream Deck support off and on.`
        : `Stream Deck listener failed: ${err.code ?? err.message ?? 'unknown error'}`,
    };
    pushIntegrationsStatus();
  });
}

function stopStreamDeckListener(): void {
  const wss = wsServerHandle;
  wsServerHandle = null;
  streamDeckStatus = { running: false, error: null };
  if (wss) {
    for (const client of wss.clients) client.terminate();
    wss.close();
  }
  pushIntegrationsStatus();
}

function startMcpListener(): void {
  if (mcpServerHandle) return;
  if (!mcpGates(integrationsConfig).bound) return; // off means off: no port bound (§6.3)

  const resolved = resolveMcpPort(integrationsConfig.mcp.portOverride);
  if (!resolved.ok) {
    mcpStatus = { running: false, error: resolved.reason };
    pushIntegrationsStatus();
    return;
  }

  if (!mcpBridge) mcpBridge = createRendererBridge(() => live(mainWindow));
  if (!mcpWriteGate) mcpWriteGate = createWriteGate();
  if (!mcpIdempotencyStore) mcpIdempotencyStore = createIdempotencyStore();
  // Resolved on the machine, never inferred from the client (§5.3).
  const mcpTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  // Getter, read per request: settings-driven rotation invalidates the old
  // token on the very next request, no restart involved.
  const mcpToken = () => integrationsConfig.mcp.token ?? '';

  mcpStatus = { running: false, error: null };
  const srv = startMcpServer({
    token: mcpToken,
    portOverride: integrationsConfig.mcp.portOverride,
    readDeps: {
      bridge: mcpBridge,
      now: Date.now,
      timeZone: mcpTimeZone,
      // §6.3 device-calendar tier, settings-backed (this closure replaced the
      // DAYGLANCE_MCP_CALENDAR env var — tool code unchanged, as designed).
      includeNativeEvents: () => mcpGates(integrationsConfig).includeNative,
      multiUserEnabled: () => mcpMultiUserEnabled,
    },
    // dayglance_list_mcp_writes (#2321): the journal read back, per call, so
    // a write or an undo shows on the next read. Rides the read tier.
    journalDeps: {
      entries: () => mcpJournalEntries,
      timeZone: mcpTimeZone,
    },
    writeDeps: {
      bridge: mcpBridge,
      gate: mcpWriteGate,
      store: mcpIdempotencyStore,
      token: mcpToken,
      // §6.3 writes opt-in, settings-backed (replaced DAYGLANCE_MCP_WRITES).
      includeWrites: () => mcpGates(integrationsConfig).includeWrites,
      multiUserEnabled: () => mcpMultiUserEnabled,
      noteMcpWrite: () => { lastMcpWriteAt = Date.now(); },
      // §4.3 write journal (Phase 5b): session-scoped record + tray surface.
      journal: recordMcpJournal,
      // §4.3: repeated rate-limit violations auto-disable writes with a
      // notification. Fires exactly once, on the disable edge.
      onWritesDisabled: () => {
        console.error('[dayGLANCE] MCP writes auto-disabled after repeated rate-limit violations.');
        if (Notification.isSupported()) {
          new Notification({
            title: 'dayGLANCE MCP writes disabled',
            body: 'An MCP client repeatedly exceeded the write rate limit. Writes stay off until you turn them back on from the lightning-bolt button in dayGLANCE.',
          }).show();
        }
        // The bolt buttons' red dot state: push so it appears live, not on
        // the next unrelated status change.
        pushIntegrationsStatus();
      },
      now: Date.now,
      timeZone: mcpTimeZone,
    },
  });
  if (!srv) {
    // startMcpServer already logged why; mirror it into settings.
    mcpStatus = { running: false, error: 'MCP server could not start. See the startup log for details.' };
    pushIntegrationsStatus();
    return;
  }
  mcpServerHandle = srv;
  srv.on('listening', () => {
    mcpStatus = { running: true, error: null };
    syncDiscoveryFile();
    pushIntegrationsStatus();
  });
  srv.on('error', (err: NodeJS.ErrnoException) => {
    // The §3.4 loud collision: named port, no scan, shown in settings.
    mcpStatus = { running: false, error: describeBindFailure(resolved.port, err) };
    pushIntegrationsStatus();
  });
}

// ── §3.4 discovery file ──────────────────────────────────────────────────────
// {port, token} where the bridge looks, so direct-download setups need no
// manual configuration. Kept in lockstep with the listener: written on bind,
// rewritten when the token rotates, removed on unbind. MAS builds write
// nothing (discoveryFilePath returns null there): manual token only, per the
// Phase 0.5 findings.
function syncDiscoveryFile(): void {
  const filePath = discoveryFilePath(process.platform, process.env, homedir(), process.mas === true);
  if (!filePath) return;
  try {
    if (mcpStatus.running && mcpGates(integrationsConfig).bound) {
      const resolved = resolveMcpPort(integrationsConfig.mcp.portOverride);
      if (!resolved.ok) return;
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, discoveryPayload(resolved.port, integrationsConfig.mcp.token ?? ''), { mode: 0o600 });
    } else {
      fs.rmSync(filePath, { force: true });
    }
  } catch (err) {
    logStartup(`discovery file sync failed at ${filePath}: ${String((err as Error).message)}`);
  }
}

function stopMcpListener(onClosed?: () => void): void {
  const srv = mcpServerHandle;
  mcpServerHandle = null;
  mcpStatus = { running: false, error: null };
  syncDiscoveryFile();
  pushIntegrationsStatus();
  if (!srv) { onClosed?.(); return; }
  srv.close(() => { onClosed?.(); });
  // Destroy live connections (idle keep-alives, open SSE streams) so the port
  // is actually released now — close() alone waits on them indefinitely, which
  // would make a port-change restart race its own rebind.
  srv.closeAllConnections();
}

function integrationsSnapshot() {
  const resolved = resolveMcpPort(integrationsConfig.mcp.portOverride);
  return {
    config: integrationsConfig,
    gates: mcpGates(integrationsConfig),
    ports: {
      streamDeck: WS_PORT,
      mcpDefault: DEFAULT_MCP_PORT,
      mcpEffective: resolved.ok ? resolved.port : null,
    },
    status: {
      streamDeck: streamDeckStatus,
      mcp: {
        ...mcpStatus,
        // §4.3 auto-disable state, straight from the gate (the long-lived
        // authority — it survives listener stop/start deliberately). Drives
        // the bolt buttons' red dot; presentation reads it, never sets it.
        writesAutoDisabled: mcpWriteGate?.writesDisabled() ?? false,
      },
    },
  };
}

// The one transition entry point, shared by the settings/tray IPC handler and
// the tray icon's native context menu (the §6.5 kill switch path that needs
// no window at all). Config-owning, so it never routes through a renderer.
function runIntegrationsTransition(action: TransitionAction): { ok: true } | { ok: false; error: string } {
  const result = applyIntegrationsTransition(integrationsConfig, action, {
    nowIso: () => new Date().toISOString(),
    generateToken: generateMcpToken,
    resolvePort: resolveMcpPort,
  });
  if (!result.ok) return { ok: false, error: result.error };
  const effects = listenerEffects(integrationsConfig, result.config);
  integrationsConfig = result.config;
  saveIntegrationsConfig();
  if (effects.streamDeck === 'start') startStreamDeckListener();
  else if (effects.streamDeck === 'stop') stopStreamDeckListener();
  if (effects.mcp === 'start') startMcpListener();
  else if (effects.mcp === 'stop') stopMcpListener();
  else if (effects.mcp === 'restart') stopMcpListener(() => startMcpListener());
  // Token rotation changes no listener state (the token is a live getter),
  // but the §3.4 discovery file carries the token, so keep it in lockstep.
  syncDiscoveryFile();
  pushIntegrationsStatus();
  return { ok: true };
}

/** The §6.5 kill switch: MCP off (port unbinds; writes drop with the tier). */
function killMcpServer(): void {
  const r = runIntegrationsTransition({ type: 'set-mcp-read-tier', tier: 'off' });
  if (!r.ok) console.error('[dayGLANCE] MCP kill switch failed:', r.error);
}

function registerLocalIntegrationsHandlers(): void {
  ipcMain.handle('local-integrations:get', () => integrationsSnapshot());
  ipcMain.handle('local-integrations:transition', (_event, action: unknown) => {
    const result = runIntegrationsTransition(action as TransitionAction);
    if (!result.ok) return result;
    return { ok: true, snapshot: integrationsSnapshot() };
  });
  // The user's way back from the §4.3 auto-disable without a restart, which
  // would drop the session journal and with it the undo (#2664). Not a config
  // transition: the state is the gate's, for this process only.
  ipcMain.handle('local-integrations:reenable-mcp-writes', () => {
    mcpWriteGate?.reset();
    pushIntegrationsStatus();
    return { ok: true };
  });
}

app.whenReady().then(async () => {
  // A doomed second instance may still reach 'ready' before app.quit() takes
  // effect; bail before creating any windows so it never steals the port/state.
  if (!gotSingleInstanceLock) return;
  logStartup('app ready');
  // Content Security Policy — applied to every response the renderer loads.
  // script-src 'self': only scripts from the app bundle (no inline scripts, no eval).
  //   Under app://, 'self' is the app://dayglance origin (was the null file:// origin).
  // style-src 'self' 'unsafe-inline': Tailwind generates inline styles at runtime.
  // connect-src 'self' https:: allows XHR/fetch/SSE to any https origin — the vault
  //   (/sync, /intents, /events SSE, /salt, /blobs) on its direct renderer fetch,
  //   plus AI APIs and CalDAV. (WebDAV/CalDAV/vault sync still go via the IPC proxy,
  //   which is not subject to CSP; only vault SSE needs the direct-fetch allowance.)
  //   Note: an http (non-TLS) vault would be blocked here — the vault must be https.
  // img-src 'self' data: blob:: covers favicons, base64 images, and blob URLs.
  // object-src / base-uri 'none': closes classic plugin and base-tag injection vectors.
  const CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' https:",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // DEV: leave the vite dev server's responses alone. The strict CSP breaks
    // dev in two ways — script-src 'self' blocks the inline react-refresh
    // preamble ("@vitejs/plugin-react can't detect preamble" → every module
    // throws → permanent white screen), and connect-src without ws: would
    // block the HMR websocket. The dev origin is trusted localhost only;
    // packaged builds never hit this branch and keep the full CSP.
    if (DEV && details.url.startsWith(VITE_DEV_SERVER_URL)) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [CSP],
      },
    });
  });

  // Serve the built renderer from the custom app:// origin. Maps app://dayglance/…
  // requests to files in dist/ (with SPA fallback to index.html for client
  // routes), replacing the old file:// load. Custom-scheme responses do not pass
  // through onHeadersReceived, so the CSP is set on the document response here too
  // (belt-and-braces alongside the <meta> CSP baked into index.html). The IPC
  // proxy (proxy-fetch) is untouched by this — it never depended on the origin.
  protocol.handle(APP_SCHEME, async (request) => {
    const isFile = (p: string): boolean => {
      try { return fs.statSync(p).isFile(); } catch { return false; }
    };
    const resolved = resolveAppRequest(APP_DIST_DIR, request.url, isFile);
    if (resolved.status !== 200 || !resolved.filePath) {
      return new Response(resolved.status === 403 ? 'Forbidden' : 'Not found', {
        status: resolved.status,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    try {
      const data = await fs.promises.readFile(resolved.filePath);
      const headers: Record<string, string> = { 'Content-Type': resolved.contentType || 'application/octet-stream' };
      // Only the HTML document needs the CSP header; assets inherit nothing from it.
      if (resolved.contentType?.startsWith('text/html')) headers['Content-Security-Policy'] = CSP;
      return new Response(data, { status: 200, headers });
    } catch {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  });

  // Recover data stranded under the old file:// origin BEFORE the app loads, so it
  // boots with the migrated localStorage. The protocol handler above must already
  // be registered (the writer window loads app://). Awaited so createWindow() sees
  // the migrated data; failures are swallowed inside and never block startup.
  // Local-integrations config load + the §6.2 one-time Stream Deck migration.
  // Ordering is load-bearing: migrateFileToAppStorage() below stamps its
  // done-flag even on a fresh install, and that flag is one of the
  // prior-install signals — so this MUST read the evidence first.
  loadOrMigrateIntegrationsConfig();
  loadTrustedHosts();
  // Sync proxy: load the settings file and apply it to the dedicated session
  // BEFORE any window exists, so no sync request can race the proxy into
  // effect. A missing or corrupt file means off, and the apply is a no-op then
  // — sync keeps going out through net.fetch on the default session.
  loadSyncProxySettings();
  // A saved proxy that cannot be applied must not stop the app from starting:
  // nothing would be left to show a window or fix the setting. Treat it as
  // off for this run (sync takes the pre-feature path, net.fetch on the
  // default session) and leave the file alone, so the user's settings are
  // still there to correct. Same direction as the loader: a failure forgets
  // the proxy, it never invents one.
  try {
    await applySyncProxySettings();
  } catch (err) {
    console.error('[dayGLANCE] The saved sync proxy could not be applied; sync proxy is off for this run:', err);
    syncProxyConfig = { ...syncProxyConfig, enabled: false };
  }

  logStartup('storage migration: start');
  await migrateFileToAppStorage();
  // Before any window exists: the preload reads speech support synchronously
  // as the renderer boots (electron/preload.ts), so the handler must be there.
  registerSpeechHandlers();
  // The same holds for Apple Intelligence (electron/intelligence.ts).
  registerIntelligenceHandlers();
  logStartup('storage migration: done');

  desktopSettings = loadDesktopSettings(app.getPath('userData'));
  // An open-at-login start on Windows stays in the tray (backgroundMode.ts);
  // createWindow consumes the flag, so later recreates show as usual.
  if (hasTray(process.platform) && launchedHidden(process.platform, process.argv)) {
    logStartup('started at login: main window stays hidden');
    suppressNextMainShow = true;
  }
  createWindow();
  // Both local listeners are settings-gated (§6.2, Phase 5a): the Stream Deck
  // toggle is ON for upgraded installs via the migration above, and the MCP
  // listener binds only when a read tier was enabled through the consent flow
  // — startMcpListener() no-ops otherwise, so off means no port bound at all.
  // The DAYGLANCE_MCP_DEV/TOKEN/PORT/CALENDAR/WRITES env vars are gone; the
  // config file is the sole source.
  registerLocalIntegrationsHandlers();
  registerMcpJournalHandlers();
  registerMcpMultiUserHandler();
  // §7 compile-out: the Claude Desktop setup module is EXCLUDED from MAS
  // packaging (electron-builder mas.files filter), so it loads dynamically
  // and its absence is a clean no-op, never a crash. The renderer's setup
  // button is likewise eliminated from the MAS bundle at build time.
  // The catch distinguishes the two ways this can fail. On MAS the module is
  // genuinely absent and that is the design, so it stays quiet. ANY OTHER
  // failure means the ipcMain handler was never registered, and the renderer's
  // invoke will reject rather than return — so log it instead of swallowing it.
  // A bare catch here made a real failure indistinguishable from the intended
  // MAS no-op, on the one code path whose entire job is to be diagnosable.
  import('./mcpDesktopSetup.js')
    .then((m) => m.registerMcpDesktopSetup(() => {
      // Read at click time, not at registration: the port override and the
      // token both change while the app runs, and a rotated token written into
      // Claude Desktop's config would otherwise be stale on arrival.
      const resolved = resolveMcpPort(integrationsConfig.mcp.portOverride);
      const token = integrationsConfig.mcp.token;
      return resolved.ok && token ? { port: resolved.port, token } : null;
    }))
    .catch((err: NodeJS.ErrnoException) => {
      if (err?.code === 'ERR_MODULE_NOT_FOUND' || err?.code === 'MODULE_NOT_FOUND') return;
      logStartup(`mcpDesktopSetup failed to load; the setup button will not work: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    });
  // In-app updates, loaded dynamically for the same reason: the Mac App Store
  // build excludes the module (and electron-updater with it), since the store
  // delivers its own updates. Absent there by design; any other failure is
  // logged, and the page then finds no updater and keeps its release notice.
  import('./appUpdater.js')
    .then((m) => m.registerAppUpdater({
      mainWebContents: () => live(mainWindow)?.webContents ?? null,
      getAutoDownload: () => desktopSettings.autoDownloadUpdates,
      setAutoDownload: (value) => {
        desktopSettings = { ...desktopSettings, autoDownloadUpdates: value };
        saveDesktopSettings(app.getPath('userData'), desktopSettings);
      },
      prepareToQuit: () => { isQuitting = true; },
      log: logStartup,
    }))
    .then((handle) => { appUpdater = handle; })
    .catch((err: NodeJS.ErrnoException) => {
      if (err?.code === 'ERR_MODULE_NOT_FOUND' || err?.code === 'MODULE_NOT_FOUND') return;
      logStartup(`appUpdater failed to load; this build will not update itself: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    });
  if (integrationsConfig.streamDeck.enabled) startStreamDeckListener();
  startMcpListener();
  // The current window, not the first one: see subscription.ts.
  registerSubscriptionHandlers(() => live(mainWindow));
  registerCalendarHandlers();
  registerStorefrontHandlers();
  registerICloudHandlers(() => live(mainWindow));
  registerObsidianHandlers();
  registerDirectAccessHandlers(() => live(mainWindow));
  // The tray and its Glance popup: macOS (menu bar) and Windows (notification
  // area). Linux has none (backgroundMode.ts).
  if (hasTray(process.platform)) createTray();

  app.on('activate', () => {
    const mw = live(mainWindow);
    if (mw) { if (!mw.isVisible()) mw.show(); mw.focus(); } else createWindow();
  });
});

app.on('before-quit', () => { isQuitting = true; });

app.on('will-quit', () => {
  // Guarded on app-ready (startupQuit.ts, issue #1352): globalShortcut throws
  // before ready, and the throw aborts the rest of the will-quit emit chain.
  // Under electronmon's kill sequence that skipped later listener is its
  // app.exit(signal), so the "killed" app resumed startup and kept the
  // single-instance lock and the 7892 port. Before ready nothing can be
  // registered (hotkeys register via renderer IPC), so skipping loses nothing.
  if (!shouldUnregisterShortcutsOnQuit(app.isReady())) {
    logStartup('will-quit: globalShortcut teardown skipped (app not ready)');
    return;
  }
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // On macOS the app stays alive in the tray; the user can reopen from there or the dock.
  //
  // The didCreateMainWindow guard is critical on Windows/Linux: startup runs
  // migrateFileToAppStorage() BEFORE the main window is created, and that
  // migration briefly opens then destroys hidden BrowserWindows (the file://
  // localStorage reader/writer). Destroying the last of those fires
  // window-all-closed while zero real windows exist yet — without the guard we
  // would app.quit() mid-startup and the process would exit before ever showing
  // a window (the app installed but "never launched"). macOS was unaffected only
  // because this branch is darwin-exempt. Once the main window has been created,
  // a genuine all-windows-closed on Windows/Linux still quits as intended.
  if (shouldQuitOnAllWindowsClosed(process.platform, didCreateMainWindow)) {
    logStartup('window-all-closed → app.quit()');
    app.quit();
  }
});
