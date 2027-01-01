/**
 * DayGlanceNative bridge detection and access.
 *
 * The Android app injects `window.DayGlanceNative` into the WebView's
 * JavaScript context. This module provides feature detection and typed
 * access to the bridge so the rest of the frontend can gracefully degrade
 * when running as a PWA (no bridge present).
 *
 * Intent protocol constants from @glance-apps/intents are re-exported here
 * so all bridge-related concerns live in one namespace.
 *
 * Usage:
 *   import { isNativeAndroid, nativeBridge } from './native.js';
 *   import { ACTIONS, ANDROID_ACTIONS, SOURCE_APPS } from './native.js';
 *
 *   if (isNativeAndroid()) {
 *     const steps = await nativeBridge.getSteps('2026-03-08');
 *   }
 */

export {
  ACTIONS,
  ANDROID_ACTIONS,
  ENTITY_TYPES,
  EVENTS,
  PRIORITY,
  PRIORITY_ALIASES,
  QUERY_RETURN_VARS,
  RETURN_VARS,
  RETURN_VAR_TYPES,
  SCHEMA_VERSION,
  SOURCE_APPS,
  TABS,
  UNIVERSAL_RETURN_VARS,
  UPDATED_FIELDS,
} from '@glance-apps/intents';

import { withCertificateError } from './sync/certificateErrors.js';

const DEVICE_ID_KEY = 'dayglance_device_id';

/**
 * Returns a stable per-installation device ID, generating and persisting one
 * on first call. Used to identify which device last auto-synced a habit so
 * other devices can display the correct cross-device badge label.
 */
export const getDeviceId = () => {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
};

/**
 * Returns true when running inside the DayGlance Android WebView.
 */
export const isNativeAndroid = () =>
  typeof window !== 'undefined' && !!window.DayGlanceNative && !window.DayGlanceIOS;

/**
 * Returns true when running inside the DayGlance iOS WKWebView shell.
 * Swift injects window.DayGlanceIOS = true at document start.
 */
export const isNativeIOS = () =>
  typeof window !== 'undefined' && !!window.DayGlanceIOS;

/**
 * Returns true when running inside any native shell (Android or iOS).
 */
export const isNativeApp = () => isNativeAndroid() || isNativeIOS();

/**
 * Returns the native bridge object (Health, Calendar, Notifications), or null when running as a PWA.
 *
 * The bridge exposes (when implemented in the Android app):
 *
 *   Health Connect (Phase 2):
 *     getSteps(date: string): string       — JSON: { steps, goal }
 *     getSleep(date: string): string       — JSON with sleep stages/duration
 *
 *   Calendar (Phase 3):
 *     getEvents(date: string): string      — JSON array of calendar events
 *     createEvent(eventJson: string): string
 *     updateEvent(eventJson: string): string
 *     deleteEvent(eventId: string): string
 *
 *   Notifications (Phase 5):
 *     scheduleReminder(id, title, body, triggerAtMillis): void
 *     cancelReminder(id: string): void
 *     showNotification(title: string, body: string): void
 */
export const nativeBridge = () =>
  (isNativeAndroid() || isNativeIOS()) ? window.DayGlanceNative : null;

/**
 * Returns the Obsidian vault bridge object (Phase 4), or null when running as a PWA.
 *
 * Registered separately as window.DayGlanceObsidian so vault file I/O is
 * isolated from the main bridge. The bridge exposes:
 *
 *   getDailyNote(date: string): string     — raw markdown content
 *   listNotes(folder: string): string      — JSON array of note paths relative to vault root
 *   appendToNote(path: string, content: string): boolean
 *   getTasksFromNote(path: string): string — JSON array of { text, completed, line }
 *   getNote(path: string): string          — JSON { text, lastModified } or "" if not found
 *   writeNote(path: string, content: string): boolean — create or overwrite arbitrary note
 */
export const obsidianBridge = () =>
  typeof window !== 'undefined' ? window.DayGlanceObsidian ?? null : null;

/**
 * Convenience helpers — each returns null / empty value when the bridge is
 * absent so call sites don't need to repeat the null-check.
 */

export const nativeGetSteps = async (date) => {
  const bridge = nativeBridge();
  if (!bridge?.getSteps) return null;
  try {
    return JSON.parse(bridge.getSteps(date));
  } catch {
    return null;
  }
};

export const nativeGetSleep = async (date) => {
  const bridge = nativeBridge();
  if (!bridge?.getSleep) return null;
  try {
    return JSON.parse(bridge.getSleep(date));
  } catch {
    return null;
  }
};

/**
 * Epoch ms of the next alarm set in a CLOCK app, or null when there is none or
 * the platform can't say. Android-only: AlarmManager.getNextAlarmClock() needs
 * no permission, and the bridge keeps it only when a clock app created it
 * (ClockAlarm.kt; a calendar's event alarm is not a wake-up time). iOS has no
 * API for reading the user's Clock alarms, so the iOS bridge simply never
 * implements this and callers fall through to null.
 */
