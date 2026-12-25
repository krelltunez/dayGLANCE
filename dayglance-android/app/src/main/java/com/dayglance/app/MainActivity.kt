package com.dayglance.app

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import org.json.JSONObject
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.View
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.health.connect.client.PermissionController
import androidx.webkit.WebViewAssetLoader
import com.dayglance.app.BuildConfig
import com.dayglance.app.billing.BillingManager
import com.dayglance.app.billing.SubscriptionBridge
import com.dayglance.app.bridge.DirectAccessBridge
import com.dayglance.app.bridge.GeminiNanoBridge
import com.dayglance.app.bridge.NativeBridge
import com.dayglance.app.bridge.ObsidianBridge
import com.dayglance.app.bridge.SpeechBridge
import com.dayglance.app.sse.VaultSseClient
import com.dayglance.app.data.HealthRepository
import com.dayglance.app.data.SharedDataStore
import com.dayglance.app.data.ShareText
import com.dayglance.app.databinding.ActivityMainBinding
import com.dayglance.app.keyboard.KeyboardHeightProbe
import com.dayglance.app.keyboard.KeyboardInset

/**
 * Phase 1: WebView shell.
 *
 * Loads the DayGlance web frontend and injects the NativeBridge so the
 * frontend can detect `window.DayGlanceNative` and enable native features.
 *
 * To load the bundled frontend from assets:
 *   webView.loadUrl("file:///android_asset/web/index.html")
 *
 * To load a hosted instance (development / self-hosted):
 *   webView.loadUrl("https://your-dayglance-instance.example.com")
 */
