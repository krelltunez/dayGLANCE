import { contextBridge, ipcRenderer } from 'electron';

// Tray-side observers of outgoing background actions (see backgroundAction
// below). Lives at module scope because contextBridge freezes the exposed
// object; both halves run in the same (tray) renderer.
const actionSentListeners: Array<(ackId: string) => void> = [];

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  setApplicationMenuLabels: (labels: Record<string, string>) => ipcRenderer.send('application-menu:set-labels', labels),
  // True only in the Mac App Store (sandboxed) build. Electron sets process.mas
  // for the `mas` target. Used to suppress behavior App Store review disallows —
  // today that is the GitHub-releases update check and the in-app updater
  // (src/hooks/useAppUpdates.js) and their notice in Settings
  // (useAboutTopic.jsx). NOTE: it does NOT gate Obsidian vault access.
  // ALL Electron builds (dev, Developer ID, MAS) route the vault through the
  // main process; the renderer keys that solely on the presence of
  // window.electronAPI.obsidian, exposed unconditionally below. Only the
  // security-scoped-bookmark half of that path is MAS-specific, and it is
  // handled inside electron/obsidian.ts, not gated here.
  isMAS: process.mas === true,

  // Renderer pushes app state to connected WebSocket clients (e.g. Stream Deck plugin)
  pushState: (state: unknown) => ipcRenderer.send('ws:push-state', state),

  // Renderer subscribes to commands arriving from WebSocket clients
  onCommand: (callback: (command: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, command: unknown) => callback(command);
    ipcRenderer.on('ws:command', handler);
    return () => ipcRenderer.removeListener('ws:command', handler);
  },

  // Main process asks renderer to re-push state (e.g. a plugin client just connected)
  onRequestState: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('ws:request-state', handler);
    return () => ipcRenderer.removeListener('ws:request-state', handler);
  },

  // Routes an HTTP request through the main process so the renderer can reach
  // external servers (WebDAV, CalDAV) without hitting Chromium CORS restrictions.
  proxyFetch: (method: string, url: string, headers: Record<string, string>, body: string | null) =>
    ipcRenderer.invoke('proxy-fetch', method, url, headers, body),

  // A custom AI endpoint that refuses the app's origin, asked again from the
  // main process (#2536; src/utils/aiTransport.js). Same SSRF guard as
  // proxyFetch and no dialog; `id` lets the caller cancel with aiFetchAbort.
  aiFetch: (id: string, method: string, url: string, headers: Record<string, string>, body: string | null) =>
    ipcRenderer.invoke('ai-fetch', id, method, url, headers, body),
  aiFetchAbort: (id: string) => ipcRenderer.invoke('ai-fetch:abort', id),

  // Per-origin permission for private network addresses, so a self-hosted
  // GLANCEvault on a LAN, a Docker host or Tailscale is reachable from the
  // desktop app (issue #1642). The renderer cannot grant anything itself:
  // `request` raises a native dialog the main process owns, and the policy
  // lives in electron/proxyUrlPolicy.ts.
  proxyTrust: {
    /** Is this URL blocked as private, and could a grant unlock it? */
    inspect: (url: string): Promise<unknown> => ipcRenderer.invoke('proxy-trust:inspect', url),
    /**
     * Ask the user, via a native dialog. Call ONLY from an explicit click.
     * `labels` carries the translated dialog chrome (the main process holds no
     * locale bundle); the origin and resolved addresses it shows are composed
     * by main and cannot be altered from here.
     */
    request: (url: string, labels?: unknown): Promise<unknown> =>
      ipcRenderer.invoke('proxy-trust:request', url, labels),
    list: (): Promise<unknown> => ipcRenderer.invoke('proxy-trust:list'),
    revoke: (origin: string): Promise<unknown> => ipcRenderer.invoke('proxy-trust:revoke', origin),
  },

  // Sync proxy — the outbound proxy server the desktop's sync traffic
  // (WebDAV/CalDAV/GLANCEvault via `proxy-fetch`) connects through. The main
  // process owns the config file and the dedicated session; `get` returns the
  // snapshot, `set` validates → applies → persists and returns
  // { ok, snapshot?, reason? }. The config holds no secret — this version has
  // no proxy credentials — so nothing here has to hide one. Distinct from
  // `proxyTrust` above, which is the per-origin SSRF consent list, and from the
  // hosted relay the web build uses — "sync proxy" is always the user's own
  // outbound proxy server.
  syncProxy: {
    get: (): Promise<unknown> => ipcRenderer.invoke('sync-proxy:get'),
    set: (config: unknown): Promise<unknown> => ipcRenderer.invoke('sync-proxy:set', config),
  },

  // Sets the macOS dock badge to the number of incomplete tasks today.
  setBadgeCount: (count: number) => ipcRenderer.send('set-badge-count', count),
  // Asks the main process to leave native fullscreen (no-op when not fullscreen).
  exitFullscreen: () => ipcRenderer.send('window:exit-fullscreen'),
  // Reports the app's dark-mode choice so the next launch's window backing
  // surface matches the theme instead of flashing white (see main.ts).
  setWindowTheme: (darkMode: boolean) => ipcRenderer.send('window:set-theme', darkMode),

  // Tray popup tells the main process to show the main window and navigate to a location.
  openMainAt: (payload: unknown) => ipcRenderer.send('tray:open-main', payload),

  // Main window listens for navigation requests forwarded from the tray popup.
  onTrayNavigate: (callback: (payload: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('tray:navigate', handler);
    return () => ipcRenderer.removeListener('tray:navigate', handler);
  },

  // Tray sends background mutations (e.g. toggle-complete) that run in the
  // main window without bringing it to the foreground.
  //
  // END-TO-END ACK (items 4/5 follow-up): each action is stamped with an
  // ackId here, and the RECEIVING side's wrapper below reports it applied
  // only after the registered handler has run and the task's microtasks have
  // flushed (React commits default-priority updates before a macrotask
  // fires). So an ack means the mutation was dispatched into live app state,
  // not merely that a webContents existed to receive the send: a crashed
  // main renderer receives nothing and acks nothing, and the tray's pending
  // timeout (trayActionAcks.js) turns that silence into a visible notice
  // instead of a silently reverting checkbox.
  backgroundAction: (payload: unknown) => {
    const ackId = crypto.randomUUID();
    for (const cb of actionSentListeners) {
      try { cb(ackId); } catch { /* a listener error must not block the send */ }
    }
    ipcRenderer.send('tray:background-action', { ...(payload as Record<string, unknown>), ackId });
    return ackId;
  },
  /** Tray-side: observe every action this renderer sends, for the pending map. */
  onActionSent: (callback: (ackId: string) => void) => {
    actionSentListeners.push(callback);
    return () => {
      const i = actionSentListeners.indexOf(callback);
      if (i !== -1) actionSentListeners.splice(i, 1);
    };
  },
  /** Tray-side: acks relayed back from the main renderer via the main process. */
  onActionApplied: (callback: (ackId: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, ackId: unknown) => {
      if (typeof ackId === 'string') callback(ackId);
    };
    ipcRenderer.on('tray:action-applied', handler);
    return () => ipcRenderer.removeListener('tray:action-applied', handler);
  },
  onBackgroundAction: (callback: (payload: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, payload: unknown) => {
      callback(payload);
      // Ack after the handler returns, deferred one macrotask so React's
      // batched commit lands first. No registered handler (renderer still
      // loading) means no ack, which is exactly right: the timeout fires.
      const ackId = (payload as { ackId?: unknown } | null)?.ackId;
      if (typeof ackId === 'string') {
        setTimeout(() => ipcRenderer.send('tray:action-applied', ackId), 0);
      }
    };
    ipcRenderer.on('tray:background-action', handler);
    return () => ipcRenderer.removeListener('tray:background-action', handler);
  },

  // Main window signals that persisted data changed, so the tray popup can
  // reload its snapshot. Deliberately payload-free and on its OWN channel:
  // ws:push-state is the Stream Deck broadcast and re-fires every 15 s from the
  // clock tick, which would reload the tray four times a minute for nothing.
  notifyDataChanged: () => ipcRenderer.send('tray:data-changed'),

  // MCP read bridge (main window only — the tray never subscribes, see
  // src/hooks/useMcpBridge.js). Main sends correlated requests over
  // 'mcp:request'; the renderer answers on 'mcp:response'. The main-process
  // side additionally drops responses from any webContents other than the
  // main window's (electron/mcpRendererBridge.ts).
  onMcpRequest: (callback: (request: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, request: unknown) => callback(request);
    ipcRenderer.on('mcp:request', handler);
    return () => ipcRenderer.removeListener('mcp:request', handler);
  },
  mcpRespond: (response: unknown) => ipcRenderer.send('mcp:response', response),

  // Local integrations settings (Stream Deck + MCP, spec §6.2/§6.3). The
  // renderer never mutates the config directly: it sends typed transition
  // actions and the main process's consent-state machine accepts or refuses
  // them (electron/localIntegrations.ts).
  localIntegrations: {
    get: (): Promise<unknown> => ipcRenderer.invoke('local-integrations:get'),
    transition: (action: unknown): Promise<unknown> =>
      ipcRenderer.invoke('local-integrations:transition', action),
    // Lifts the MCP write auto-disable (§4.3) for this session.
    reenableMcpWrites: (): Promise<unknown> => ipcRenderer.invoke('local-integrations:reenable-mcp-writes'),
    // Main pushes a fresh snapshot when listener state changes underneath the
    // UI (e.g. a port collision discovered after the toggle returned).
    onStatus: (callback: (snapshot: unknown) => void) => {
      const handler = (_: Electron.IpcRendererEvent, snapshot: unknown) => callback(snapshot);
      ipcRenderer.on('local-integrations:status', handler);
      return () => ipcRenderer.removeListener('local-integrations:status', handler);
    },
  },

  // §4.3 write journal — session-scoped record of MCP-originated mutations,
  // owned by the main process; the tray popup displays it and can trigger
  // the bulk undo (§6.5). Read-only from the renderer's perspective: entries
  // are created only by the main process's write pipeline.
  mcpJournal: {
    get: (): Promise<unknown> => ipcRenderer.invoke('mcp-journal:get'),
    undoAll: (): Promise<unknown> => ipcRenderer.invoke('mcp-journal:undo-all'),
    undoTask: (groupKey: string): Promise<unknown> => ipcRenderer.invoke('mcp-journal:undo-task', groupKey),
    onChanged: (callback: (snapshot: unknown) => void) => {
      const handler = (_: Electron.IpcRendererEvent, snapshot: unknown) => callback(snapshot);
      ipcRenderer.on('mcp-journal:changed', handler);
      return () => ipcRenderer.removeListener('mcp-journal:changed', handler);
    },
  },

  // Multi-user flag for the MCP tool schemas (assignee_id / list_users
  // gating). Pushed by the main window on mount and on every toggle so the
  // per-request schema never goes stale while a client is connected.
  mcpPushMultiUser: (enabled: boolean) => ipcRenderer.send('mcp:multi-user-enabled', enabled),

  // "Set up Claude Desktop" (direct-download builds). A thin invoke stub:
  // the handler module is excluded from MAS packaging entirely (§7), so on
  // MAS this channel has no listener and the MAS renderer never calls it
  // (the button is compiled out of that bundle).
  mcpSetupClaudeDesktop: (): Promise<unknown> => ipcRenderer.invoke('mcp-setup:claude-desktop'),

  // Show or clear the reminder dot (●) next to the tray icon.
  setTrayIndicator: (on: boolean) => ipcRenderer.send('tray:set-indicator', on),

  // Main window pushes live focus state to main process (every second when active).
  pushFocusState: (state: unknown) => ipcRenderer.send('tray:push-focus-state', state),
  // While a focus or HyperGlance countdown runs, this window's timers keep full
  // speed behind other apps, so a phase ends on time (#2623).
  setBackgroundThrottling: (allowed: boolean) => ipcRenderer.send('window:set-background-throttling', !!allowed),

  // Tray popup receives live focus state forwarded from the main window.
  onFocusState: (callback: (state: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, state: unknown) => callback(state);
    ipcRenderer.on('tray:focus-state', handler);
    return () => ipcRenderer.removeListener('tray:focus-state', handler);
  },

  // Main window pushes active reminders to the tray popup whenever they change.
  pushReminders: (reminders: unknown) => ipcRenderer.send('tray:push-reminders', reminders),

  // Tray popup receives the active reminder list forwarded from the main window.
  onReminders: (callback: (reminders: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, reminders: unknown) => callback(reminders);
    ipcRenderer.on('tray:reminders', handler);
    return () => ipcRenderer.removeListener('tray:reminders', handler);
  },

  // Tray popup receives its own on-screen visibility from the main process,
  // which owns every show/hide call site. Re-sent after each reload, so the
  // popup knows its current state immediately rather than at the next
  // transition. Used to skip work that is pointless while it is off screen.
  onTrayVisibility: (callback: (visible: boolean) => void) => {
    const handler = (_: Electron.IpcRendererEvent, visible: boolean) => callback(visible);
    ipcRenderer.on('tray:visibility', handler);
    return () => ipcRenderer.removeListener('tray:visibility', handler);
  },

  // Main window pushes the currently-in-progress task to the tray popup.
  pushCurrentTask: (task: unknown) => ipcRenderer.send('tray:push-current-task', task),

  // Tray popup receives the currently-in-progress task forwarded from the main window.
  onCurrentTask: (callback: (task: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, task: unknown) => callback(task);
    ipcRenderer.on('tray:current-task', handler);
    return () => ipcRenderer.removeListener('tray:current-task', handler);
  },

  // Registers (or clears) a system-wide hotkey that shows the tray popup.
  // Pass an empty string to unregister. Returns true if registration succeeded.
  setGlobalHotkey: (accelerator: string) => ipcRenderer.invoke('hotkey:register', accelerator),

  // Registers (or clears) a system-wide hotkey that shows the main app window.
  setMainWindowHotkey: (accelerator: string) => ipcRenderer.invoke('hotkey:register-main-window', accelerator),

  // Background settings: keep running in the tray when the window closes
  // (Windows) and open at login (macOS, Windows). Both resolve to { supported,
  // keepRunningSupported, keepRunning, openAtLogin, openAtLoginNeedsApproval }
  // (null from a sender other than the main window); set takes a partial patch
  // and returns the settings as applied (electron/backgroundMode.ts).
  getBackgroundSettings: () => ipcRenderer.invoke('shell:get-background-settings'),
  setBackgroundSettings: (patch: { keepRunning?: boolean; openAtLogin?: boolean }) =>
    ipcRenderer.invoke('shell:set-background-settings', patch),

  // In-app updates (direct-download builds; electron/appUpdater.ts). The main
  // process owns the updater: the page reads a snapshot and asks for a check,
  // a download, or a restart, and only the main window is answered. Every call
  // resolves to the snapshot { supported, installsOnQuit, phase, version,
  // percent, error, checkedAt, checkFailed, autoDownload, currentVersion,
  // releaseUrl }; `supported: false`
  // is a build that does not update itself (an unpacked directory, a
  // development run). `installsOnQuit: false` is a .deb, whose install asks
  // for a password and so waits for the user (electron/appUpdaterDeb.ts).
  // The Mac App Store build has no listener behind these channels at all, and
  // the page does not call them there (src/hooks/useAppUpdates.js).
  updater: {
    get: (): Promise<unknown> => ipcRenderer.invoke('updater:get'),
    check: (): Promise<unknown> => ipcRenderer.invoke('updater:check'),
    download: (): Promise<unknown> => ipcRenderer.invoke('updater:download'),
    install: (): Promise<boolean> => ipcRenderer.invoke('updater:install'),
    setAutoDownload: (value: boolean): Promise<unknown> => ipcRenderer.invoke('updater:set-auto-download', value),
    onState: (callback: (snapshot: unknown) => void) => {
      const handler = (_: Electron.IpcRendererEvent, snapshot: unknown) => callback(snapshot);
      ipcRenderer.on('updater:state', handler);
      return () => ipcRenderer.removeListener('updater:state', handler);
    },
  },

  // Subscriptions — StoreKit 2 via inAppPurchase + RevenueCat entitlement checks.
  // macOS only; always returns { active: false } on non-macOS platforms.
  subscriptionStatus: (): Promise<{ active: boolean; productId: string | null }> =>
    ipcRenderer.invoke('subscription:status'),
  subscriptionPurchase: (productId: string): Promise<void> =>
    ipcRenderer.invoke('subscription:purchase', productId),
  subscriptionRestore: (): Promise<void> =>
    ipcRenderer.invoke('subscription:restore'),
  subscriptionPrices: (): Promise<{ yearly: string | null; lifetime: string | null; yearlyTrialDays: number | null }> =>
    ipcRenderer.invoke('subscription:prices'),
  onSubscriptionEvent: (callback: (event: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: unknown) => callback(event);
    ipcRenderer.on('subscription:event', handler);
    return () => ipcRenderer.removeListener('subscription:event', handler);
  },
  onSubscriptionPricesReady: (callback: (prices: { yearly: string | null; lifetime: string | null; yearlyTrialDays: number | null }) => void) => {
    const handler = (_: Electron.IpcRendererEvent, prices: { yearly: string | null; lifetime: string | null; yearlyTrialDays: number | null }) => callback(prices);
    ipcRenderer.on('subscription:prices-ready', handler);
    return () => ipcRenderer.removeListener('subscription:prices-ready', handler);
  },

  // App Store region signal + the source that produced it:
  //   { country: string, source: 'locale' | 'none' }
  // country is an uppercase ISO code (alpha-2, e.g. "CN"; '' if unknown), read from
  // the OS region (app.getLocaleCountryCode). Used to comply with regional legal
  // requirements — e.g. suppressing generative-AI features on the China storefront
  // (App Store Guideline 5 / MIIT). macOS only; other platforms return
  // { country: '', source: 'none' }.
  getStorefrontCountry: (): Promise<{ country: string; source: 'locale' | 'none' }> =>
    ipcRenderer.invoke('storefront:country'),

  // iCloud sync — reads/writes dayglance-sync.json in the shared ubiquitous container.
  // macOS only; returns null/false on other platforms.
  readICloud: (): Promise<string | null> => ipcRenderer.invoke('icloud:read'),
  writeICloud: (json: string): Promise<boolean> => ipcRenderer.invoke('icloud:write', json),
  onICloudChanged: (callback: (json: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, json: string) => callback(json);
    ipcRenderer.on('icloud:changed', handler);
    return () => ipcRenderer.removeListener('icloud:changed', handler);
  },

  // iCloud file operations — intents and multi-user sync (supplemental to WebDAV)
  listICloudFiles: (relativePath: string): Promise<string[]> =>
    ipcRenderer.invoke('icloud:list-files', relativePath),
  readICloudFile: (relativePath: string): Promise<string | null> =>
    ipcRenderer.invoke('icloud:read-file', relativePath),
  writeICloudFile: (relativePath: string, content: string): Promise<boolean> =>
    ipcRenderer.invoke('icloud:write-file', relativePath, content),
  deleteICloudFile: (relativePath: string): Promise<boolean> =>
    ipcRenderer.invoke('icloud:delete-file', relativePath),
  makeICloudDir: (relativePath: string): Promise<boolean> =>
    ipcRenderer.invoke('icloud:make-dir', relativePath),

  // Native calendar (macOS / EventKit) — read-only access to the system Calendar
  // via a signed Swift helper spawned by the main process. Mirrors the mobile
  // bridge's JSON contract so the renderer reuses nativeEventToTask unchanged.
  // All return empty/false on non-macOS platforms.
  requestCalendarAccess: (): Promise<{ granted: boolean }> =>
    ipcRenderer.invoke('calendar:request-access'),
  // The main process caches this list (5 min TTL) so both renderers don't each
  // spawn the helper. `force` bypasses that cache for an explicit user refresh.
  getCalendars: (force?: boolean): Promise<Array<{ id: string; name: string; accountName: string; color: string }>> =>
    ipcRenderer.invoke('calendar:get-calendars', force === true),
  // Returns a per-day map { "YYYY-MM-DD": Event[] } covering [startDate, endDate] inclusive.
  getCalendarEvents: (startDate: string, endDate: string): Promise<Record<string, unknown[]>> =>
    ipcRenderer.invoke('calendar:get-events', startDate, endDate),
  // Whether macOS lets the app read calendars: notDetermined, denied,
  // restricted, writeOnly, fullAccess (authorized before macOS 14), or
  // unavailable / unknown.
  getCalendarAuthStatus: (): Promise<{ status: string }> =>
    ipcRenderer.invoke('calendar:auth-status'),
  // Opens System Settings > Privacy & Security > Calendars.
  openCalendarPrivacySettings: (): Promise<boolean> =>
    ipcRenderer.invoke('calendar:open-privacy-settings'),

  // On-device speech recognition (macOS): a signed Swift helper wrapping
  // SFSpeechRecognizer, spawned and driven by the main process
  // (electron/speech.ts). This is the desktop leg of the DayGlanceNative speech
  // contract Android and iOS implement; src/native.js adapts it to the same
  // synchronous string API, so voice input works without an AI provider.
  // `supported` is resolved ONCE here rather than per call: the voice modal
  // reads it on every render, and a sync IPC round-trip per render would stall
  // the renderer for nothing. False on Windows/Linux and when the helper did
  // not ship.
  speech: {
    supported: (() => {
      // Never let this hang or throw the whole bridge: no handler means no speech.
      try { return ipcRenderer.sendSync('speech:supports') === true; } catch { return false; }
    })(),
    start: () => ipcRenderer.send('speech:start'),
    stop: () => ipcRenderer.send('speech:stop'),
    cancel: () => ipcRenderer.send('speech:cancel'),
    // partial / final / error, in the exact shape window.__speechEvent expects.
    onEvent: (callback: (event: unknown) => void) => {
      const handler = (_: Electron.IpcRendererEvent, event: unknown) => callback(event);
      ipcRenderer.on('speech:event', handler);
      return () => ipcRenderer.removeListener('speech:event', handler);
    },
  },

  // Apple Intelligence (macOS): Apple's on-device language model as an AI
  // provider, through a signed Swift helper the main process drives
  // (electron/intelligence.ts). The renderer speaks the same three messages
  // to it that the iPhone shell answers (src/appleIntelligence.js).
  // `supported` says only that the helper shipped (false on Windows/Linux);
  // whether this Mac can run the model is the helper's own `status` answer.
  appleIntelligence: {
    supported: (() => {
      try { return ipcRenderer.sendSync('intelligence:supports') === true; } catch { return false; }
    })(),
    send: (message: unknown): Promise<unknown> => ipcRenderer.invoke('intelligence:send', message),
  },

  // Tray popup listens for the signal to focus the quick-add input.
  onFocusQuickAdd: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('tray:focus-quick-add', handler);
    return () => ipcRenderer.removeListener('tray:focus-quick-add', handler);
  },

  // Obsidian vault — folder access held by the main process on every desktop
  // platform. On macOS a security-scoped bookmark keeps it alive across
  // relaunch under the App Sandbox; on Windows/Linux a plain persisted path is
  // used and restore verifies it is still reachable. The renderer drives file
  // I/O through the shim in src/obsidianElectronHandle.js.
  obsidian: {
    pick: (): Promise<{ path: string; name: string } | null> => ipcRenderer.invoke('obsidian:pick'),
    restore: (): Promise<{ path: string; name: string } | null> => ipcRenderer.invoke('obsidian:restore'),
    disconnect: (): Promise<boolean> => ipcRenderer.invoke('obsidian:disconnect'),
    // Opens a note in the Obsidian app. The main process builds the obsidian://
    // URL from the vault path it holds — the renderer passes only a note name,
    // so the http/https-only external-URL allowlist stays intact.
    openNote: (noteName: string): Promise<boolean> =>
      ipcRenderer.invoke('obsidian:open-note', noteName),
    stat: (relativePath: string): Promise<{ kind: 'file' | 'directory' } | null> =>
      ipcRenderer.invoke('obsidian:stat', relativePath),
    listDir: (relativePath: string): Promise<Array<{ name: string; kind: 'file' | 'directory' }>> =>
      ipcRenderer.invoke('obsidian:list-dir', relativePath),
    readFile: (relativePath: string): Promise<{ text?: string; lastModified?: number; notFound?: boolean; error?: string }> =>
      ipcRenderer.invoke('obsidian:read-file', relativePath),
    writeFile: (relativePath: string, content: string): Promise<boolean> =>
      ipcRenderer.invoke('obsidian:write-file', relativePath, content),
    // Pushes the device-local launch-on-write toggle to the main process,
    // which owns the post-write debounce and fires the obsidian:// deep link
    // itself. Boolean only — no URI ever crosses this boundary.
    setLaunchOnWrite: (enabled: boolean): Promise<boolean> =>
      ipcRenderer.invoke('obsidian:set-launch-on-write', enabled),
  },

  // Direct Access sync — dayglance-sync.json in a folder the user picked, kept
  // in step across devices by a third-party tool (Drive, Dropbox, OneDrive,
  // Syncthing). Folder access is held by the main process exactly as the
  // Obsidian vault's is (electron/directAccess.ts); the renderer drives it
  // through src/sync/directAccessTransport.js and only ever sees a folder name.
  directAccess: {
    pick: (): Promise<unknown> => ipcRenderer.invoke('direct-access:pick'),
    restore: (): Promise<unknown> => ipcRenderer.invoke('direct-access:restore'),
    disconnect: (): Promise<boolean> => ipcRenderer.invoke('direct-access:disconnect'),
    status: (): Promise<unknown> => ipcRenderer.invoke('direct-access:status'),
    // { kind: 'absent' | 'downloading' | 'error' | 'text', text?, error? }
    read: (): Promise<unknown> => ipcRenderer.invoke('direct-access:read'),
    write: (json: string): Promise<boolean> => ipcRenderer.invoke('direct-access:write', json),
    deleteFile: (): Promise<boolean> => ipcRenderer.invoke('direct-access:delete'),
    onChanged: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on('direct-access:changed', handler);
      return () => ipcRenderer.removeListener('direct-access:changed', handler);
    },
    // Files by path, relative to the folder and confined to it in the main
    // process (the household roster, Phase 5; intents, Phase 7).
    paths: {
      list: (rel: string): Promise<string[] | null> => ipcRenderer.invoke('direct-access:list-files', rel),
      read: (rel: string): Promise<unknown> => ipcRenderer.invoke('direct-access:read-file', rel),
      write: (rel: string, text: string): Promise<boolean> => ipcRenderer.invoke('direct-access:write-file', rel, text),
      remove: (rel: string): Promise<boolean> => ipcRenderer.invoke('direct-access:delete-file', rel),
      makeDir: (rel: string): Promise<boolean> => ipcRenderer.invoke('direct-access:make-dir', rel),
    },
  },
});