export const nativeGetNextAlarm = () => {
  const bridge = nativeBridge();
  if (!bridge?.getNextAlarm) return null;
  try {
    const ms = Number(bridge.getNextAlarm());
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  } catch {
    return null;
  }
};

export const nativeGetCalendars = () => {
  const bridge = nativeBridge();
  if (!bridge?.getCalendars) return [];
  try {
    return JSON.parse(bridge.getCalendars()) ?? [];
  } catch {
    return [];
  }
};

export const nativeGetEvents = (date) => {
  const bridge = nativeBridge();
  if (!bridge?.getEvents) return null;
  try {
    return JSON.parse(bridge.getEvents(date));
  } catch {
    return null;
  }
};

export const nativeCreateEvent = async (eventJson) => {
  const bridge = nativeBridge();
  if (!bridge?.createEvent) return null;
  try {
    return JSON.parse(bridge.createEvent(JSON.stringify(eventJson)));
  } catch {
    return null;
  }
};

export const nativeUpdateEvent = async (eventJson) => {
  const bridge = nativeBridge();
  if (!bridge?.updateEvent) return null;
  try {
    return JSON.parse(bridge.updateEvent(JSON.stringify(eventJson)));
  } catch {
    return null;
  }
};

/**
 * Triggers a full vault tree scan to build the in-memory note URI index.
 * After this completes, bare-name getNote() calls are O(1).
 * Called automatically by getAllDailyNotes(); use this to rebuild after
 * external vault changes.
 */
export const nativeBuildNoteIndex = () => {
  const bridge = obsidianBridge();
  if (!bridge?.buildNoteIndex) return;
  bridge.buildNoteIndex();
};

/**
 * Opens the system folder picker so the user can select an Obsidian vault.
 * On Android this launches SAF; on iOS it presents UIDocumentPickerViewController.
 * The bridge posts a webview reload notification after the user picks a folder.
 */
export const nativePickVault = () => {
  const bridge = obsidianBridge();
  if (!bridge?.pickVault) return;
  bridge.pickVault();
};

/**
 * Persists daily-notes folder, date pattern, and new-notes folder to native storage
 * (UserDefaults on iOS) so getDailyNote/writeDailyNote use the correct paths.
 * No-op on Android where these are set via SettingsActivity.
 */
export const nativeSetVaultSettings = (folder, pattern, newNotesFolder) => {
  const bridge = obsidianBridge();
  if (!bridge?.setVaultSettings) return;
  bridge.setVaultSettings(folder ?? '', pattern ?? 'yyyy-MM-dd', newNotesFolder ?? 'dayGLANCE');
};

/**
 * Clears the stored vault URI, resetting the integration to unconfigured state.
 * The SAF permission is not revoked on Android.
 */
export const nativeClearVault = () => {
  const bridge = obsidianBridge();
  if (!bridge?.clearVault) return;
  bridge.clearVault();
};

/**
 * Opens [noteName] in the Obsidian app via the obsidian:// URI scheme.
 * No-op when the bridge is unavailable or Obsidian isn't installed.
 */
export const nativeOpenNote = (noteName) => {
  const bridge = obsidianBridge();
  if (!bridge?.openNote) return;
  bridge.openNote(noteName);
};

/**
 * Pushes the device-local launch-on-write toggle to the Android bridge, which
 * owns the post-write debounce and fires the obsidian:// intent itself.
 * No-op when the bridge (or an older APK without the method) is absent.
 */
export const nativeSetLaunchOnWrite = (enabled) => {
  const bridge = obsidianBridge();
  if (!bridge?.setLaunchOnWrite) return;
  bridge.setLaunchOnWrite(!!enabled);
};

export const nativeGetDailyNote = (date) => {
  const bridge = obsidianBridge();
  if (!bridge?.getDailyNote) return null;
  return bridge.getDailyNote(date);
};

// The most a background vault listing may take before the caller gives up on
// it (no suggestions this time, the next resume tries again).
const LIST_NOTES_TIMEOUT_MS = 30_000;

/**
 * The vault's note paths without holding the JS thread: Android walks the
 * vault on a background thread (listNotesAsync) and answers through
 * window.__obsidianDispatch. Elsewhere, or on a shell without the method, the
 * synchronous listNotes, deferred past the next paint. Resolves null when the
 * listing failed or did not answer in time. Android only for the async path:
 * the iOS bridge answers ANY method name, so a presence check alone would wait
 * there for a callback that never comes.
 */