class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var webView: WebView
    private lateinit var nativeBridge: NativeBridge
    private lateinit var obsidianBridge: ObsidianBridge
    private lateinit var directAccessBridge: DirectAccessBridge
    private lateinit var geminiNanoBridge: GeminiNanoBridge
    // Native GLANCEvault SSE reader (Path 2). Owns the /events socket + lifecycle;
    // pushes frames into the WebView. Foreground/background is driven from onStart/
    // onStop; the renderer drives enable/disable via the NativeBridge callbacks.
    private lateinit var vaultSseClient: VaultSseClient
    private lateinit var healthRepository: HealthRepository
    private lateinit var dataStore: com.dayglance.app.data.SharedDataStore
    private lateinit var billingManager: BillingManager
    private lateinit var subscriptionBridge: SubscriptionBridge

    // Stored so onResume() can re-enable it after the app returns from background.
    // The callback sets isEnabled = false when the WebView has no back history, which
    // lets the system handle that specific press. Without re-enabling it, the callback
    // stays dark and back button does nothing on all subsequent resumes (Android 13+).
    private lateinit var backCallback: OnBackPressedCallback

    // Splash screen: held until all three conditions are true:
    //   1. WebView has finished its first page load (webViewReady)
    //   2. JS has signalled the app is interactive — i.e. the initial Obsidian
    //      sync has completed (appReady). Native HTTP no longer blocks the JS
    //      thread (httpRequestAsync, #2048), so a slow sync server can't hold
    //      the UI once the splash is down.
    //      A fallback timer sets appReady after 10 s in case JS never calls back.
    //   3. Billing client has completed its first queryPurchases() so the
    //      subscription cache is current before the WebView reads it (billingReady).
    //      A 3 s fallback ensures billing never extends the splash beyond the WebView.
    @Volatile private var webViewReady = false
    @Volatile private var appReady = false
    @Volatile private var billingReady = false

    // Solid-colour overlay that covers the WebView while it repaints on resume,
    // preventing the stale-frame flash (UI → blank → UI) the user would otherwise see.
    private lateinit var resumeOverlay: View

    // Shown at most once per session so we don't nag the user repeatedly
    private var exactAlarmPromptShown = false

    // Receives the internal INTENT_RECEIVED broadcast sent by IntentReceiver and asks JS
    // to pick up the pending intent immediately. Registered for the whole activity
    // lifetime (onCreate → onDestroy), not just while resumed, so intents fired from
    // Tasker while the app is backgrounded are still forwarded to the (still-running) WebView.
    private val intentForwardReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            // A launcher REFRESH waiting on this wake records that it arrived, so an
            // unanswered one says whether the app or the page was where it stopped.
            com.dayglance.app.launcher.LauncherRefreshTrace.markWoken(SharedDataStore(context))
            forwardPendingIntentToJs()
        }
    }

    // Tracks whether intentForwardReceiver is currently registered so onDestroy can
    // unregister exactly once without risking IllegalArgumentException.
    private var intentForwardReceiverRegistered = false

    /**
     * Pokes the WebView to drain any pending intent stored by IntentReceiver /
     * onNewIntent. Calls the dedicated JS hook exposed by useAndroidIntentBridge
     * (which processes the intent regardless of document.visibilityState); falls
     * back to a synthetic visibilitychange event if the hook isn't ready yet.
     */
    /**
     * Asks the page whether closing it now loses nothing (intents/retireCheck.js),
     * as a script handed to it directly: that still runs in a page that stopped
     * running its timers. Main thread. [onResult] gets evaluateJavascript's JSON
     * value (`"ok"` quoted when it may close).
     */
    fun checkRetireReady(onResult: (String?) -> Unit) {
        if (!::webView.isInitialized) { onResult(null); return }
        webView.evaluateJavascript(
            "(function(){ try { return window.__dayglanceRetireCheck ? window.__dayglanceRetireCheck() : 'ok'; } catch (e) { return 'error'; } })();",
        ) { onResult(it) }
    }

    private fun forwardPendingIntentToJs() {
        webView.post {
            webView.evaluateJavascript(
                "(function(){ if (window.__dayglanceCheckPendingIntent) {" +
                " window.__dayglanceCheckPendingIntent();" +
                " } else { document.dispatchEvent(new Event('visibilitychange')); } })();",
                null
            )
        }
    }

    // Pending WebRTC permission request (microphone) waiting for Android runtime permission result
    private var pendingWebPermissionRequest: PermissionRequest? = null

    // File chooser callback for <input type="file"> in WebView
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        val callback = fileChooserCallback
        fileChooserCallback = null
        callback?.onReceiveValue(if (uri != null) arrayOf(uri) else emptyArray())
    }

    // Direct Access sync (docs/direct-access-sync.md): the SAF tree picker,
    // launched from the web settings card through DirectAccessBridge. The
    // persisted grant is what keeps the folder across reboots (the same flow
    // SettingsActivity uses for the Obsidian vault); the result goes back to
    // the page through the callback its adapter registered.
    private val directAccessPicker = registerForActivityResult(
        ActivityResultContracts.OpenDocumentTree()
    ) { uri ->
        if (uri != null) {
            contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            )
        }
        directAccessBridge.onFolderPicked(uri)
    }

    // Registered in onCreate (before the activity starts) — safe to call from any thread
    private val requestHealthPermissions = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { _ ->
        // Notify JS so the Continue/Add buttons update immediately without
        // depending on visibilitychange (which is unreliable when webView.onPause
        // is intentionally skipped).
        webView.evaluateJavascript(
            "window.__onHealthPermResult && window.__onHealthPermResult()", null
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val splashScreen = installSplashScreen()
        super.onCreate(savedInstanceState)
        lastLocaleTag = resources.configuration.locales[0].toLanguageTag()
        splashScreen.setKeepOnScreenCondition { !webViewReady || !appReady || !billingReady }
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        orientForScreen()

        // Store shortcut intent so JS can pick it up via getPendingAction()
        // after the WebView finishes loading.
        dataStore = SharedDataStore(this)
        val store = dataStore
        when (intent?.action) {
            ACTION_VOICE_INPUT    -> store.pendingVoiceInput = true
            ACTION_ADD_TASK       -> store.pendingAddTask = true
            ACTION_ADD_INBOX_TASK -> store.pendingAddInboxTask = true
            ACTION_COMPLETE_TASK  -> storeCompleteFromNotification(intent, store)
            Intent.ACTION_SEND    -> storeShareIntent(intent, store)
            // Cold start via an app.dayglance.* Activity intent (app was killed):
            // onNewIntent is NOT called for the launching intent, so without this the
            // action's payload — the target tab for OPEN, the task for COMPLETE, etc. —
            // would be dropped and the app would just open to the default tab. Store it
            // like onNewIntent does; the intent bridge drains it on mount (no JS poke
            // here — the WebView hasn't loaded yet).
            "app.dayglance.CREATE",
            "app.dayglance.COMPLETE",
            "app.dayglance.OPEN",
            "app.dayglance.QUERY" -> storeIntentAction(intent, store)
            // A dayglance:// link on a cold start (a month grid cell while the
            // app was killed): stored here, drained by App.jsx once its data
            // has loaded — no poke, the WebView hasn't loaded yet. Not when
            // the activity is being restored or relaunched from Recents: that
            // intent is the original tap's, and replaying it would jump back
            // to a day the user has long since left.
            Intent.ACTION_VIEW    -> if (savedInstanceState == null &&
                (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) storeDeepLink(intent, store)
        }

        billingManager = BillingManager(this, dataStore)

        // Debug and github flavor builds skip billing entirely.
        if (BuildConfig.DEBUG || !BuildConfig.BILLING_ENABLED) {
            billingReady = true
        } else if (dataStore.subscriptionActive) {
            // Fast path: cache already confirms active — no need to wait for Play.
            billingReady = true
        } else {
            billingManager.onPurchasesQueried = { billingReady = true }
            Handler(Looper.getMainLooper()).postDelayed({ billingReady = true }, 3_000)
        }

        webView = binding.webView
        // SubscriptionBridge needs webView to dispatch billing events back to JS, so it
        // must be constructed after webView is initialised.
        val isDark = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES
        webView.setBackgroundColor(
            if (isDark) android.graphics.Color.parseColor("#0f172a")
            else android.graphics.Color.WHITE
        )

        // Resume overlay: sits above the WebView in the FrameLayout. Shown in onPause()
        // to hide the stale cached frame; hidden via postVisualStateCallback() once the
        // WebView has committed a fresh frame. Colour matches both dark (#0f172a) and
        // light (#ffffff) mode so the transition is seamless in either appearance setting.
        resumeOverlay = View(this).apply {
            setBackgroundColor(
                if (isDark) android.graphics.Color.parseColor("#0f172a")
                else android.graphics.Color.WHITE
            )
            visibility = View.GONE
        }
        binding.root.addView(resumeOverlay)

        healthRepository = HealthRepository(this)
        subscriptionBridge = SubscriptionBridge(billingManager, dataStore, webView)
        obsidianBridge = ObsidianBridge(this, webView)
        directAccessBridge = DirectAccessBridge(this, webView) {
            // pickFolder() arrives on the JavascriptInterface thread; the
            // launcher must run on the main thread.
            runOnUiThread { directAccessPicker.launch(null) }
        }
        geminiNanoBridge = GeminiNanoBridge(webView)

        // Native SSE reader. frameSink hops to the main thread and pushes the JSON
        // message into the renderer's bridge receiver. The message is already valid
        // JSON (built with org.json), so it is also a valid JS object literal —
        // window.__glanceVaultSseReceive(<obj>) — with no injection risk.
        vaultSseClient = VaultSseClient(frameSink = { json ->
            webView.post {
                webView.evaluateJavascript(
                    "window.__glanceVaultSseReceive && window.__glanceVaultSseReceive($json)",
                    null
                )
            }
        })

        // The reverse lock (launcher/LauncherRefreshWorker.kt): a headless
        // refresh in flight shares this WebView's storage and is torn down
        // here, on this thread, before the live renderer loads.
        com.dayglance.app.launcher.LauncherRefreshWorker.abortForLiveInstance()
        rendererAlive = true
        live = java.lang.ref.WeakReference(this)
        nativeBridge = NativeBridge(
            context = this,
            healthRepository = healthRepository,
            onRequestHealthPermission = {
                // Launch must run on the main thread; JS interface callbacks run on a bg thread.
                runOnUiThread {
                    requestHealthPermissions.launch(healthRepository.requiredPermissions)
                }
            },
            onAppReady = {
                runOnUiThread { appReady = true }
            },
            onStartVaultSse = { url, token, accountId ->
                vaultSseClient.enable(url, token, accountId)
            },
            onStopVaultSse = {
                vaultSseClient.disable()
            },
            // Async HTTP results (#2048). Same delivery as the SSE frameSink: the
            // message is JSON built with org.json, so it is also a valid JS object
            // literal, with no injection risk. Hops to the main thread because
            // evaluateJavascript must run there; the request itself ran on
            // HttpBridge's worker pool, never on the WebView's JS thread.
            onHttpResult = { json ->
                webView.post {
                    webView.evaluateJavascript(
                        "window.__dgNativeHttpDone && window.__dgNativeHttpDone($json)",
                        null
                    )
                }
            }
        )

        // Android 15 (targetSdk 35) forces edge-to-edge, so the window extends behind the
        // gesture navigation bar. Consume the bottom navigation-bar inset as padding on the
        // root layout so the WebView viewport ends above the bar.  This keeps
        // env(safe-area-inset-bottom) = 0 inside the WebView, matching the web-browser behaviour
        // where the tab bar is exactly h-14 (56 dp) tall with no extra space.
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { v, insets ->
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            v.setPadding(0, 0, 0, navBottom)
            imeOverlapPx = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom - navBottom
            publishKeyboardInset()
            // What is drawn over the top of the page, for a WebView that does
            // not say so itself (src/index.css, --dg-safe-top). Not padding:
            // the page paints its header colour behind the status bar.
            statusBarPx = insets.getInsets(
                WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
            ).top
            publishStatusBar()
            insets
        }
        // Where the IME inset never arrives (#2272), a hidden popup that the
        // keyboard does resize measures it instead. It needs the window
        // attached, hence the post.
        keyboardProbe = KeyboardHeightProbe(this) { visibleBottom ->
            if (!::webView.isInitialized) return@KeyboardHeightProbe
            val loc = IntArray(2)
            webView.getLocationOnScreen(loc)
            probeOverlapPx = KeyboardInset.probeOverlapPx(loc[1] + webView.height, visibleBottom)
            publishKeyboardInset()
        }
        binding.root.post { if (!isFinishing && !isDestroyed) keyboardProbe?.start(binding.root) }

        backCallback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    // Launch-on-write: a back/gesture exit is as deliberate a
                    // leave as a Home press, and onUserLeaveHint does NOT fire
                    // for it — hook the armed Obsidian launch here, while the
                    // activity is still foreground (so the start is permitted).
                    obsidianBridge.flushPendingLaunch()
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        }
        onBackPressedDispatcher.addCallback(this, backCallback)

        configureWebView()
        requestRuntimePermissions()

        // Register the INTENT_RECEIVED forward receiver for the whole activity lifetime.
        // It was previously registered in onResume/unregistered in onPause, which meant the
        // wake broadcast was dropped whenever the app was backgrounded — so Tasker intents
        // fired against a backgrounded (but running) app never reached JS. ContextCompat
        // applies the RECEIVER_NOT_EXPORTED flag correctly across all supported API levels.
        ContextCompat.registerReceiver(
            this,
            intentForwardReceiver,
            IntentFilter(ACTION_INTENT_RECEIVED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        intentForwardReceiverRegistered = true

        // WebViewAssetLoader serves assets via https://appassets.androidplatform.net
        // so ES module scripts load without CORS errors (file:// blocks type="module")
        webView.loadUrl("https://appassets.androidplatform.net/assets/web/index.html")
    }

    private fun configureWebView() {
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            // Serve root-relative paths (e.g. /icon-512.png) from assets/web/
            .addPathHandler("/", WebViewAssetLoader.PathHandler { path ->
                try {
                    val stream = assets.open("web/$path")
                    val mime = when {
                        path.endsWith(".svg") -> "image/svg+xml"
                        path.endsWith(".png") -> "image/png"
                        path.endsWith(".ico") -> "image/x-icon"
                        path.endsWith(".js")  -> "application/javascript"
                        path.endsWith(".css") -> "text/css"
                        path.endsWith(".html") -> "text/html"
                        else -> "application/octet-stream"
                    }
                    WebResourceResponse(mime, "utf-8", stream)
                } catch (e: Exception) { null }
            })
            .build()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ) = assetLoader.shouldInterceptRequest(request.url)

            // Navigation allowlist. The WebView hosts privileged JavascriptInterface
            // bridges (crypto key, Obsidian vault read/write, HTTP, billing), so it must
            // only ever navigate to the bundled WebViewAssetLoader origin. Any link to a
            // remote origin is opened externally instead of loaded in this WebView.
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url
                // Allow the local asset origin and about:blank to load in-place.
                if (url.host == "appassets.androidplatform.net") return false
                if (url.toString() == "about:blank") return false

                val scheme = url.scheme?.lowercase()
                if (scheme == "http" || scheme == "https") {
                    // Open remote web links in a Chrome Custom Tab (falls back to the
                    // system browser via ACTION_VIEW if no Custom Tabs provider exists).
                    try {
                        CustomTabsIntent.Builder().build()
                            .launchUrl(this@MainActivity, url)
                    } catch (e: ActivityNotFoundException) {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, url))
                        } catch (e2: ActivityNotFoundException) {
                            // No handler available — swallow rather than crash.
                        }
                    }
                    return true
                }

                // Any other scheme (mailto:, tel:, geo:, etc.) — hand off to the system.
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                } catch (e: ActivityNotFoundException) {
                    // No app can handle this scheme — ignore rather than crash.
                }
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                // Release the first half of the splash condition.
                webViewReady = true
                // Re-apply status bar appearance after the WebView's first paint,
                // which can reset the icon colour on Android 15 edge-to-edge mode.
                applyStatusBarAppearance()
                publishStatusBar()
                // Safety fallback: if JS never calls notifyAppReady() (e.g. Obsidian
                // not configured, or a JS error), dismiss the splash after 10 seconds.
                Handler(Looper.getMainLooper()).postDelayed({ appReady = true }, 10_000)
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val wantsAudio = PermissionRequest.RESOURCE_AUDIO_CAPTURE in request.resources
                if (!wantsAudio) {
                    request.deny()
                    return
                }
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                    request.grant(request.resources)
                } else {
                    pendingWebPermissionRequest = request
                    ActivityCompat.requestPermissions(
                        this@MainActivity,
                        arrayOf(Manifest.permission.RECORD_AUDIO),
                        RC_MICROPHONE
                    )
                }
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                // Cancel any previous pending callback
                fileChooserCallback?.onReceiveValue(emptyArray())
                fileChooserCallback = filePathCallback
                val mimeTypes = fileChooserParams.acceptTypes
                    .filter { it.isNotBlank() }
                    .map { type ->
                        // Android's OpenDocument contract requires MIME types, not file extensions.
                        // Convert common extensions that the web frontend may pass via accept="…".
                        when (type.lowercase()) {
                            ".json" -> "application/json"
                            ".ics"  -> "text/calendar"
                            ".csv"  -> "text/csv"
                            ".txt"  -> "text/plain"
                            else    -> type
                        }
                    }
                    .toTypedArray()
                    .ifEmpty { arrayOf("application/json", "*/*") }
                filePickerLauncher.launch(mimeTypes)
                return true
            }
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
        }

        // Inject the native bridge — exposes window.DayGlanceNative in JS
        webView.addJavascriptInterface(nativeBridge, "DayGlanceNative")
        // Expose Obsidian vault methods on the same interface name (separate object)
        webView.addJavascriptInterface(obsidianBridge, "DayGlanceObsidian")
        // Direct Access sync folder — window.DayGlanceDirectAccess
        webView.addJavascriptInterface(directAccessBridge, "DayGlanceDirectAccess")
        // Gemini Nano, the system's on-device model — window.DayGlanceGeminiNano
        webView.addJavascriptInterface(geminiNanoBridge, "DayGlanceGeminiNano")
        // Expose subscription/billing methods — window.DayGlanceBilling
        webView.addJavascriptInterface(subscriptionBridge, "DayGlanceBilling")

        // On-device speech recognition for the no-AI voice quick-add. Attached
        // here (not in the NativeBridge constructor) because the bridge needs
        // the WebView to deliver window.__speechEvent callbacks.
        nativeBridge.attachSpeechBridge(SpeechBridge(this, webView))
    }

    private fun requestRuntimePermissions() {
        val permissions = mutableListOf<String>()

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CALENDAR)
            != PackageManager.PERMISSION_GRANTED) {
            permissions += Manifest.permission.READ_CALENDAR
            permissions += Manifest.permission.WRITE_CALENDAR
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            permissions += Manifest.permission.POST_NOTIFICATIONS
        }

        // Request RECORD_AUDIO at startup so the WebView renderer process inherits the
        // permission before getUserMedia is ever called. Granting it mid-session via
        // onPermissionRequest alone is not sufficient — the renderer can fail to open the
        // audio HAL with NotReadableError ("could not start audio source") because it
        // checked permission state at process creation time.
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            permissions += Manifest.permission.RECORD_AUDIO
        }

        if (permissions.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, permissions.toTypedArray(), RC_PERMISSIONS)
        }
    }

    // Launch-on-write (Obsidian build-out Phase 1): a Home/Recents exit CANNOT
    // direct-launch Obsidian — the Home press triggers the platform's
    // stopAppSwitches suppression (built precisely so apps can't hijack the
    // Home button) and the deferred start is then dropped by the
    // background-activity-launch restriction. Verified on hardware: the
    // startActivity is silently discarded. The sanctioned channel here is a
    // tap-to-open notification (see ObsidianBridge.notifyPendingLaunch); the
    // armed state is NOT consumed, so a later back-exit still direct-launches.
    // This hint intentionally does not fire on screen-off or an incoming call —
    // those are not "done with the app". Back-button exits don't reach this
    // hint; they are hooked in backCallback, where a direct launch IS allowed.
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (::obsidianBridge.isInitialized) obsidianBridge.notifyPendingLaunch()
    }

    override fun onPause() {
        super.onPause()
        // Show the overlay so the stale cached frame is hidden when the user returns.
        // dataStore.appDarkMode is the app's own dark/light preference (independent of the
        // Android system night-mode flag), so the overlay colour is correct in both modes.
        val isDarkMode = dataStore.appDarkMode
            ?: ((resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
                android.content.res.Configuration.UI_MODE_NIGHT_YES)
        resumeOverlay.setBackgroundColor(
            if (isDarkMode) android.graphics.Color.parseColor("#0f172a")
            else android.graphics.Color.WHITE
        )
        resumeOverlay.visibility = View.VISIBLE
    }

    override fun onStart() {
        super.onStart()
        stoppedAt = 0L
        // App is foreground → allow the native SSE reader to connect (it only opens
        // if the renderer has also declared SSE desired via startVaultSse).
        vaultSseClient.setForeground(true)
        if (BuildConfig.BILLING_ENABLED && !BuildConfig.DEBUG) {
            billingManager.activity = this
            billingManager.connect()
        }
        // Resolve any outstanding tap-to-sync offer. If the notification is gone
        // it was tapped (Obsidian already opened and synced), swiped, or timed
        // out — the offer is spent, so the armed launch is consumed here and a
        // later back-exit won't open Obsidian redundantly. If it's still
        // showing it was merely ignored: retire the noise, keep the arm. This
        // is the moment that closes that gap, since a back-exit is unreachable
        // without first returning to the app.
        if (::obsidianBridge.isInitialized) obsidianBridge.onAppResumed()
    }

    override fun onStop() {
        super.onStop()
        // When the app went to the background: LauncherPageRetire closes a page that
        // stopped answering the launcher only after a while there.
        stoppedAt = System.currentTimeMillis()
        // App backgrounded → drop the SSE socket (battery + no point streaming while
        // hidden). Polling backstops the gap; on return onStart reconnects and the
        // server's initial 'connected' frame reconciles anything missed.
        vaultSseClient.setForeground(false)
        if (BuildConfig.BILLING_ENABLED && !BuildConfig.DEBUG) {
            billingManager.activity = null
            // Deliberately NOT ending the billing connection here. A
            // BillingClient is dead forever after endConnection(), so the old
            // teardown-on-onStop killed billing (restores, purchases, the
            // entitlement refresh) for the rest of the process after the
            // first background cycle. The connection is kept alive across
            // backgrounding; final teardown is onDestroy's destroy().
        }
    }

    override fun onDestroy() {
        // Required, not cleanup: this activity handles size, fold, density,
        // keyboard and locale config changes itself but NOT uiMode, so a
        // dark-mode toggle recreates the
        // activity and builds a new BillingManager + client. The old binding
        // used to be released by onStop's disconnect purely by accident;
        // without this call, every recreation would leak a service binding.
        if (::billingManager.isInitialized) billingManager.destroy()
        // The keyboard probe is a window of its own: dismiss it or it leaks.
        keyboardProbe?.stop()
        keyboardProbe = null
        // Release the platform speech recognizer (no-op if never attached).
        if (::nativeBridge.isInitialized) nativeBridge.destroySpeechBridge()
        // Stop any answer still being written and let go of the model.
        if (::geminiNanoBridge.isInitialized) geminiNanoBridge.destroy()
        rendererAlive = false
        if (live?.get() === this) live = null
        // Tear the SSE reader down cleanly — no leaked connection or coroutine.
        vaultSseClient.shutdown()
        if (intentForwardReceiverRegistered) {
            unregisterReceiver(intentForwardReceiver)
            intentForwardReceiverRegistered = false
        }
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        // Safety net: drain any intent that landed while the WebView bridge wasn't yet
        // ready to receive the wake broadcast (e.g. during a cold-start registration gap
        // or after a process restart). Normal background delivery is handled live by
        // intentForwardReceiver, which now stays registered while backgrounded.
        forwardPendingIntentToJs()
        // webView.onResume() intentionally omitted — we don't call webView.onPause() either,
        // so the GPU surface stays live. Calling resume without a prior pause triggers a
        // surface invalidation that causes a blank-frame flash on return from background.
        // Re-enable so back button works after returning from background or SettingsActivity.
        // The callback disables itself when the WebView has no back history; without this
        // reset it stays disabled for the rest of the session (Android 13+ behaviour).
        backCallback.isEnabled = true
        applyStatusBarAppearance()
        maybePromptExactAlarmPermission()

        // Hide the resume overlay once the WebView has committed a fresh frame.
        // postVisualStateCallback fires on the main thread when the WebView has a valid
        // picture ready to draw — at that point the overlay is no longer needed.
        // The 800 ms postDelayed is a safety net in case the callback doesn't fire
        // (e.g. WebView has no pending draw commands because the DOM hasn't changed).
        webView.postVisualStateCallback(System.currentTimeMillis(), object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) {
                resumeOverlay.visibility = View.GONE
            }
        })
        webView.postDelayed({ resumeOverlay.visibility = View.GONE }, 800)
    }

    /**
     * On Android 12+ (API 31+), SCHEDULE_EXACT_ALARM requires explicit user approval
     * via Settings → Apps → Special app access → Alarms & Reminders. Without it,
     * AlarmManager falls back to inexact alarms that Android batches during Doze mode —
     * causing all missed notifications to arrive at once when the device wakes up.
     *
     * We show a one-time-per-session dialog directing the user to the right settings page.
     */
    private fun maybePromptExactAlarmPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        if (am.canScheduleExactAlarms()) return
        if (exactAlarmPromptShown) return
        exactAlarmPromptShown = true

        AlertDialog.Builder(this)
            .setTitle(R.string.reminder_precise_title)
            .setMessage(R.string.reminder_precise_message)
            .setPositiveButton(R.string.grant_access) { _, _ ->
                startActivity(
                    Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                        data = Uri.fromParts("package", packageName, null)
                    }
                )
            }
            .setNegativeButton(R.string.not_now, null)
            .show()
    }

    // The app language last seen, so a configuration change that is not a
    // language change (rotation, resize) does not rebuild every widget.
    private var lastLocaleTag: String? = null

    private var lastKeyboardInset = -1
    // The two readings of the keyboard (#2272): the window's IME inset less
    // the navigation bar, and the hidden probe's. See keyboard/KeyboardInset.
    private var imeOverlapPx = 0
    private var probeOverlapPx = 0
    private var keyboardProbe: KeyboardHeightProbe? = null

    private fun publishKeyboardInset() =
        reportKeyboardInset(KeyboardInset.combinedOverlapPx(imeOverlapPx, probeOverlapPx))

    /**
     * Tells the web UI how much of the WebView the soft keyboard covers, in CSS
     * pixels. windowSoftInputMode is adjustNothing (the tab bar stays put under
     * the keyboard), so the WebView is never resized and its visualViewport
     * never learns the keyboard is up: without this, a field in a bottom sheet
     * or low on the page is typed into blind. [overlapPx] is the IME inset less
     * the navigation bar the root's padding already keeps the WebView above,
     * or the keyboard probe's reading where that inset never arrives (#2272).
     * The web side is utils/keyboardInset.js.
     */
    private fun reportKeyboardInset(overlapPx: Int) {
        val css = KeyboardInset.toCssPx(overlapPx, resources.displayMetrics.density)
        if (css == lastKeyboardInset || !::webView.isInitialized) return
        lastKeyboardInset = css
        webView.post {
            webView.evaluateJavascript(
                "(function(){ if (window.__dayglanceKeyboardInset) window.__dayglanceKeyboardInset($css); })();",
                null
            )
        }
    }

    private var statusBarPx = 0

    /** Asked again once the page has loaded: a figure set before that is lost with the old document. */
    private fun publishStatusBar() {
        if (!::webView.isInitialized) return
        val css = statusBarPx / resources.displayMetrics.density
        webView.post {
            webView.evaluateJavascript(
                "document.documentElement.style.setProperty('--dg-status-bar', '${css}px');", null
            )
        }
    }

    /**
     * Holds a phone to portrait. A tablet turns freely, and so does a screen
     * too near square to gain from turning (ScreenShape): a flip phone's cover
     * can be wider than tall held upright, and portrait turned the app on its
     * side there. The manifest says "unspecified", so this is the only thing
     * that stops landscape on a phone. The physical mode, not the window: one
     * already held to portrait would report the shape it was forced into.
     */
    private fun orientForScreen() {
        @Suppress("DEPRECATION") // Activity.getDisplay() needs API 30
        val mode = windowManager.defaultDisplay.mode
        val free = resources.configuration.smallestScreenWidthDp >= 600 ||
            ScreenShape.isNearSquare(mode.physicalWidth, mode.physicalHeight)
        val want = if (free) ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        if (requestedOrientation != want) requestedOrientation = want
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // A fold swaps the screen under the running activity.
        orientForScreen()
        applyStatusBarAppearance()
        onLocaleMaybeChanged(newConfig)
    }

    /**
     * configChanges includes locale, so a language change lands here instead of
     * recreating the activity and reloading the WebView. That covers both ways
     * the app language changes on Android 13+: the in-app picker (through
     * NativeBridge.setAppLocale) and Settings > Apps > dayGLANCE > Language.
     * Either way the native surfaces are rebuilt in the new language and, for an
     * explicit app language, the web UI is told, so a choice made in Settings
     * shows up without a restart.
     */
    private fun onLocaleMaybeChanged(config: Configuration) {
        val tag = config.locales[0].toLanguageTag()
        if (tag == lastLocaleTag) return
        lastLocaleTag = tag
        com.dayglance.app.bridge.LocaleBridge.refreshNativeSurfaces(this)
        // A null app tag means the app follows the system (or this is Android 12
        // or older, where a system language change lands here too); the web UI's
        // own choice stands then.
        val appTag = com.dayglance.app.bridge.LocaleBridge.currentTag(this) ?: return
        if (!::webView.isInitialized) return
        val arg = JSONObject.quote(appTag)
        webView.post {
            webView.evaluateJavascript(
                "(function(){ if (window.__dayglanceAppLocaleChanged) window.__dayglanceAppLocaleChanged($arg); })();",
                null
            )
        }
    }

    /**
     * Sets the status-bar icon colour to match the current light/dark mode.
     *
     * Called from onResume, onPageFinished, and onConfigurationChanged so it
     * wins over any resets by Android 15's edge-to-edge enforcement or the
     * WebView's first paint.
     *
     * Prefers the app's own dark-mode preference (stored by NativeBridge when JS
     * calls setStatusBarAppearance) over the system night-mode flag.  The app
     * setting can differ from the system setting, and using the system flag
     * causes white-on-white status bar icons when the device is in dark mode but
     * the app is in light mode.  Falls back to the system flag on first launch
     * before JS has had a chance to write the preference.
     *
     * Uses the direct WindowInsetsController API on API 30+ (more reliable on
     * API 35 than the compat wrapper), with the compat path as fallback.
     */
    private fun applyStatusBarAppearance() {
        val systemNightMode = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        // Prefer the app's saved preference; fall back to system night mode on first launch.
        val isNightMode = dataStore.appDarkMode ?: systemNightMode
        // Disable automatic contrast enforcement so our flag isn't overridden.
        // isStatusBarContrastEnforced is deprecated in API 35 (ignored in edge-to-edge mode),
        // but there is no replacement — suppress the warning rather than remove the call.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            @Suppress("DEPRECATION")
            window.isStatusBarContrastEnforced = false
        }
        // isAppearanceLightStatusBars = true  → dark (black) icons → light mode
        // isAppearanceLightStatusBars = false → light (white) icons → dark mode
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // Direct platform API — bypasses the compat wrapper which can be unreliable
            // when the window is in forced edge-to-edge mode on API 35.
            val appearance = if (!isNightMode) android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS else 0
            window.insetsController?.setSystemBarsAppearance(
                appearance,
                android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,
            )
        } else {
            WindowCompat.getInsetsController(window, window.decorView)
                .isAppearanceLightStatusBars = !isNightMode
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == RC_MICROPHONE) {
            val pending = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
                pending?.grant(pending.resources)
            } else {
                pending?.deny()
            }
        }
    }

    /**
     * Called when the activity is already running (singleTop) and the user taps the
     * launcher shortcut again. Store the pending action so JS picks it up on next focus.
     */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val store = SharedDataStore(this)
        when (intent.action) {
            ACTION_VOICE_INPUT    -> store.pendingVoiceInput = true
            ACTION_ADD_TASK       -> store.pendingAddTask = true
            ACTION_ADD_INBOX_TASK -> store.pendingAddInboxTask = true
            ACTION_COMPLETE_TASK  -> storeCompleteFromNotification(intent, store)
            Intent.ACTION_SEND    -> storeShareIntent(intent, store)
            "app.dayglance.CREATE",
            "app.dayglance.COMPLETE",
            "app.dayglance.OPEN",
            "app.dayglance.QUERY" -> storeIntentAction(intent, store)
            Intent.ACTION_VIEW -> {
                // A dayglance:// link while the app is alive: visibilitychange
                // never fires in this WebView (it is never paused), so the
                // drain has to be poked, like the intent bridge's.
                if (!storeDeepLink(intent, store)) return
                forwardPendingDeepLinkToJs()
                return
            }
            else -> return
        }
        // The WebView is already loaded; trigger the JS check immediately.
        forwardPendingIntentToJs()
    }

    /**
     * Stores a `dayglance://…` VIEW intent's URL for the web layer
     * (SharedDataStore.pendingDeepLink → NativeBridge.getPendingDeepLink →
     * App.jsx). Any other scheme is not ours and is ignored. Returns whether
     * a link was stored.
     */
    private fun storeDeepLink(intent: Intent, store: SharedDataStore): Boolean {
        val data = intent.data ?: return false
        if (!data.scheme.equals(DEEP_LINK_SCHEME, ignoreCase = true)) return false
        store.pendingDeepLink = data.toString().take(2048)
        return true
    }

    /**
     * Pokes the WebView to drain the pending deep link. App.jsx exposes the
     * hook once its data has loaded; before that the link waits in the store
     * for the load-time drain, so nothing is lost either way.
     */
    private fun forwardPendingDeepLinkToJs() {
        webView.post {
            webView.evaluateJavascript(
                "(function(){ if (window.__dayglanceCheckPendingDeepLink) window.__dayglanceCheckPendingDeepLink(); })();",
                null
            )
        }
    }

    /**
     * Stores the task from a notification "Mark Complete" tap and dismisses the
     * notification it came from.
     *
     * NotificationActionReceiver used to do both, but it can only bring the app
     * forward with a background startActivity(), which the platform may drop (see
     * ACTION_COMPLETE_TASK). Arriving here means the Activity is already being
     * launched by the system, so the only work left is the same SharedDataStore
     * write the receiver did; NativeBridge.getPendingAction() hands it to JS.
     *
     * Dismissal moves here with it: setAutoCancel applies to the notification body,
     * not to action buttons, so nothing else would clear it.
     */
    private fun storeCompleteFromNotification(intent: Intent, store: SharedDataStore) {
        val taskId = intent.getStringExtra(EXTRA_COMPLETE_TASK_ID)
        if (taskId.isNullOrEmpty()) return
        store.pendingCompleteTaskId = taskId

        val notifId = intent.getIntExtra(EXTRA_COMPLETE_NOTIF_ID, -1)
        if (notifId >= 0) {
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(notifId)
        }
    }

    /**
     * Extracts shared text from an ACTION_SEND intent and stores it for the JS layer,
     * whole: what a share becomes (a task, or a brain dump for a long one) is decided
     * there. See [ShareText].
     */
    private fun storeShareIntent(intent: Intent, store: SharedDataStore) {
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        store.pendingShareText = ShareText.combine(intent.getStringExtra(Intent.EXTRA_SUBJECT), text)
    }

    /**
     * Stores a CREATE/COMPLETE/OPEN/QUERY Activity intent as pendingIntentJson so JS picks it
     * up via NativeBridge.getPendingIntent() on the next visibilitychange event.
     */
    private fun storeIntentAction(intent: Intent, store: SharedDataStore) {
        val action = intent.action ?: return

        // Opt-in gate: mirror IntentReceiver. Activity-target automation intents
        // (cold start via onCreate, warm via onNewIntent) also flow through here,
        // so drop them too unless the user enabled "Automation intents" in Settings.
        if (!store.automationIntentsEnabled) {
            Log.w(
                "MainActivity",
                "Dropped Activity intent $action: Automation intents are disabled. " +
                    "Enable them in dayGLANCE Settings to allow automation.",
            )
            return
        }

        val payloadExtra = intent.getStringExtra("payload")
        // Parse and re-serialize via JSONObject to prevent JSON injection.
        val payloadObj = try {
            if (payloadExtra != null) JSONObject(payloadExtra) else JSONObject()
        } catch (e: Exception) {
            JSONObject()
        }
        store.pendingIntentJson = JSONObject().put("action", action).put("payload", payloadObj).toString()
    }

    companion object {
        private const val RC_PERMISSIONS = 1001
        private const val RC_MICROPHONE = 1002
        const val ACTION_VOICE_INPUT = "com.dayglance.app.ACTION_VOICE_INPUT"
        const val ACTION_ADD_TASK       = "com.dayglance.app.ACTION_ADD_TASK"
        const val ACTION_ADD_INBOX_TASK = "com.dayglance.app.ACTION_ADD_INBOX_TASK"
        const val ACTION_INTENT_RECEIVED = "com.dayglance.app.INTENT_RECEIVED"
        /**
         * True while a MainActivity with a live WebView exists in this process. A
         * static, so a dead process answers false by construction. The launcher
         * receiver routes REFRESH on it (docs/launcher-integration.md): alive, the
         * renderer runs the sync; dead, there is nothing to run it (yet).
         */
        @Volatile var rendererAlive: Boolean = false

        /** When the activity last stopped (went to the background), ms; 0 while it is started. */
        @Volatile var stoppedAt: Long = 0L

        @Volatile private var live: java.lang.ref.WeakReference<MainActivity>? = null

        /** The live activity, for LauncherPageRetire; null when there is none. */
        fun liveInstance(): MainActivity? = live?.get()
        /** The app's URL scheme: dayglance://day?date=…&view=month (the month grid's taps). */
        const val DEEP_LINK_SCHEME = "dayglance"

        /**
         * The notification "Mark Complete" button, delivered straight to this
         * Activity rather than through NotificationActionReceiver.
         *
         * The button used to be a getBroadcast PendingIntent whose receiver then
         * called startActivity(). Targeting SDK 34+, an app no longer grants its
         * background-activity-launch privileges when sending a PendingIntent, so
         * that second hop could be dropped and the tap did nothing at all. A
         * notification tap that launches an Activity directly is a system-sent
         * launch and needs no such privilege, which is why this is a getActivity
         * PendingIntent now. Snooze is unaffected: it only sets an alarm.
         */
        const val ACTION_COMPLETE_TASK = "com.dayglance.app.ACTION_COMPLETE_TASK"
        const val EXTRA_COMPLETE_TASK_ID = "complete_task_id"
        const val EXTRA_COMPLETE_NOTIF_ID = "complete_notif_id"
    }
}
