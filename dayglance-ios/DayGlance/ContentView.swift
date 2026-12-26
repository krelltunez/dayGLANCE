import SwiftUI
import EventKit
import CoreSpotlight

struct ContentView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var lastCalendarStatus = EKEventStore.authorizationStatus(for: .event)
    // Day Dial fullscreen / ambient screensaver: the web layer can't hide the
    // status bar itself (WKWebView has no Fullscreen API on iPhone), so it
    // flips this bridge flag and the chrome is hidden natively. On notched
    // devices the safe-area inset stays (the cutout is physical), so the web
    // layer's env(safe-area-inset-top) offsets keep clearing it.
    @ObservedObject private var immersiveBridge = ImmersiveBridge.shared

    var body: some View {
        WebView()
            // Behind the status bar and the home indicator, which the page
            // clears itself, but not under a strip at the side: on an iPhone
            // Duo the camera, clock and Wi-Fi sit there, on either side, and a
            // tap under them never reaches the page. Held here rather than in
            // CSS because every overlay in the page is fixed to its window.
            // Only the container's edges: the keyboard's stays respected, so
            // the page shrinks above it and what it covered can be scrolled to.
            .ignoresSafeArea(.container, edges: .vertical)
            // The web view is transparent (WebView.swift), so until the page
            // paints its first frame whatever is behind it shows. That was the
            // window's systemBackground: white in light mode, a white flash
            // between the launch screen and the app. LaunchBackground is the
            // launch screen's own colour (project.yml, UILaunchScreen), light
            // and dark, so the launch screen simply continues until the page
            // appears. It is also what shows beside the page, in the strip
            // above; it follows the app's own theme (StatusBarBridge).
            .background(Color("LaunchBackground").ignoresSafeArea())
            .statusBarHidden(immersiveBridge.immersive)
            .persistentSystemOverlays(immersiveBridge.immersive ? .hidden : .automatic)
            .task {
                let calendarWasUndetermined = EKEventStore.authorizationStatus(for: .event) == .notDetermined

                // HealthKit authorization is intentionally NOT requested here
                // (guideline 5.1.1 — no unprompted HealthKit dialog in the launch
                // cascade). It is requested only when the user taps "Continue" on a
                // health-habit tile; see HealthBridge.requestAuthorization().

                await withCheckedContinuation { continuation in
                    CalendarBridge.shared.requestAuthorization { continuation.resume() }
                }

                await withCheckedContinuation { continuation in
                    NotificationBridge.shared.requestAuthorization { continuation.resume() }
                }

                if calendarWasUndetermined {
                    NotificationCenter.default.post(name: .dayGlanceReloadWebView, object: nil)
                }
                lastCalendarStatus = EKEventStore.authorizationStatus(for: .event)
            }
            .onChange(of: scenePhase) { phase in
                // Gate the native SSE reader on foreground: it holds a socket open,
                // so it must drop on background and reopen on foreground (mirrors the
                // Android Activity onStart/onStop wiring). Only .active is foreground.
                VaultSseBridge.shared.setForeground(phase == .active)
                guard phase == .active else { return }
                // Always notify the web layer that the app came to foreground so
                // cloud sync can pull any changes made while the app was backgrounded.
                NotificationCenter.default.post(name: .dayGlanceForeground, object: nil)
                let current = EKEventStore.authorizationStatus(for: .event)
                if current != lastCalendarStatus {
                    lastCalendarStatus = current
                    NotificationCenter.default.post(name: .dayGlanceReloadWebView, object: nil)
                }
            }
            // Spotlight result taps. SwiftUI delivers these reliably on both cold
            // and warm launch, unlike the AppDelegate continueUserActivity path
            // which can be skipped under the scene-based lifecycle.
            .onContinueUserActivity(CSSearchableItemActionType) { activity in
                if let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String {
                    AppDelegate.pendingDeepLink = AppDelegate.taskLink(id)
                    AppDelegate.notifyWebViewToDrainPendingActions()
                }
            }
            // dayglance:// deep links (e.g. from Shortcuts or other apps).
            .onOpenURL { url in
                if url.scheme == "dayglance" {
                    AppDelegate.pendingDeepLink = url.absoluteString
                    AppDelegate.notifyWebViewToDrainPendingActions()
                }
            }
    }
}

extension Notification.Name {
    static let dayGlanceReloadWebView  = Notification.Name("dayGlanceReloadWebView")
    static let dayGlanceForeground     = Notification.Name("dayGlanceForeground")
    static let dayGlanceWidgetRefresh  = Notification.Name("com.dayglance.widgetRefresh")
}