export const nativeListNotesAsync = (folder) => {
  const bridge = obsidianBridge();
  if (!bridge) return Promise.resolve(null);
  if (!(isNativeAndroid() && typeof bridge.listNotesAsync === 'function')) {
    return new Promise((resolve) => {
      const run = () => resolve(nativeListNotes(folder));
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(run, 0));
      else setTimeout(run, 0);
    });
  }
  return new Promise((resolve) => {
    if (!window.__obsidianCbs) window.__obsidianCbs = {};
    const id = Math.random().toString(36).slice(2, 18).replace(/[^a-z0-9]/g, 'x');
    const timer = setTimeout(() => {
      if (!window.__obsidianCbs?.[id]) return;
      delete window.__obsidianCbs[id];
      resolve(null);
    }, LIST_NOTES_TIMEOUT_MS);
    window.__obsidianCbs[id] = (result, error) => {
      clearTimeout(timer);
      if (error) { resolve(null); return; }
      try { resolve(JSON.parse(result)); } catch { resolve(null); }
    };
    try {
      bridge.listNotesAsync(folder, id);
    } catch {
      clearTimeout(timer);
      delete window.__obsidianCbs[id];
      resolve(null);
    }
  });
};

// The two vault dotfiles every Obsidian cycle reads (.dayglance/heartbeat and
// .obsidian/community-plugins.json), off the JS thread on Android. On a vault
// behind a network-backed provider (a Google Drive tree) each synchronous read
// listed the vault root and downloaded the file while the page waited: tens
// of seconds on a tester's Pixel. One read per file at a time; a caller that
// arrives while one is out joins it.
const DOTFILE_TIMEOUT_MS = 30_000;
const DOTFILE_ASYNC_METHODS = { getHeartbeat: 'getHeartbeatAsync', getCommunityPlugins: 'getCommunityPluginsAsync' };
const dotfileReads = new Map();

/** True when this shell can read `method` ('getHeartbeat' | 'getCommunityPlugins') off the JS thread. */
export const nativeDotfileAsyncAvailable = (method) => {
  const bridge = obsidianBridge();
  const asyncName = DOTFILE_ASYNC_METHODS[method];
  // Android only: the iOS bridge answers any method name (see nativeListNotesAsync).
  return !!(bridge && asyncName && isNativeAndroid() && typeof bridge[asyncName] === 'function');
};

/**
 * The file's text ("" = determinately absent), or null when it could not be
 * determined (failed read, no answer in time): the synchronous twin's
 * contract. Call only when nativeDotfileAsyncAvailable(method).
 */
export const nativeReadDotfileAsync = (method) => {
  const pending = dotfileReads.get(method);
  if (pending) return pending;
  const read = new Promise((resolve) => {
    const bridge = obsidianBridge();
    if (!window.__obsidianCbs) window.__obsidianCbs = {};
    const id = Math.random().toString(36).slice(2, 18).replace(/[^a-z0-9]/g, 'x');
    const timer = setTimeout(() => {
      if (!window.__obsidianCbs?.[id]) return;
      delete window.__obsidianCbs[id];
      resolve(null);
    }, DOTFILE_TIMEOUT_MS);
    window.__obsidianCbs[id] = (result, error) => {
      clearTimeout(timer);
      if (error) { resolve(null); return; }
      try {
        const v = JSON.parse(result);
        resolve(typeof v === 'string' ? v : null);
      } catch { resolve(null); }
    };
    try {
      bridge[DOTFILE_ASYNC_METHODS[method]](id);
    } catch {
      clearTimeout(timer);
      delete window.__obsidianCbs[id];
      resolve(null);
    }
  }).finally(() => { dotfileReads.delete(method); });
  dotfileReads.set(method, read);
  return read;
};

export const nativeListNotes = (folder) => {
  const bridge = obsidianBridge();
  if (!bridge?.listNotes) return null;
  try {
    return JSON.parse(bridge.listNotes(folder));
  } catch {
    return null;
  }
};

