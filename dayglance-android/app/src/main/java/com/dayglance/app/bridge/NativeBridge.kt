package com.dayglance.app.bridge

import android.content.Context
import android.content.Intent
import android.media.MediaRecorder
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import com.dayglance.app.BuildConfig
import com.dayglance.app.R
import com.dayglance.app.alarm.ClockAlarm
import com.dayglance.app.data.HealthRepository
import com.dayglance.app.data.SharedDataStore
import com.dayglance.app.data.ShareText
import com.dayglance.app.settings.SettingsActivity
import org.json.JSONObject
import java.io.File

/**
 * Main bridge — exposed to JS as `window.DayGlanceNative`.
 *
 * Delegates to sub-bridges. The web frontend feature-detects this object:
 *
 *   if (window.DayGlanceNative) { ... }
 *
 * Each method is annotated with @JavascriptInterface so the Android runtime
 * makes it accessible from JavaScript.
 */
class NativeBridge(
    private val context: Context,
    healthRepository: HealthRepository,
    onRequestHealthPermission: () -> Unit,
    private val onAppReady: (() -> Unit)? = null,
    // GLANCEvault native SSE (Path 2). The renderer drives these to declare "SSE
    // desired on/off" and hand over the vault connection; the Activity wires them
    // to a VaultSseClient that owns the actual socket + lifecycle. Default no-ops so
    // a shell that doesn't provide them simply reports SSE unsupported.
    private val onStartVaultSse: ((url: String, token: String, accountId: String) -> Unit)? = null,
    private val onStopVaultSse: (() -> Unit)? = null,
    // Async HTTP (#2048): receives { id, result } JSON for each httpRequestAsync
    // call; the Activity wires it to window.__dgNativeHttpDone. Null means the
    // shell can't deliver results, and httpRequestAsync answers with an error.
    private val onHttpResult: ((json: String) -> Unit)? = null,
) {

    private val health = HealthBridge(healthRepository, onRequestHealthPermission)
    private val calendar = CalendarBridge(context)
    private val obsidian = ObsidianBridge(context)
    private val notifications = NotificationBridge(context)
    private val focus = FocusBridge(context, notifications)
    private val dataStore = SharedDataStore(context)
    private val http = HttpBridge()
    private val cryptoKey = CryptoKeyBridge(context)

    init { InstalledCaHosts.load(context) }

    private var mediaRecorder: MediaRecorder? = null
    private var recordingFile: File? = null

    // On-device speech recognition — attached after the WebView exists
    // (SpeechBridge needs it to deliver __speechEvent callbacks) and detached
    // from Activity.onDestroy. Null until then; the JS side feature-detects
    // via supportsSpeechRecognition().
    private var speech: SpeechBridge? = null

    fun attachSpeechBridge(bridge: SpeechBridge) { speech = bridge }

    fun destroySpeechBridge() {
        speech?.destroy()
        speech = null
    }

    // ── Speech recognition (on-device STT — no AI provider required) ────────

    @JavascriptInterface
    fun supportsSpeechRecognition(): String =
        if (speech?.isAvailable() == true) "true" else "false"

    @JavascriptInterface
    fun startSpeechRecognition(): String =
        speech?.start() ?: """{"error":"speech bridge unavailable"}"""

    @JavascriptInterface
    fun stopSpeechRecognition(): String {
        speech?.stop()
        return "ok"
    }

    @JavascriptInterface
    fun cancelSpeechRecognition(): String {
        speech?.cancel()
        return "ok"
    }

    // ── Audio recording ─────────────────────────────────────────────────────

    /**
     * Starts native audio capture using Android's MediaRecorder.
     * Returns "ok" on success, or JSON {"error":"..."} on failure.
     *
     * Called by the JS voice-to-task feature instead of getUserMedia(),
     * which is unreliable inside Android WebView.
     */
    @JavascriptInterface
    fun startRecording(): String {
        return try {
            mediaRecorder?.release()
            mediaRecorder = null

            val file = File(context.cacheDir, "voice_input.mp4")
            recordingFile = file

            @Suppress("DEPRECATION")
            val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context)
            } else {
                MediaRecorder()
            }
            recorder.apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioSamplingRate(16000)
                setAudioEncodingBitRate(32000)
                setOutputFile(file.absolutePath)
                prepare()
                start()
            }
            mediaRecorder = recorder
            "ok"
        } catch (e: Exception) {
            val msg = (e.message ?: "unknown").replace("\\", "\\\\").replace("\"", "\\\"")
            """{"error":"$msg"}"""
        }
    }

    /**
     * Stops native audio capture and returns the recording as a base64 data URL
     * ("data:audio/mp4;base64,...") that JS can convert to a Blob for transcription.
     * Returns JSON {"error":"..."} if no recording was active or on failure.
     */
    @JavascriptInterface
    fun stopRecording(): String {
        return try {
            val recorder = mediaRecorder ?: return """{"error":"no active recording"}"""
            recorder.stop()
            recorder.release()
            mediaRecorder = null

            val file = recordingFile ?: return """{"error":"no recording file"}"""
            recordingFile = null

            val bytes = file.readBytes()
            file.delete()

            val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            "data:audio/mp4;base64,$base64"
        } catch (e: Exception) {
            val msg = (e.message ?: "unknown").replace("\\", "\\\\").replace("\"", "\\\"")
            """{"error":"$msg"}"""
        }
    }

    // ── Health Connect ──────────────────────────────────────────────────────

    @JavascriptInterface
    fun getSteps(date: String): String = health.getSteps(date)

    @JavascriptInterface
    fun getSleep(date: String): String = health.getSleep(date)

    @JavascriptInterface
    fun checkHealthPermission(): String = health.checkPermission()

    @JavascriptInterface
    fun checkStepsPermission(): String = health.checkStepsPermission()

    @JavascriptInterface
    fun checkSleepPermission(): String = health.checkSleepPermission()

    @JavascriptInterface
    fun requestHealthPermission(): String = health.requestPermission()

    // ── Calendar ────────────────────────────────────────────────────────────

    @JavascriptInterface
    fun getCalendars(): String = calendar.getCalendars()

    @JavascriptInterface
    fun getEvents(date: String): String = calendar.getEvents(date)

    @JavascriptInterface
    fun createEvent(eventJson: String): String = calendar.createEvent(eventJson)

    @JavascriptInterface
    fun updateEvent(eventJson: String): String = calendar.updateEvent(eventJson)

    @JavascriptInterface
    fun deleteEvent(eventId: String): String = calendar.deleteEvent(eventId)

    // ── Obsidian ────────────────────────────────────────────────────────────

    // Read contract (#1461, same as ObsidianBridge.getDailyNote): "" means
    // determinately absent-or-empty, NULL means the read failed — JS must
    // never treat a failure as an empty note.
    @JavascriptInterface
    fun getDailyNote(date: String): String? = obsidian.getDailyNote(date)

    // Same "" = absent / NULL = undetermined contract as the repository.
    @JavascriptInterface
    fun getCommunityPlugins(): String? = obsidian.getCommunityPlugins()

    @JavascriptInterface
    fun getHeartbeat(): String? = obsidian.getHeartbeat()

    @JavascriptInterface
    fun listNotes(folder: String): String = obsidian.listNotes(folder)

    @JavascriptInterface
    fun appendToNote(path: String, content: String): Boolean = obsidian.appendToNote(path, content)

    @JavascriptInterface
    fun getTasksFromNote(path: String): String = obsidian.getTasksFromNote(path)

    // ── Next alarm (GLANCEahead) ────────────────────────────────────────────

    /**
     * Epoch millis of the next alarm set in a CLOCK app, or -1 when there is
     * none. AlarmManager.getNextAlarmClock() needs no permission, but it
     * returns any app's alarm clock — a calendar's event alarm too — so the
     * alarm counts only when a clock app created it (ClockAlarm). GLANCEahead
     * uses this for its "when am I waking up?" line.
     */
    @JavascriptInterface
    fun getNextAlarm(): Long = ClockAlarm.nextTriggerMillis(context) ?: -1L

    // ── Notifications ───────────────────────────────────────────────────────

    @JavascriptInterface
    fun scheduleReminder(id: String, title: String, body: String, triggerAtMillis: Long) =
        notifications.scheduleReminder(id, title, body, triggerAtMillis)

    @JavascriptInterface
    fun cancelReminder(id: String) = notifications.cancelReminder(id)

    @JavascriptInterface
    fun showNotification(title: String, body: String) = notifications.showNotification(title, body)

    /**
     * Shows a rich task reminder notification with Snooze / Mark Complete action buttons.
     * Called by the JS reminder engine when running in the native WebView.
     */
    @JavascriptInterface
    fun showTaskNotification(
        reminderId: String,
        taskId: String,
        title: String,
        body: String,
        type: String,
        isCalendarEvent: Boolean,
    ) = notifications.showTaskNotification(reminderId, taskId, title, body, type, isCalendarEvent)

    /**
     * Replaces the full set of scheduled background reminder alarms.
     * Called by the JS layer whenever tasks or reminder settings change.
     * Also persists the list so ReminderReceiver can reschedule on device boot.
     *
     * [remindersJson] — JSON array of { id, taskId, title, body, type, isCalendarEvent, triggerAtMillis }
     */
    @JavascriptInterface
    fun syncReminders(remindersJson: String) = notifications.syncReminders(remindersJson)

    /** Posts or updates the sticky Up Next notification on the lock screen / drawer. */
    @JavascriptInterface
    fun updateUpNextNotification(taskJson: String) = notifications.updateUpNextNotification(taskJson)

    /** Cancels the Up Next notification (called when no upcoming tasks remain today). */
    @JavascriptInterface
    fun cancelUpNextNotification() = notifications.cancelUpNextNotification()

    /**
     * Posts or updates the persistent focus timer notification.
     *
     * [remainingSeconds] is passed as an Int (avoiding JS→Java Long precision issues).
     * Kotlin computes endEpochMillis = System.currentTimeMillis() + remainingSeconds * 1000L
     * and uses the native chronometer (setChronometerCountDown) for a live countdown.
     *
     * When paused: shows static "MM:SS remaining · Paused" text.
     *
     * Action buttons write a pendingFocusAction to SharedPreferences. JS reads it
     * via getFocusPendingAction() polling every ~500 ms.
     */
    @JavascriptInterface
    fun showFocusTimerNotification(phase: String, remainingSeconds: Int, isPaused: Boolean, cycleCount: Int) =
        notifications.showFocusTimerNotification(phase, remainingSeconds, isPaused, cycleCount)

    /** Cancels the focus timer notification. Call when the session ends or is dismissed. */
    @JavascriptInterface
    fun dismissFocusTimerNotification() = notifications.dismissFocusTimerNotification()

    /**
     * Returns and clears any pending focus timer action from a notification button tap.
     * Returns "focus-pause" | "focus-resume" | "focus-stop", or "" if none pending.
     *
     * Called by JS at ~500 ms intervals while a focus session is active so that
     * notification button taps are picked up even when the app is already in the
     * foreground (visibilitychange doesn't fire in that case).
     */
    @JavascriptInterface
    fun getFocusPendingAction(): String = notifications.getFocusPendingAction()

    // ── Widget snapshot ──────────────────────────────────────────────────────

    /**
     * Receives the full agenda snapshot from the JS app and stores it in
     * SharedDataStore so the home screen widget can render it.
     *
     * Called by the web app whenever any state that affects the Glance tab
     * changes (task edits, habit logs, routine changes, etc.), and on every
     * app startup after data is loaded.
     *
     * [snapshotJson] schema:
     * {
     *   date, dateLabel, steps,
     *   overdue:   [{ id, title, colorHex, overdueType, startTime }],
     *   habits:    [{ id, name, colorHex, ringColorHex, count, target, type, progress, complete }],
     *   allDay:    [{ id, title, colorHex }],
     *   deadlines: [{ id, title, colorHex }],
     *   sections:  [{ type:"frame"|"unframed", name?, colorHex?, start?, end?,
     *                 availableMinutes?, busy?, tasks:[{ id, title, colorHex, startTime, duration, tags[] }] }],
     *   routines:  [{ id, name, startTime, isAllDay }],
     *   updatedAt
     * }
     */
    @JavascriptInterface
    fun updateWidgetSnapshot(snapshotJson: String) {
        try {
            // Android has no hard cap (SharedPreferences takes it), but the same
            // signal as iOS: past 300 KB the day-keyed payload has outgrown its
            // measurement (utils/widgetDayProjection.js), and someone should know.
            if (snapshotJson.length > 300_000) {
                android.util.Log.w("DayGlanceWidget", "Widget snapshot is ${snapshotJson.length} chars, past the 300 KB warning line. Something grew — see utils/widgetDayProjection.js.")
            }
            dataStore.widgetSnapshot = snapshotJson
            dataStore.widgetSnapshotUpdatedAt = System.currentTimeMillis()
            // The day boundary alarm rides every push: it is what re-renders the
            // widgets at 00:00 when nothing else wakes the device.
            runCatching { com.dayglance.app.widget.MidnightRolloverReceiver.arm(context) }
            // A push whose only change is to a day the widgets are not showing
            // (day-keyed payload, see utils/widgetSnapshotDedupe.js) is stored
            // and NOT broadcast: the JS side says so with reloadWidgets=false.
            // The data is there for the midnight alarm and the next render;
            // no widget redraws for something invisible.
            if (!com.dayglance.app.widget.WidgetSnapshotEnvelope.wantsReload(snapshotJson)) return
            com.dayglance.app.widget.DayGlanceWidget.requestUpdate(context)
            com.dayglance.app.widget.UpNextWidget.requestUpdate(context)
            com.dayglance.app.widget.GoalWidget.requestUpdate(context)
            com.dayglance.app.widget.ProjectWidget.requestUpdate(context)
            com.dayglance.app.widget.MonthGridWidget.requestUpdate(context)
            com.dayglance.app.widget.MonthAgendaWidget.requestUpdate(context)
            com.dayglance.app.widget.dial.DayDialWidget.requestUpdate(context)
            // Kick off the native alarm chain so the Up Next notification keeps
            // updating even when the WebView is suspended in the background.
            com.dayglance.app.notifications.UpNextNotificationUpdater.schedule(context)
        } catch (_: Throwable) { /* ignore — widget is non-critical */ }
    }

    // ── App language (Android 13+ per-app locale) ────────────────────────────

    /** {"supported": bool, "tag": string|null}. See [LocaleBridge]. */
    @JavascriptInterface
    fun getAppLocale(): String = LocaleBridge.describe(context)

    /**
     * Hands an explicit in-app language choice to Android, so widgets, the Up
     * Next notification, tiles and shortcuts follow it. Only the picker calls
     * this, never startup detection. An empty tag returns to the system language.
     */
    @JavascriptInterface
    fun setAppLocale(tag: String) = LocaleBridge.set(context, tag)

    // ── HTTP ─────────────────────────────────────────────────────────────────

    /**
     * Performs a synchronous HTTP request from native code, bypassing CORS.
     *
     * Kept for older web bundles only. It blocks the WebView's JS thread (input
     * and rendering) for the whole request, so a slow or failing server froze
     * the app (#2048); the renderer uses httpRequestAsync when it exists.
     *
     * Returns JSON: { status: number, ok: boolean, body: string, error?: string }
     */
    @JavascriptInterface
    fun httpRequest(method: String, url: String, headersJson: String, body: String): String =
        http.request(method, url, headersJson, body)

    /**
     * Asynchronous HTTP request (#2048). Returns immediately; the request runs on
     * HttpBridge's worker pool and the result is delivered as
     * { "id": callId, "result": { status, ok, body, headers?, error? } }
     * through onHttpResult (window.__dgNativeHttpDone in the renderer).
     */
    @JavascriptInterface
    fun httpRequestAsync(callId: String, method: String, url: String, headersJson: String, body: String) {
        val sink = onHttpResult ?: return
        HttpBridge.workers.execute {
            val raw = http.request(method, url, headersJson, body)
            val result = try { JSONObject(raw) } catch (_: Exception) { JSONObject(HttpBridge.errorResult("invalid bridge result")) }
            sink(JSONObject().put("id", callId).put("result", result).toString())
        }
    }

    /** Capability probe: the renderer uses httpRequestAsync only when this is true. */
    @JavascriptInterface
    fun supportsAsyncHttp(): Boolean = onHttpResult != null

    // ── Installed CAs for a sync server (#2695, InstalledCaHosts) ─────────────

    /** Whether the user switched on "Trust certificates installed on this phone" for [url]'s host. */
    @JavascriptInterface
    fun isInstalledCaTrusted(url: String): Boolean =
        InstalledCaHosts.isTrusted(url)

    /** Switches it on or off for [url]'s host. Returns whether it was stored. */
    @JavascriptInterface
    fun setInstalledCaTrusted(url: String, trusted: Boolean): Boolean {
        LanTrust.forgetCas()
        return InstalledCaHosts.set(context, url, trusted)
    }

    /** [urlsJson]: a JSON array of the saved sync servers' URLs. Any other host is forgotten. */
    @JavascriptInterface
    fun keepInstalledCaTrust(urlsJson: String) {
        val urls = try { org.json.JSONArray(urlsJson) } catch (_: Exception) { return }
        InstalledCaHosts.keepOnly(context, List(urls.length()) { urls.optString(it) })
    }

    // ── GLANCEvault native SSE (Path 2) ───────────────────────────────────────

    /**
     * Capability probe read by the renderer's `detectSseTransport()`. Returning
     * true is what makes the renderer pick the 'native-bridge' transport (a native
     * SSE reader feeding frames in) instead of degrading to polling-only.
     */
    @JavascriptInterface
    fun isVaultSseSupported(): Boolean = true

    /**
     * Renderer → "SSE desired ON" with the vault connection. The native reader
     * connects when the Activity is foreground and reconnects on drop; the renderer
     * keeps polling as the backstop regardless.
     */
    @JavascriptInterface
    fun startVaultSse(vaultUrl: String, token: String, accountId: String) {
        onStartVaultSse?.invoke(vaultUrl, token, accountId)
    }

    /** Renderer → "SSE desired OFF" (vault disabled / teardown). */
    @JavascriptInterface
    fun stopVaultSse() {
        onStopVaultSse?.invoke()
    }

    // ── File sharing ─────────────────────────────────────────────────────────

    /**
     * Saves [content] to the app's cache directory as [filename] then launches
     * the system share sheet so the user can send it to Files, Drive, etc.
     *
     * This is the Android replacement for the web `<a download>` trick, which
     * is silently ignored inside a WebView.
     *
     * Returns JSON: { "success": true } or { "success": false, "error": "…" }
     */
    @JavascriptInterface
    fun shareFile(filename: String, content: String): String {
        return try {
            val file = File(context.cacheDir, filename)
            file.writeText(content)
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                file
            )
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "application/json"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, filename)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val chooser = Intent.createChooser(sendIntent, context.getString(R.string.share_backup)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(chooser)
            """{"success":true}"""
        } catch (e: Exception) {
            val msg = (e.message ?: "unknown").replace("\\", "\\\\").replace("\"", "\\\"")
            """{"success":false,"error":"$msg"}"""
        }
    }

    // ── Focus mode ───────────────────────────────────────────────────────────

    /**
     * Called when the JS app enters focus mode.
     * Hides system bars (immersive mode), cancels own reminder alarms, and
     * enables Do Not Disturb (INTERRUPTION_FILTER_ALARMS) if permission has
     * been granted.
     *
     * Returns JSON: { "dndEnabled": bool }
     */
    @JavascriptInterface
    fun enterFocusMode(): String = focus.enter()

    /**
     * Called when the JS app exits focus mode (including after the stats screen).
     * Restores system bars, previous DND filter, and rescheduled reminder alarms.
     */
    @JavascriptInterface
    fun exitFocusMode() = focus.exit()

    /**
     * Enters or exits immersive mode (hides/shows system bars) without the
     * DND and alarm side effects of full focus mode. Used by hyperGLANCE.
     */
    @JavascriptInterface
    fun setImmersiveMode(enter: Boolean) = focus.setImmersive(enter)

    /** Returns true if the user has granted Do Not Disturb access to this app. */
    @JavascriptInterface
    fun isDndPermissionGranted(): Boolean = focus.isDndPermissionGranted()

    /**
     * Opens the system Do Not Disturb access settings screen so the user can
     * grant ACCESS_NOTIFICATION_POLICY to this app.
     */
    @JavascriptInterface
    fun requestDndPermission() = focus.requestDndPermission()

    // ── UI ───────────────────────────────────────────────────────────────────

    /**
     * Called by the web app whenever its own dark/light mode changes so the
     * native side can match the status-bar icon colour to the app theme.
     *
     * The app has its own dark-mode toggle (stored in localStorage) that is
     * independent of the Android OS dark-mode setting, so reading
     * resources.configuration.uiMode from Kotlin gives the wrong answer.
     *
     * [isDark] — true  → app is in dark mode → use light (white) icons
     *            false → app is in light mode → use dark (black) icons
     */
    @JavascriptInterface
    fun setStatusBarAppearance(isDark: Boolean) {
        // Persist so MainActivity.applyStatusBarAppearance() can use the app
        // preference instead of the system night-mode on future onResume/onPageFinished calls.
        dataStore.appDarkMode = isDark
        val activity = context as? android.app.Activity ?: return
        activity.runOnUiThread {
            // isStatusBarContrastEnforced is deprecated in API 35 (ignored in edge-to-edge
            // mode), but there is no replacement — suppress rather than remove the call.
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                @Suppress("DEPRECATION")
                activity.window.isStatusBarContrastEnforced = false
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                val appearance = if (!isDark) android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS else 0
                activity.window.insetsController?.setSystemBarsAppearance(
                    appearance,
                    android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,
                )
            } else {
                androidx.core.view.WindowCompat.getInsetsController(
                    activity.window,
                    activity.window.decorView,
                ).isAppearanceLightStatusBars = !isDark
            }
        }
    }

    // ── Sync key (Android Keystore) ───────────────────────────────────────────

    @JavascriptInterface
    fun storeSyncKey(b64: String?) = cryptoKey.storeSyncKey(b64)

    @JavascriptInterface
    fun getSyncKey(): String = cryptoKey.getSyncKey()

    // Per-slot storage (CryptoKeyBridge): the GLANCEvault DB root key keeps its
    // own slot so it and the file-tier key (the legacy slot above) cannot
    // overwrite each other. The page prefers these when present; without
    // them both keys shared one slot, and a Direct Access unlock on the phone
    // replaced the vault key, which then failed its account check
    // ("passphrase doesn't match", 2026-10-10).
    @JavascriptInterface
    fun storeSyncKeyForSlot(slot: String, b64: String?) = cryptoKey.storeSyncKeyForSlot(slot, b64)

    @JavascriptInterface
    fun getSyncKeyForSlot(slot: String): String = cryptoKey.getSyncKeyForSlot(slot)

    // ── Settings ─────────────────────────────────────────────────────────────

    /**
     * Opens the native SettingsActivity (Obsidian vault, daily note config).
     * Must dispatch on the main thread since JS interface callbacks are background.
     */
    @JavascriptInterface
    fun openSettings() {
        val intent = Intent(context, SettingsActivity::class.java)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }

    /**
     * What the GLANCElauncher card in Settings is shown on, as JSON
     * `{"sdk", "installed", "url"}` (LauncherPromo; src/utils/launcherPromo.js
     * decides). `url` is the flavour's BuildConfig.LAUNCHER_PROMO_URL, empty
     * where the build offers no link. Not on the headless bridge.
     */
    @JavascriptInterface
    fun launcherPromoInfo(): String = LauncherPromo.describe(
        Build.VERSION.SDK_INT,
        LauncherPromo.isInstalled(context),
        BuildConfig.LAUNCHER_PROMO_URL,
    )

    /**
     * Returns a JSON object describing a pending action triggered by a notification
     * action button (e.g. Mark Complete), then clears it. Returns "" if none pending.
     *
     * Format: { "action": "complete", "taskId": "..." }
     *
     * The JS layer calls this on every visibilitychange event to pick up actions
     * that happened while the app was backgrounded.
     */
    @JavascriptInterface
    fun getPendingAction(): String {
        // Voice input shortcut takes priority — open mic immediately on launch
        if (dataStore.pendingVoiceInput) {
            dataStore.pendingVoiceInput = false
            return """{"action":"voice_input"}"""
        }
        if (dataStore.pendingAddTask) {
            dataStore.pendingAddTask = false
            return """{"action":"add_task"}"""
        }
        if (dataStore.pendingAddInboxTask) {
            dataStore.pendingAddInboxTask = false
            return """{"action":"add_inbox_task"}"""
        }
        val shareText = dataStore.pendingShareText
        if (shareText != null) {
            dataStore.pendingShareText = null
            return ShareText.pendingActionJson(shareText)
        }
        // Snooze takes priority over complete (it was triggered most recently)
        val snoozeId = dataStore.pendingSnoozeTaskId
        if (snoozeId != null) {
            dataStore.pendingSnoozeTaskId = null
            val escaped = snoozeId.replace("\\", "\\\\").replace("\"", "\\\"")
            return """{"action":"snooze","taskId":"$escaped","minutes":15}"""
        }
        val focusAction = dataStore.pendingFocusAction
        if (focusAction != null) {
            dataStore.pendingFocusAction = null
            return """{"action":"$focusAction"}"""
        }
        val completeId = dataStore.pendingCompleteTaskId ?: return ""
        dataStore.pendingCompleteTaskId = null
        val escaped = completeId.replace("\\", "\\\\").replace("\"", "\\\"")
        return """{"action":"complete","taskId":"$escaped"}"""
    }

    /**
     * Returns the `dayglance://…` URL the app was opened with and clears it, or
     * "null" when none is pending. The URL comes back as a JSON string literal
     * (quoted), the shape the iOS bridge's getPendingDeepLink returns, so the
     * one drain in App.jsx serves both platforms.
     */
    @JavascriptInterface
    fun getPendingDeepLink(): String {
        val link = dataStore.pendingDeepLink ?: return "null"
        dataStore.pendingDeepLink = null
        // The raw URL in quotes, exactly as iOS returns it — NOT JSONObject.quote:
        // Android's org.json escapes "/" as "\/", which turned the link into
        // `dayglance:\/\/day…` in the web layer and every tap was dropped. A
        // URL carries no quote or backslash (they are percent-encoded).
        return "\"$link\""
    }

    /**
     * Returns a pending intent as a JSON string { "action": "...", "payload": {...} },
     * or "" if none is pending. Reads and clears the value atomically.
     *
     * Called by JS on every visibilitychange event (same cadence as getPendingAction).
     */
    /**
     * The GLANCElauncher's snapshot (utils/launcherSnapshot.js), stored for the
     * LauncherProvider and announced to its observers. Pushed by App.jsx only
     * when its content changed, on the widget snapshot's trigger.
     */
    @JavascriptInterface
    fun updateLauncherSnapshot(snapshotJson: String) =
        com.dayglance.app.launcher.LauncherWrites.updateSnapshot(context, dataStore, snapshotJson)

    /**
     * The launcher's queued entries as a JSON array, oldest first. The writes stay
     * queued until [ackLauncherIntents] says each is saved, so a page that dies
     * first leaves them for the next (LauncherWriteQueue). A REFRESH taken here
     * is stamped as picked up, so one that then goes unanswered says the page
     * had it (LauncherRefreshTrace).
     */
    @JavascriptInterface
    fun getPendingLauncherIntents(): String {
        val drained = dataStore.takePendingLauncherIntents()
        com.dayglance.app.launcher.LauncherRefreshTrace.markPickedUp(dataStore, drained)
        return drained
    }

    /** The launcher writes the page has handled and saved, by clientId (a JSON array): off the queue. */
    @JavascriptInterface
    fun ackLauncherIntents(clientIdsJson: String) = dataStore.ackPendingLauncherIntents(clientIdsJson)

    /**
     * The launcher heartbeat ({checkedAt, syncedAt}), written on every run of the
     * snapshot builder and on each foreground, changed or not, and announced so
     * the launcher measures staleness from the last confirmation.
     */
    @JavascriptInterface
    fun touchLauncherHeartbeat(json: String) =
        com.dayglance.app.launcher.LauncherWrites.touchHeartbeat(context, dataStore, json)

    /** The outcome of a launcher REFRESH ({clientId, outcome, reason?, durationMs}), merged into its log entry. */
    @JavascriptInterface
    fun recordLauncherRefresh(json: String) =
        com.dayglance.app.launcher.LauncherWrites.recordRefresh(context, dataStore, json)

    @JavascriptInterface
    fun getPendingIntent(): String {
        val json = dataStore.pendingIntentJson ?: return ""
        dataStore.pendingIntentJson = null
        return json
    }

    /**
     * Called by JS after handleIntent completes. Sends an app.dayglance.RESULT
     * global broadcast so Tasker or other listeners can receive the outcome.
     *
     * Extras:
     *   "action"  (String) — the action that was processed
     *   "result"  (String) — the handleIntent result object as a JSON string
     */
    @JavascriptInterface
    fun reportIntentResult(action: String, resultJson: String) {
        // Outbound gate: never emit the global RESULT broadcast (which carries
        // query results incl. task titles/times) unless the user has opted in.
        if (!dataStore.automationIntentsEnabled) return
        val broadcast = Intent("app.dayglance.RESULT").apply {
            putExtra("action", action)
            putExtra("result", resultJson)
        }
        context.sendBroadcast(broadcast)
    }

    /**
     * Called by useNotifyEmitter to broadcast an outbound notify event in parallel
     * with WebDAV/iCloud, so Tasker or other local listeners can react to task
     * state changes (completion, reschedule, update).
     *
     * Extra:
     *   "payload" (String) — the full notify envelope as a JSON string
     */
    @JavascriptInterface
    fun sendNotifyBroadcast(notifyJson: String) {
        // Outbound gate: never emit the global NOTIFY broadcast (which carries a
        // full notify envelope) unless the user has opted in to automation intents.
        if (!dataStore.automationIntentsEnabled) return
        val broadcast = Intent("app.dayglance.NOTIFY").apply {
            putExtra("payload", notifyJson)
        }
        context.sendBroadcast(broadcast)
    }

    // ── Automation intents (Tasker) opt-in ─────────────────────────────────────

    /**
     * Returns whether the automation intents transport is enabled. Read by the JS
     * settings toggle to wire its initial state. Default false (see SharedDataStore).
     */
    @JavascriptInterface
    fun getAutomationIntentsEnabled(): Boolean = dataStore.automationIntentsEnabled

    /**
     * Persists the automation intents opt-in flag. Called by the JS settings toggle.
     * Gates both the inbound IntentReceiver and the outbound RESULT/NOTIFY broadcasts.
     */
    @JavascriptInterface
    fun setAutomationIntentsEnabled(enabled: Boolean) {
        dataStore.automationIntentsEnabled = enabled
    }

    /**
     * Called by JS once the app is interactive and the initial Obsidian sync
     * (if configured) has completed. Signals the native side to dismiss the
     * splash screen, which has been held to hide the blocking sync freeze.
     */
    @JavascriptInterface
    fun notifyAppReady() {
        onAppReady?.invoke()
    }

    // Phase 11 — Haptics
    @JavascriptInterface
    fun triggerHaptic(type: String) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                val vibrator = vm.defaultVibrator
                val effect = when (type) {
                    "success" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
                    "error", "warning" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
                    "heavy" -> VibrationEffect.createOneShot(100, VibrationEffect.DEFAULT_AMPLITUDE)
                    else -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
                }
                vibrator.vibrate(effect)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                @Suppress("DEPRECATION")
                val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                val effect = when (type) {
                    "heavy" -> VibrationEffect.createOneShot(100, VibrationEffect.DEFAULT_AMPLITUDE)
                    else -> VibrationEffect.createOneShot(50, VibrationEffect.DEFAULT_AMPLITUDE)
                }
                vibrator.vibrate(effect)
            }
        } catch (_: Throwable) { /* non-critical */ }
    }
}
