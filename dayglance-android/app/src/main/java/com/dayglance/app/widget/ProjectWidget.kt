package com.dayglance.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.view.View
import android.widget.RemoteViews
import com.dayglance.app.R
import com.dayglance.app.data.SharedDataStore
import org.json.JSONObject
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/**
 * Project widget — shows a pinned project with its task list.
 *
 * The user selects which project to pin via [ProjectWidgetConfigureActivity], which stores
 * the project's ID in SharedPreferences keyed by widget instance ID. On each update the
 * widget reads "allProjects" from the latest snapshot and finds the matching project.
 *
 * Layout: optional goal chip, project title, threshold-coloured progress bar, task stats,
 * then up to 6 task rows (incomplete first, completed greyed with ✓), plus overflow label.
 */
class ProjectWidget : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        for (id in appWidgetIds) {
            try { updateWidget(context, appWidgetManager, id) } catch (_: Throwable) { }
        }
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        val prefs = context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE)
        prefs.edit().apply {
            appWidgetIds.forEach { remove(prefKey(it)) }
            apply()
        }
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        try { WidgetUpdateWorker.schedule(context) } catch (_: Throwable) { }
    }

    // ── Widget rendering ──────────────────────────────────────────────────────

    private fun updateWidget(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
    ) {
        val views = RemoteViews(context.packageName, R.layout.widget_project)
        val dataStore = SharedDataStore(context)
        val snapshot = dataStore.widgetSnapshot?.let { runCatching { JSONObject(it) }.getOrNull() }
        val resolved = resolveWidgetDay(snapshot, dataStore)
        val freshness = resolved.freshness

        // Projects are day-invariant: a projected day adds only the soft label.
        // Stale banner + dimmed card (WidgetFreshness.kt): a project card makes
        // no present-tense claim beyond "as of when", and the banner supplies that.
        if (resolved.isProjected) {
            views.setTextViewText(R.id.tv_project_widget_stale, formatPlannedLabel(context, freshness, widgetUses24HourClock(context, snapshot)))
            views.setThemedTextColor(context, R.id.tv_project_widget_stale, R.color.widget_text_secondary)
            views.setViewVisibility(R.id.tv_project_widget_stale, View.VISIBLE)
        } else if (freshness.isStale) {
            views.setTextViewText(R.id.tv_project_widget_stale, formatStaleLabel(context, freshness, widgetUses24HourClock(context, snapshot)))
            views.setViewVisibility(R.id.tv_project_widget_stale, View.VISIBLE)
            views.setFloat(R.id.layout_project_content, "setAlpha", STALE_CONTENT_ALPHA)
            views.setFloat(R.id.layout_project_empty, "setAlpha", STALE_CONTENT_ALPHA)
        }


        // Refresh button
        val refreshPi = PendingIntent.getBroadcast(
            context, appWidgetId + REFRESH_OFFSET,
            Intent(ACTION_REFRESH).apply { component = ComponentName(context, ProjectWidget::class.java) },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        views.setOnClickPendingIntent(R.id.btn_project_widget_refresh, refreshPi)

        // Load the selected project ID
        val prefs = context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE)
        val selectedProjectId = prefs.getString(prefKey(appWidgetId), null)

        // Tap: this project in Goals & Projects, its card in view (WidgetLinks).
        views.setOnClickPendingIntent(
            R.id.project_widget_root,
            WidgetLinks.pendingIntent(context, appWidgetId + LAUNCH_OFFSET, WidgetLinks.project(selectedProjectId)),
        )

        if (selectedProjectId == null) {
            showEmpty(views, context.getString(R.string.widget_reconfigure))
        } else {
            val project = findProject(snapshot, selectedProjectId)
            if (project == null) {
                showEmpty(views, context.getString(R.string.widget_project_gone))
            } else {
                // The day's Today bar and series rows: the resolved day's own
                // (pushed or projected); a stale day has none to claim.
                val today = if (freshness.isStale) null
                    else ProjectWidgetRules.today(resolved.fields, selectedProjectId)
                bindProjectViews(views, project, context, showDueBadge = !freshness.isStale, today = today)
            }
        }

        appWidgetManager.updateAppWidget(appWidgetId, views)
    }

    private fun showEmpty(views: RemoteViews, subtitle: String) {
        views.setViewVisibility(R.id.layout_project_content, View.GONE)
        views.setViewVisibility(R.id.layout_project_empty, View.VISIBLE)
        views.setTextViewText(R.id.tv_project_empty_sub, subtitle)
    }

    private fun findProject(snapshot: JSONObject?, projectId: String): JSONObject? {
        val allProjects = snapshot?.optJSONArray("allProjects") ?: return null
        for (i in 0 until allProjects.length()) {
            val p = allProjects.optJSONObject(i) ?: continue
            if (p.optString("id") == projectId) return p
        }
        return null
    }

    private fun bindProjectViews(
        views: RemoteViews, project: JSONObject, context: Context, showDueBadge: Boolean,
        today: ProjectWidgetRules.Today?,
    ) {
        views.setViewVisibility(R.id.layout_project_content, View.VISIBLE)
        views.setViewVisibility(R.id.layout_project_empty, View.GONE)

        // Goal chip
        val goalTitle = project.optString("goalTitle", "")
        val goalColorHex = project.optString("goalColorHex", "")
        if (goalTitle.isNotEmpty()) {
            views.setTextViewText(R.id.tv_pw_goal_label, goalTitle)
            views.setViewVisibility(R.id.tv_pw_goal_label, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.tv_pw_goal_label, View.GONE)
        }

        // Color bar (goal color if linked, brand color if standalone)
        // The project's own colour as the app draws it, else its goal's.
        val colorHex = project.optString("colorHex", "").ifEmpty { goalColorHex }.ifEmpty { "#3b82f6" }
        try { views.setInt(R.id.project_widget_color_bar, "setBackgroundColor", Color.parseColor(colorHex)) }
        catch (_: Throwable) { }

        // Title
        views.setTextViewText(R.id.tv_pw_title, project.optString("title", context.getString(R.string.widget_untitled)))

        // The project's own target date (#2160): the Goal widget's badge, from
        // the same rules (WidgetDue.kt), at render time. Not on a stale
        // snapshot, and not on a completed project, whose date is history.
        // A project on hold says so in its place, and has no date warning.
        val targetDate = project.optString("targetDate", "")
        val daysUntilDue = WidgetDueRules.daysUntil(targetDate, WidgetDueRules.pushedDays(project), java.time.LocalDate.now())
        if (WidgetDueRules.isOnHold(project)) {
            views.setTextViewText(R.id.tv_pw_due, context.getString(R.string.widget_on_hold))
            views.setViewVisibility(R.id.tv_pw_due, View.VISIBLE)
        } else if (showDueBadge && daysUntilDue != null && targetDate.isNotEmpty() && WidgetDueRules.showsDueDate(project)) {
            views.setTextViewText(R.id.tv_pw_due, dueLabel(context, daysUntilDue))
            views.setViewVisibility(R.id.tv_pw_due, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.tv_pw_due, View.GONE)
        }

        // Progress + stats
        val pct   = project.optInt("progressPct", 0)
        val total = project.optInt("totalTasks", 0)

        // "Done" badge when fully complete
        if (pct >= 100 && total > 0) {
            views.setViewVisibility(R.id.tv_pw_done_badge, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.tv_pw_done_badge, View.GONE)
        }

        // The main bar and its count, as the card draws them
        // (ProjectWidgetRules): no bar with nothing to measure, and no "0/0"
        // above a project of series alone.
        val mainBar = ProjectWidgetRules.showsMainBar(project)
        views.setViewVisibility(R.id.row_pw_progress,
            if (ProjectWidgetRules.showsProgressRow(project)) View.VISIBLE else View.GONE)
        if (mainBar) {
            bindThresholdProgress(views, pct, R.id.pb_pw_red, R.id.pb_pw_amber, R.id.pb_pw_green)
        } else {
            views.setViewVisibility(R.id.pb_pw_red, View.GONE)
            views.setViewVisibility(R.id.pb_pw_amber, View.GONE)
            views.setViewVisibility(R.id.pb_pw_green, View.GONE)
        }
        views.setTextViewText(R.id.tv_pw_stats, ProjectWidgetRules.stats(project))

        // Today's repeating work: the card's Today bar, blue, green when done.
        if (today != null) {
            views.setViewVisibility(R.id.row_pw_today, View.VISIBLE)
            val complete = today.done >= today.total
            views.setViewVisibility(R.id.pb_pw_today, if (complete) View.GONE else View.VISIBLE)
            views.setViewVisibility(R.id.pb_pw_today_done, if (complete) View.VISIBLE else View.GONE)
            views.setProgressBar(R.id.pb_pw_today, 100, today.progressPct, false)
            views.setTextViewText(R.id.tv_pw_today,
                context.getString(R.string.widget_project_today, today.done, today.total))
        } else {
            views.setViewVisibility(R.id.row_pw_today, View.GONE)
        }

        // Task rows: the project's tasks, then the day's series occurrences,
        // open ones first.
        val rows = ProjectWidgetRules.rows(project, today)

        val taskRows = listOf(
            Pair(R.id.row_wt1, Pair(R.id.tv_wt1_check, R.id.tv_wt1_title)),
            Pair(R.id.row_wt2, Pair(R.id.tv_wt2_check, R.id.tv_wt2_title)),
            Pair(R.id.row_wt3, Pair(R.id.tv_wt3_check, R.id.tv_wt3_title)),
            Pair(R.id.row_wt4, Pair(R.id.tv_wt4_check, R.id.tv_wt4_title)),
            Pair(R.id.row_wt5, Pair(R.id.tv_wt5_check, R.id.tv_wt5_title)),
            Pair(R.id.row_wt6, Pair(R.id.tv_wt6_check, R.id.tv_wt6_title)),
        )

        views.setViewVisibility(R.id.tv_pw_tasks_divider, if (rows.isNotEmpty()) View.VISIBLE else View.GONE)

        for ((idx, row) in taskRows.withIndex()) {
            val (rowId, checkTitle) = row
            val (checkId, titleId) = checkTitle
            val task = rows.getOrNull(idx)
            if (task != null) {
                views.setViewVisibility(rowId, View.VISIBLE)
                views.setTextViewText(checkId, if (task.completed) "✓" else "○")
                // The glyph is read literally otherwise ("check mark", "white circle").
                views.setContentDescription(checkId, context.getString(
                    if (task.completed) R.string.a11y_item_done else R.string.a11y_item_not_done, task.title))
                views.setTextViewText(titleId, task.title)
            } else {
                views.setViewVisibility(rowId, View.GONE)
            }
        }

        // Overflow, against every row there is (the payload carries the
        // first few of each list).
        val overflow = ProjectWidgetRules.rowCount(project, today) - taskRows.size
        if (overflow > 0) {
            views.setTextViewText(
                R.id.tv_pw_more_tasks,
                context.resources.getQuantityString(R.plurals.widget_more_tasks, overflow, overflow),
            )
            views.setViewVisibility(R.id.tv_pw_more_tasks, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.tv_pw_more_tasks, View.GONE)
        }
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private fun bindThresholdProgress(
        views: RemoteViews, pct: Int, redId: Int, amberId: Int, greenId: Int,
    ) {
        val (visRed, visAmber, visGreen) = when {
            pct >= 80 -> Triple(View.GONE,    View.GONE,    View.VISIBLE)
            pct >= 40 -> Triple(View.GONE,    View.VISIBLE, View.GONE)
            else      -> Triple(View.VISIBLE, View.GONE,    View.GONE)
        }
        views.setViewVisibility(redId,   visRed)
        views.setViewVisibility(amberId, visAmber)
        views.setViewVisibility(greenId, visGreen)
        val activeId = when { pct >= 80 -> greenId; pct >= 40 -> amberId; else -> redId }
        views.setInt(activeId, "setProgress", pct)
    }

    // ── Broadcast + refresh ───────────────────────────────────────────────────

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_REFRESH) {
            try { WidgetUpdateWorker.scheduleImmediate(context) } catch (_: Throwable) { }
            requestUpdate(context)
        } else {
            super.onReceive(context, intent)
        }
    }

    companion object {
        const val ACTION_REFRESH = "com.dayglance.app.widget.PROJECT_REFRESH"
        internal const val WIDGET_PREFS = "dayglance_project_widget"
        private const val LAUNCH_OFFSET  = 4000
        private const val REFRESH_OFFSET = 4100

        fun prefKey(appWidgetId: Int) = "project_id_$appWidgetId"

        fun requestUpdate(context: Context) {
            try {
                val manager = AppWidgetManager.getInstance(context)
                val ids = manager.getAppWidgetIds(ComponentName(context, ProjectWidget::class.java))
                if (ids.isEmpty()) return
                context.sendBroadcast(Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).apply {
                    component = ComponentName(context, ProjectWidget::class.java)
                    putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
                })
            } catch (_: Throwable) { }
        }
    }
}