export const nativeGetTasksFromNote = (path) => {
  const bridge = obsidianBridge();
  if (!bridge?.getTasksFromNote) return null;
  try {
    const parsed = JSON.parse(bridge.getTasksFromNote(path));
    // Failed-read envelope (read contract): success is always an ARRAY, so a
    // non-array means the read failed — report null, never an empty task list.
    if (!Array.isArray(parsed)) {
      console.warn(`[Obsidian native] Tasks read from "${path}" failed:`, parsed?.error);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

// Bridge write results are booleans on Android (@JavascriptInterface) but
// STRINGS on iOS (the dgbridge:// XHR shim returns responseText, so a failed
// write is the truthy string "false"). Write wrappers must normalize through
// this — raw truthiness reads every iOS failure as success.
const bridgeWriteOk = (v) => v === true || v === 'true';

export const nativeAppendToNote = (path, content) => {
  const bridge = obsidianBridge();
  if (!bridge?.appendToNote) return false;
  try { return bridgeWriteOk(bridge.appendToNote(path, content)); } catch { return false; }
};

/** Returns true if the vault root has been configured in the native settings. */
export const nativeIsVaultConfigured = () => {
  const bridge = obsidianBridge();
  if (!bridge?.isVaultConfigured) return false;
  try { return bridge.isVaultConfigured(); } catch { return false; }
};

/**
 * Returns { configured, folder, pattern } from the native settings store.
 * Used on Android startup to detect vault state and retrieve the folder path.
 */
export const nativeGetVaultConfig = () => {
  const bridge = obsidianBridge();
  if (!bridge?.getVaultConfig) return null;
  try { return JSON.parse(bridge.getVaultConfig()); } catch { return null; }
};

/**
 * Reads an arbitrary vault note by wikilink name (e.g. "My Note" or "Folder/My Note").
 * Bare names are resolved by searching the vault recursively, matching Obsidian's behaviour.
 *
 * Returns:
 *   { text, lastModified }  — the note exists and was read.
 *   null                    — REPORTED absence: both platforms return "" on
 *                             the wire only after looking (index/dir miss on
 *                             Android, an explicit existence check on iOS).
 *                             "" also covers an unconfigured vault, where
 *                             every write path refuses visibly too.
 *   { readFailed: true }    — the note exists (or may exist) but could not be
 *                             read: the {"error":…} envelope, a mangled
 *                             payload, or no usable bridge. Never collapsed
 *                             into null (read contract): treating a failed
 *                             read as absence invites callers to recreate or
 *                             overwrite a note that is really there.
 */
export const nativeGetNote = (path) => {
  const bridge = obsidianBridge();
  if (!bridge?.getNote) return { readFailed: true };
  try {
    const raw = bridge.getNote(path);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.error) {
      console.warn(`[Obsidian native] Note "${path}" read failed:`, parsed.error);
      return { readFailed: true };
    }
    return parsed;
  } catch {
    return { readFailed: true };
  }
};

/**
 * Creates or overwrites an arbitrary vault note by wikilink name.
 * For bare names the vault is searched first; if not found the file is created at vault root.
 * Returns false if vault isn't configured or write fails.
 */
export const nativeWriteNote = (path, content) => {
  const bridge = obsidianBridge();
  if (!bridge?.writeNote) return false;
  try { return bridgeWriteOk(bridge.writeNote(path, content)); } catch { return false; }
};

/**
 * Creates or overwrites the daily note for [date] (ISO: yyyy-MM-dd) with [content].
 * Returns false if vault isn't configured or write fails.
 */
export const nativeWriteDailyNote = (date, content) => {
  const bridge = obsidianBridge();
  if (!bridge?.writeDailyNote) return false;
  try { return bridgeWriteOk(bridge.writeDailyNote(date, content)); } catch { return false; }
};

export const nativeScheduleReminder = (id, title, body, triggerAtMillis) => {
  const bridge = nativeBridge();
  if (!bridge?.scheduleReminder) return;
  bridge.scheduleReminder(id, title, body, triggerAtMillis);
};

export const nativeCancelReminder = (id) => {
  const bridge = nativeBridge();
  if (!bridge?.cancelReminder) return;
  bridge.cancelReminder(id);
};

export const nativeShowNotification = (title, body) => {
  const bridge = nativeBridge();
  if (!bridge?.showNotification) return;
  bridge.showNotification(title, body);
};

/**
 * Shows a rich task reminder notification with Snooze / Mark Complete action buttons.
 *
 * @param reminder  The reminder object from the App.jsx reminder engine:
 *   { id, taskId, taskTitle, message, type, isCalendarEvent }
 */
export const nativeShowTaskNotification = (reminder) => {
  const bridge = nativeBridge();
  if (!bridge?.showTaskNotification) return;
  bridge.showTaskNotification(
    String(reminder.id),
    String(reminder.taskId),
    reminder.taskTitle,
    reminder.message,
    reminder.type,
    reminder.isCalendarEvent === true,
  );
};

/**
 * Reads and clears any pending action stored by a notification action button.
 * Returns null if nothing is pending, or { action: 'complete', taskId: '...' }.
 *
 * Call this on app focus / visibilitychange to pick up actions that happened
 * while the app was backgrounded.
 */
export const nativeGetPendingAction = () => {
  const bridge = nativeBridge();
  if (!bridge?.getPendingAction) return null;
  try {
    const raw = bridge.getPendingAction();
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/**
 * Reads and clears any pending action stored by an Up Next widget button
 * (iOS AppIntents write to a separate App Group slot from notification actions).
 * Returns null if nothing is pending, or e.g. { action: 'completeTask', taskId: '...' }
 * / { action: 'startFocus' }.
 */
export const nativeGetWidgetPendingAction = () => {
  const bridge = nativeBridge();
  if (!bridge?.getWidgetPendingAction) return null;
  try {
    const raw = bridge.getWidgetPendingAction();
    return raw && raw !== 'null' ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/**
 * Reads and clears any pending intent stored by IntentReceiver or MainActivity.onNewIntent.
 * Returns null if nothing is pending, or { action: 'app.dayglance.CREATE', payload: {...} }.
 *
 * Called on app focus / visibilitychange to pick up intents that arrived while backgrounded.
 */
export const nativeGetPendingIntent = () => {
  const bridge = nativeBridge();
  if (!bridge?.getPendingIntent) return null;
  try {
    const raw = bridge.getPendingIntent();
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/**
 * Reports the result of a handled intent back to the native side, which sends
 * an app.dayglance.RESULT global broadcast so Tasker or other listeners can
 * receive the outcome.
 *
 * @param action     The action string that was processed (e.g. "app.dayglance.CREATE")
 * @param resultJson The handleIntent result object serialised as a JSON string
 */
/**
 * The GLANCElauncher's queued entries ({action, payload, clientId} each), oldest
 * first (intents/launcherWrites.js). The writes stay queued until acknowledged
 * (nativeAckLauncherIntents); a REFRESH is taken off at once. Empty off Android.
 */
export const nativeGetPendingLauncherIntents = () => {
  const bridge = nativeBridge();
  if (!bridge?.getPendingLauncherIntents) return [];
  try {
    const raw = bridge.getPendingLauncherIntents();
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/**
 * Takes the launcher writes the page has handled and saved off the native queue,
 * by clientId. Until then they stay queued, so a page that dies first (closed in
 * the background, killed, swiped away) leaves them for the next. No-op off
 * Android, and on a shell from before the queue kept writes (it cleared them on read).
 */
export const nativeAckLauncherIntents = (clientIds) => {
  const bridge = nativeBridge();
  if (!bridge?.ackLauncherIntents || !clientIds?.length) return;
  try {
    bridge.ackLauncherIntents(JSON.stringify(clientIds));
  } catch { /* the next page re-delivers; the ledger dedupes */ }
};

/**
 * The launcher heartbeat (utils/launcherHeartbeat.js): { checkedAt, syncedAt }.
 * Stored beside the snapshot and announced to the provider's observers, so a
 * run of the builder that changed nothing still says the app looked.
 */
export const nativeTouchLauncherHeartbeat = (heartbeat) => {
  const bridge = nativeBridge();
  if (!bridge?.touchLauncherHeartbeat) return;
  try {
    bridge.touchLauncherHeartbeat(JSON.stringify(heartbeat));
  } catch (_) {}
};

/** The outcome of one launcher REFRESH, recorded against its clientId in the native refresh log. */
export const nativeRecordLauncherRefresh = (entry) => {
  const bridge = nativeBridge();
  if (!bridge?.recordLauncherRefresh) return;
  try {
    bridge.recordLauncherRefresh(JSON.stringify(entry));
  } catch (_) {}
};

export const nativeReportIntentResult = (action, resultJson) => {
  const bridge = nativeBridge();
  if (!bridge?.reportIntentResult) return;
  try {
    bridge.reportIntentResult(action, resultJson);
  } catch (_) {}
};

/**
 * Reads the "Automation intents (Tasker)" opt-in flag from the native side.
 * Returns false when the bridge is unavailable (PWA / web) or the flag is unset.
 * Used to wire the initial state of the settings toggle. Android only.
 */
export const nativeGetAutomationIntentsEnabled = () => {
  const bridge = nativeBridge();
  if (!bridge?.getAutomationIntentsEnabled) return false;
  try {
    return !!bridge.getAutomationIntentsEnabled();
  } catch {
    return false;
  }
};

/**
 * Persists the "Automation intents (Tasker)" opt-in flag on the native side,
 * gating both the inbound IntentReceiver and the outbound RESULT/NOTIFY
 * broadcasts. No-op when the bridge is unavailable. Android only.
 *
 * @param enabled  true to allow automation intents, false to close the gate
 */
export const nativeSetAutomationIntentsEnabled = (enabled) => {
  const bridge = nativeBridge();
  if (!bridge?.setAutomationIntentsEnabled) return;
  try {
    bridge.setAutomationIntentsEnabled(!!enabled);
  } catch (_) {}
};

// ── Native HTTP (#2048) ─────────────────────────────────────────────────────
//
// The native shells make HTTP requests for the WebView (CORS-free WebDAV, the
// vault, CalDAV/ICS). The original bridge was SYNCHRONOUS: the WebView's JS
// thread, which also runs input and rendering, waited for every request, so a
// slow or failing server froze the app for the whole request (Android: up to a
// 20 s connect plus a 20 s read, retried at startup for minutes). Every call
// now goes through the async paths below; only an Android shell too old to
// have httpRequestAsync still takes the blocking call.

// A request whose result never comes back (the page reloaded under it, a shell
// bug) must not hold its caller forever. Generous: a large upload on a slow
// link legitimately takes a while, and the shells time out on their own first.
const NATIVE_HTTP_RESULT_TIMEOUT_MS = 5 * 60 * 1000;

let nativeHttpSeq = 0;
const pendingNativeHttp = new Map();

const parseNativeHttpResult = (raw) => {
  if (raw == null) return null;
  let result = raw;
  if (typeof raw !== 'object') {
    try { result = JSON.parse(raw); } catch { return null; }
  }
  return withCertificateError(result);
};

// Android: the shell runs the request on a worker thread and answers through
// window.__dgNativeHttpDone({ id, result }) (MainActivity → evaluateJavascript).
const androidHttpRequestAsync = (bridge, method, url, headersJson, body) => new Promise((resolve) => {
  if (typeof window.__dgNativeHttpDone !== 'function') {
    window.__dgNativeHttpDone = (msg) => {
      const entry = pendingNativeHttp.get(msg?.id);
      if (!entry) return;
      pendingNativeHttp.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg.result ?? null);
    };
  }
  const id = `h${++nativeHttpSeq}`;
  const timer = setTimeout(() => {
    if (pendingNativeHttp.delete(id)) resolve(null);
  }, NATIVE_HTTP_RESULT_TIMEOUT_MS);
  pendingNativeHttp.set(id, { resolve, timer });
  try {
    bridge.httpRequestAsync(id, method, url, headersJson, body);
  } catch {
    pendingNativeHttp.delete(id);
    clearTimeout(timer);
    resolve(null);
  }
});

// iOS: a WebKit message handler with a reply (NativeHttpMessageHandler.swift).
// Not a dgbridge:// XHR like the shim's other calls, for two reasons. The
// shim carries arguments in the URL, and WebKit prints that URL whenever a
// load fails: for HTTP the arguments are the request headers, so a failing
// call wrote the GLANCEvault bearer token into the Web Inspector console on
// every retry. And an ASYNC XHR from dg:// to dgbridge:// is cross-origin and
// held to the CORS check, which blocked every request in 5.7.0. A message
// body is never logged, has no origin check, and its reply is async.
// No handler (no shell that ships this bundle lacks one) resolves null rather
// than falling back to a URL that can carry credentials.
const iosHttpRequestAsync = async (method, url, headersJson, body) => {
  const handler = window.webkit?.messageHandlers?.dgHttp;
  if (typeof handler?.postMessage !== 'function') return null;
  try {
    return await handler.postMessage([method, url, headersJson, body]);
  } catch {
    return null;
  }
};

// The Android shell advertises async HTTP only when it can deliver results
// (MainActivity wires the sink); an older shell has neither method.
const supportsAsyncHttp = (bridge) => {
  try { return typeof bridge.httpRequestAsync === 'function' && bridge.supportsAsyncHttp?.() === true; }
  catch { return false; }
};

/**
 * Performs a native HTTP request, bypassing CORS and the /api/webdav-proxy/
 * server. Used by WebDAV cloud sync, the GLANCEvault and intents transports,
 * and the ICS task-calendar fetch. Never blocks the JS thread (see above).
 *
 * @param method   HTTP verb: GET, PUT, POST, DELETE, MKCOL, PROPFIND, …
 * @param url      Full target URL
 * @param headers  Plain object of request headers
 * @param body     Request body string (default empty)
 * @returns        Promise of { status, ok, body, headers?, error? }, or null
 *                 when the bridge is unavailable or the call failed outright
 */
export const nativeHttpRequest = async (method, url, headers = {}, body = '') => {
  const bridge = nativeBridge();
  if (!bridge?.httpRequest) return null;
  const headersJson = JSON.stringify(headers ?? {});
  const payload = body ?? '';
  // iOS first: its bridge is a Proxy, so every method name "exists".
  if (isNativeIOS()) {
    return parseNativeHttpResult(await iosHttpRequestAsync(method, url, headersJson, payload));
  }
  if (supportsAsyncHttp(bridge)) {
    return parseNativeHttpResult(await androidHttpRequestAsync(bridge, method, url, headersJson, payload));
  }
  // An Android shell without async HTTP: the blocking call is all it has.
  try {
    return parseNativeHttpResult(bridge.httpRequest(method, url, headersJson, payload));
  } catch {
    return null;
  }
};

/**
 * Replaces all scheduled background reminder alarms with a new set.
 *
 * Call this whenever tasks or reminder settings change so AlarmManager always
 * has the correct upcoming alarms — even when the app is closed or the device
 * restarts (BOOT_COMPLETED handler re-registers from the persisted list).
 *
 * @param reminders  Array of upcoming reminders:
 *   [{ id, taskId, title, body, type, isCalendarEvent, triggerAtMillis }, ...]
 */
export const nativeSyncReminders = (reminders) => {
  const bridge = nativeBridge();
  if (!bridge?.syncReminders) return;
  bridge.syncReminders(JSON.stringify(reminders));
};

// ── Audio recording ───────────────────────────────────────────────────────────

/**
 * Starts native audio capture via Android's MediaRecorder.
 * Returns "ok" on success, or { error: string } on failure.
 * Returns null when the bridge is unavailable (PWA / web).
 */
export const nativeStartRecording = () => {
  const bridge = nativeBridge();
  if (!bridge?.startRecording) return null;
  const result = bridge.startRecording();
  if (result === 'ok') return 'ok';
  try { return JSON.parse(result); } catch { return { error: result }; }
};

/**
 * Stops native audio capture and returns the audio as a Blob (audio/mp4).
 * Returns null when the bridge is unavailable or if an error occurred.
 */
export const nativeStopRecording = () => {
  const bridge = nativeBridge();
  if (!bridge?.stopRecording) return null;
  const result = bridge.stopRecording();
  if (!result.startsWith('data:')) {
    let error = result;
    try { error = JSON.parse(result).error; } catch { /* use raw */ }
    return { error };
  }
  const base64 = result.split(',')[1];
  const bytes = atob(base64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: 'audio/m4a' });
};

// ── Speech recognition (on-device STT — no AI provider required) ─────────────
//
// Contract implemented by the native apps (Android SpeechRecognizer, iOS
// SFSpeechRecognizer):
//   bridge.supportsSpeechRecognition() → 'true' | 'false'
//   bridge.startSpeechRecognition()    → 'ok' | '{"error": "..."}'
//   bridge.stopSpeechRecognition()     → 'ok'   (final text arrives via event)
//   bridge.cancelSpeechRecognition()   → 'ok'   (no final event)
// Results are delivered to the WebView via the global callback:
//   window.__speechEvent({ status: 'partial'|'final'|'error', text?, message? })
//
// The desktop app implements the same contract through a signed Swift helper
// (SFSpeechRecognizer — electron/speech.ts), exposed by the preload as
// window.electronAPI.speech with an async IPC surface. electronSpeechBridge()
// below adapts that to the synchronous string API the mobile bridges have, so
// every caller stays platform-agnostic. Its events arrive over IPC and are
// forwarded to the very same window.__speechEvent callback. Chromium's own
// SpeechRecognition is NOT a desktop option: it streams audio to the browser
// vendor's cloud service, which Electron builds cannot reach (`network`).

let electronSpeechWired = false;

const electronSpeechBridge = () => {
  const api = typeof window !== 'undefined' ? window.electronAPI?.speech : null;
  if (!api) return null;
  if (!electronSpeechWired && typeof api.onEvent === 'function') {
    electronSpeechWired = true;
    api.onEvent((event) => {
      if (typeof window.__speechEvent === 'function') window.__speechEvent(event);
    });
  }
  return {
    supportsSpeechRecognition: () => (api.supported ? 'true' : 'false'),
    // Errors (permission denied, no microphone, helper gone) come back as
    // {status:'error'} events rather than a return value, exactly as on iOS,
    // where start() also answers 'ok' before authorisation has run.
    startSpeechRecognition: () => { api.start(); return 'ok'; },
    stopSpeechRecognition: () => { api.stop(); return 'ok'; },
    cancelSpeechRecognition: () => { api.cancel(); return 'ok'; },
  };
};

/** The speech bridge for this platform: the mobile WebView bridge, or the desktop adapter. */
export const speechBridge = () => nativeBridge() ?? electronSpeechBridge();

/** True when the native layer offers on-device speech recognition. */
export const nativeSupportsSpeech = () => {
  const bridge = speechBridge();
  if (!bridge?.supportsSpeechRecognition) return false;
  try { return bridge.supportsSpeechRecognition() === 'true'; } catch { return false; }
};

/** Starts native speech recognition. Returns 'ok', { error }, or null (no bridge). */
export const nativeStartSpeech = () => {
  const bridge = speechBridge();
  if (!bridge?.startSpeechRecognition) return null;
  const result = bridge.startSpeechRecognition();
  if (result === 'ok') return 'ok';
  try { return JSON.parse(result); } catch { return { error: result }; }
};

/** Stops recognition; the final transcript arrives via window.__speechEvent. */
export const nativeStopSpeech = () => {
  const bridge = speechBridge();
  bridge?.stopSpeechRecognition?.();
};

/** Cancels recognition without a final result event. */
export const nativeCancelSpeech = () => {
  const bridge = speechBridge();
  bridge?.cancelSpeechRecognition?.();
};

// ── Focus mode ────────────────────────────────────────────────────────────────

/**
 * Enters native focus mode: hides status bar + nav bar (immersive mode),
 * cancels own scheduled reminder alarms, and enables Do Not Disturb
 * (INTERRUPTION_FILTER_ALARMS) if ACCESS_NOTIFICATION_POLICY is granted.
 *
 * Returns { dndEnabled: bool } — false means DND permission hasn't been granted yet.
 * No-op when running as a PWA (bridge absent).
 */
export const nativeEnterFocusMode = () => {
  const bridge = nativeBridge();
  if (!bridge?.enterFocusMode) return null;
  try {
    return JSON.parse(bridge.enterFocusMode());
  } catch {
    return null;
  }
};

/**
 * Exits native focus mode: restores system bars, previous DND filter,
 * and reschedules reminder alarms paused on entry.
 * No-op when running as a PWA.
 */
export const nativeExitFocusMode = () => {
  const bridge = nativeBridge();
  if (!bridge?.exitFocusMode) return;
  bridge.exitFocusMode();
};

/**
 * Hides (enter=true) or restores (enter=false) the system chrome without
 * the DND/alarm side effects of full focus mode: status + nav bars on
 * Android, status bar + home indicator on iOS. Used by the Day Dial's
 * fullscreen and ambient modes. No-op when running as a PWA (and on iOS
 * shells predating the bridge case, where the call returns null).
 */
export const nativeSetImmersiveMode = (enter) => {
  const bridge = nativeBridge();
  if (!bridge?.setImmersiveMode) return;
  bridge.setImmersiveMode(enter);
};

/**
 * Returns true if the user has granted Do Not Disturb access to this app.
 * Always returns false when running as a PWA.
 */
export const nativeIsDndPermissionGranted = () => {
  const bridge = nativeBridge();
  if (!bridge?.isDndPermissionGranted) return false;
  try { return bridge.isDndPermissionGranted(); } catch { return false; }
};

/**
 * Opens the system Do Not Disturb access settings screen so the user can
 * grant ACCESS_NOTIFICATION_POLICY. Call this when isDndPermissionGranted()
 * returns false and the user taps the "Enable DND" prompt.
 */
export const nativeRequestDndPermission = () => {
  const bridge = nativeBridge();
  if (!bridge?.requestDndPermission) return;
  bridge.requestDndPermission();
};

/**
 * Triggers the Android system share sheet for a JSON backup file.
 *
 * The web `<a download>` trick is silently ignored inside a WebView; this
 * native bridge call writes the file to the app cache dir and opens the
 * share sheet so the user can send it to Files, Drive, email, etc.
 *
 * @param filename  Suggested file name, e.g. "dayglance-backup-2026-03-13.json"
 * @param content   The file contents as a string
 * @returns         { success: true } or { success: false, error: string }
 */
// ── Focus timer notification ──────────────────────────────────────────────────

/**
 * Posts or updates the persistent focus timer notification in the Android
 * notification drawer. Kotlin computes endEpochMillis from [remainingSeconds]
 * to avoid JS→Java Long precision issues. The countdown is handled natively
 * (setChronometerCountDown) so it ticks even when the WebView is backgrounded.
 *
 * @param phase            "work" | "shortBreak" | "longBreak"
 * @param remainingSeconds seconds remaining in the current phase
 * @param isPaused         true while the timer is paused
 */
export const nativeShowFocusTimerNotification = (phase, remainingSeconds, isPaused, cycleCount) => {
  const bridge = nativeBridge();
  if (!bridge?.showFocusTimerNotification) return;
  bridge.showFocusTimerNotification(phase, remainingSeconds, isPaused, cycleCount);
};

/** Cancels the focus timer notification. Call when the session ends or is dismissed. */
export const nativeDismissFocusTimerNotification = () => {
  const bridge = nativeBridge();
  if (!bridge?.dismissFocusTimerNotification) return;
  bridge.dismissFocusTimerNotification();
};

/**
 * Returns and clears any pending focus action from a notification button tap:
 * "focus-pause" | "focus-resume" | "focus-stop", or null if none pending.
 *
 * Poll this at ~500 ms while a focus session is active. Notification button
 * taps won't trigger visibilitychange when the app is already in the foreground,
 * so polling is the only way to pick them up promptly.
 */
export const nativeGetFocusPendingAction = () => {
  const bridge = nativeBridge();
  if (!bridge?.getFocusPendingAction) return null;
  const raw = bridge.getFocusPendingAction();
  return raw || null;
};

export const nativeShareFile = (filename, content) => {
  const bridge = nativeBridge();
  if (!bridge?.shareFile) return null;
  try {
    return JSON.parse(bridge.shareFile(filename, content));
  } catch {
    return null;
  }
};

// ── Haptics ─────────────────────────────────────────────────────────────────

// Web vibration durations (ms) used only for the PWA / desktop fallback.
const WEB_VIBRATION_PATTERNS = {
  light: 10,
  medium: 30,
  heavy: 50,
  success: [30, 50, 30],
  warning: [40, 60, 40],
  error: [60, 40, 60],
};

/**
 * Triggers haptic feedback, routed to the correct mechanism per platform.
 *
 * Both the iOS WKWebView and the Android System WebView ignore the web
 * `navigator.vibrate` API, so feedback must go through the native bridge's
 * triggerHaptic (UIFeedbackGenerator on iOS, Vibrator on Android). Only the
 * PWA / desktop web build falls back to navigator.vibrate.
 *
 * NOTE: iPads have no Taptic Engine, so UIFeedbackGenerator is a silent no-op
 * there — haptics on iOS are felt on iPhone only. On Android the device's
 * system "touch/haptic feedback" setting must be enabled.
 *
 * @param type  'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error'
 */
export const triggerHaptic = (type = 'medium') => {
  const bridge = nativeBridge();
  if (bridge?.triggerHaptic) {
    try {
      bridge.triggerHaptic(type);
      return;
    } catch (_) { /* fall through to the web vibration fallback */ }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(WEB_VIBRATION_PATTERNS[type] ?? 30);
    } catch (_) {}
  }
};
