package com.dayglance.app.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.dayglance.app.R
import com.dayglance.app.data.SharedDataStore
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/**
 * Builds the scrollable agenda list inside the home screen widget.
 *
 * Reads the rich snapshot JSON pushed by the JS app (via NativeBridge.updateWidgetSnapshot)
 * and produces one RemoteViews per agenda item. Item types:
 *
 *   TYPE_HABITS        — horizontal row of up to 5 habit rings (Canvas-drawn bitmaps)
 *   TYPE_SECTION       — section header pill ("⚠ OVERDUE", "ALL DAY", etc.)
 *   TYPE_TASK          — task/event row with color bar (overdue, all-day, deadline, scheduled)
 *   TYPE_FRAME_HEADER  — GTD Frame block header (name, times, available minutes)
 *   TYPE_ROUTINE       — routine row with optional start time
 *   TYPE_EMPTY         — "All caught up!" placeholder
 *
 * TWO WIDGETS. The Today widget ([DayGlanceWidget], no [monthAgendaWidgetId])
 * and the month + agenda widget's list ([MonthAgendaWidget], its instance id),
 * which shares every row type and style here. For that widget the selected
 * day decides the rows (MonthAgendaContent.sourceFor): today is this list as
 * the Today widget builds it, without habits; any other day is that day's
 * rows from the snapshot's monthWindow, completed ones included.
 */
class DayGlanceWidgetListFactory(
    private val context: Context,
    private val monthAgendaWidgetId: Int? = null,
) : RemoteViewsService.RemoteViewsFactory {

    // ── Item type constants ───────────────────────────────────────────────────

    companion object {
        const val TYPE_HABITS = 0
        const val TYPE_SECTION = 1
        const val TYPE_TASK = 2
        const val TYPE_FRAME_HEADER = 3
        const val TYPE_ROUTINE = 4
        const val TYPE_EMPTY = 5
        const val TYPE_GLANCEAHEAD = 6
        const val TYPE_GOAL = 7
        const val TYPE_HYPERGLANCE = 8

        private val TWELVE_HR = DateTimeFormatter.ofPattern("h:mm a")
        private val TWELVE_HR_SHORT = DateTimeFormatter.ofPattern("h:mm")
        private val TWENTY_FOUR_HR = DateTimeFormatter.ofPattern("H:mm")
        /** A done or skipped row's alpha, month + agenda widget (the stale list's is 0.45). */
        private const val COMPLETED_ROW_ALPHA = 0.55f
    }

    // ── Agenda item data classes ──────────────────────────────────────────────

    private sealed class AgendaItem(val viewType: Int) {
        class Habits(val list: List<HabitData>) : AgendaItem(TYPE_HABITS)
        class Section(val label: String, val isOverdue: Boolean = false) : AgendaItem(TYPE_SECTION)
        class Task(
            val title: String,
            val colorHex: String,
            val badge: String,   // e.g. "ALL DAY", "DUE TODAY", "OVERDUE"
            val timeStr: String,
            val indent: Boolean = false,
            val projectName: String = "",
            /** Month + agenda widget only: a done item on another day. */
            val completed: Boolean = false,
            /** A calendar event marked as skipped: struck through, badged, dimmed. */
            val skipped: Boolean = false,
            /** A missed task: drawn as skipped, badged MISSED. */
            val missed: Boolean = false,
            /** Where a tap goes (WidgetLinks.task); empty = the row default. */
            val link: String = "",
        ) : AgendaItem(TYPE_TASK)
        /** A plain line in the section style ("+3 more", "Nothing scheduled"). */
        class Note(val text: String) : AgendaItem(TYPE_SECTION)
        class FrameHeader(
            val name: String,
            val colorHex: String,
            val start: String,
            val end: String,
            val availableMinutes: Int,
            /** Time spoken for elsewhere: listed with nothing free, and labelled. */
            val busy: Boolean = false,
        ) : AgendaItem(TYPE_FRAME_HEADER)
        class RoutineGroup(val names: List<String>) : AgendaItem(TYPE_ROUTINE)
        class GlanceAhead(
            val dayLabel: String,
            val startTimeStr: String,
            val countsStr: String,
            val committedStr: String,
            val isEmpty: Boolean,
        ) : AgendaItem(TYPE_GLANCEAHEAD)
        object Empty : AgendaItem(TYPE_EMPTY)
        class Goal(
            val title: String,
            val progressPct: Int,
            val totalTasks: Int,
            val completedTasks: Int,
            val link: String = "",
            /** False for a project with nothing to measure: no bar, no percentage. */
            val measured: Boolean = true,
        ) : AgendaItem(TYPE_GOAL)
        class HyperGLANCE(
            val title: String,
            val colorHex: String,
            val startTime: String,
            val duration: Int,
            val isOverdue: Boolean,
            val link: String = "",
        ) : AgendaItem(TYPE_HYPERGLANCE)
    }

    data class HabitData(
        val name: String,
        val ringColorHex: String,
        val progress: Float,     // 0.0–1.0
        val isComplete: Boolean,
    )

    // ── State ────────────────────────────────────────────────────────────────

    private val items = mutableListOf<AgendaItem>()
    private var use24Hour = android.text.format.DateFormat.is24HourFormat(context)
    // Whether the snapshot describes the current local day (WidgetFreshness.kt).
    // Every present-tense claim below — the IN PROGRESS badge, the GLANCEahead
    // preview, "All caught up" — is gated on it. Default true so a snapshot
    // with no date keeps the historical behaviour.
    private var snapshotIsToday = true

    // ── RemoteViewsFactory lifecycle ─────────────────────────────────────────

    override fun onCreate() { /* no-op; loading is done in onDataSetChanged */ }

    override fun onDataSetChanged() {
        items.clear()
        rowLink = WidgetLinks.TODAY
        if (monthAgendaWidgetId != null) {
            try { loadMonthAgenda(monthAgendaWidgetId) } catch (_: Throwable) { items.clear(); items += AgendaItem.Empty }
            return
        }
        val dataStore = SharedDataStore(context)
        // Nothing pushed yet (the app has never run since the widget was
        // placed): say what to do, rather than an empty list.
        val snapshotJson = dataStore.widgetSnapshot
            ?: run { items += AgendaItem.Note(context.getString(R.string.widget_open_to_set_up)); return }
        try {
            // The day to draw: today's pushed fields, a projected day's fields
            // when today is one of the payload's days, or the stale root.
            val resolved = resolveWidgetDay(JSONObject(snapshotJson), dataStore, LocalDate.now())
            snapshotIsToday = !resolved.isStale
            buildItems(resolved.fields ?: return, clockRoot = resolved.root)
        } catch (_: Throwable) {
            items += AgendaItem.Empty
        }
    }

    override fun onDestroy() { items.clear() }

    override fun getCount(): Int = items.size.coerceAtLeast(1)
    override fun getViewTypeCount(): Int = 9
    override fun getItemId(position: Int): Long = position.toLong()
    override fun hasStableIds(): Boolean = false
    override fun getLoadingView(): RemoteViews? = null

    override fun getViewAt(position: Int): RemoteViews {
        val item = items.getOrNull(position) ?: AgendaItem.Empty
        return try { buildView(item) } catch (_: Throwable) { buildView(AgendaItem.Empty) }
    }

    // ── Snapshot parsing → AgendaItem list ──────────────────────────────────

    /**
     * The month + agenda widget's list for its selected day: the same
     * selection the grid rings (MonthDaySelection.resolve over the same
     * resolved grid), then the content rule (MonthAgendaContent).
     */
    private fun loadMonthAgenda(appWidgetId: Int) {
        val dataStore = SharedDataStore(context)
        val snapshotJson = dataStore.widgetSnapshot
        val snapshot = snapshotJson?.let { runCatching { JSONObject(it) }.getOrNull() }
        val today = LocalDate.now()
        val render = loadMonthGrid(context, today)
        val cells = (render.state ?: MonthGridState.placeholder(today, render.placeholderWeekStart, render.monthDayLabel)).cells
        val todayStr = MonthGrid.isoDay(today)
        val selected = MonthDaySelection.resolve(MonthAgendaSelectionStore.load(context, appWidgetId), cells, todayStr)
        when (MonthAgendaContent.sourceFor(selected, todayStr, gridIsStale = render.state?.isStale == true)) {
            MonthAgendaSource.TODAY_WIDGET -> {
                // Exactly the Today widget's list, habits left out.
                if (snapshot == null) { items += AgendaItem.Empty; return }
                val resolved = resolveWidgetDay(snapshot, dataStore, today)
                snapshotIsToday = !resolved.isStale
                buildItems(resolved.fields ?: return, includeHabits = MonthAgendaContent.INCLUDES_HABITS, clockRoot = resolved.root)
            }
            MonthAgendaSource.WINDOW_ROWS -> {
                use24Hour = widgetUses24HourClock(context, snapshot)
                snapshotIsToday = false
                // Another day's rows open that day in MONTH, as its grid
                // cell does (the rows carry no task ids).
                if (selected != null) rowLink = MonthGrid.tapUrl(selected)
                val cell = cells.firstOrNull { it.date == selected }
                val lines = MonthAgendaContent.windowLines(cell?.agenda.orEmpty(), cell?.agendaMore ?: 0, use24Hour)
                for (line in lines) items += when (line) {
                    is MonthAgendaLine.Section -> AgendaItem.Section(line.key)
                    is MonthAgendaLine.Item -> AgendaItem.Task(
                        title = line.title, colorHex = line.colorHex, badge = line.badge,
                        timeStr = line.time, completed = line.completed, skipped = line.skipped, missed = line.missed,
                    )
                    is MonthAgendaLine.More -> AgendaItem.Note(
                        context.resources.getQuantityString(R.plurals.widget_more_items, line.count, line.count),
                    )
                    MonthAgendaLine.Nothing -> AgendaItem.Note(context.getString(R.string.widget_nothing_scheduled))
                }
            }
        }
    }

    /**
     * [clockRoot] is the snapshot's top level, where the app's 12/24-hour
     * setting lives: a planned-ahead day's [snapshot] is its `days[]` entry,
     * which does not carry `use24Hour`, and reading it there fell back to the
     * device's setting while the header used the app's.
     */
    private fun buildItems(snapshot: JSONObject, includeHabits: Boolean = true, clockRoot: JSONObject? = snapshot) {
        use24Hour = widgetUses24HourClock(context, clockRoot ?: snapshot)

        // 1. Habits (the month + agenda widget leaves them out)
        val habitsArray = if (includeHabits) snapshot.optJSONArray("habits") else null
        if (habitsArray != null && habitsArray.length() > 0) {
            val habits = (0 until minOf(habitsArray.length(), 5)).mapNotNull { i ->
                val h = habitsArray.optJSONObject(i) ?: return@mapNotNull null
                HabitData(
                    name = h.optString("name", ""),
                    ringColorHex = h.optString("ringColorHex", "#3b82f6"),
                    progress = h.optDouble("progress", 0.0).toFloat().coerceIn(0f, 1f),
                    isComplete = h.optBoolean("complete", false),
                )
            }
            if (habits.isNotEmpty()) items += AgendaItem.Habits(habits)
        }

        // 1.5 Goals due today — section header + rows below habits, above overdue.
        // Then projects with their own target date that day (#2160), in their
        // own section with the same row (WidgetDue.kt reads both lists).
        val dueGoals = WidgetDueRules.rows(snapshot, "goals")
        if (dueGoals.isNotEmpty()) {
            items += AgendaItem.Section("GOALS")
            for (g in dueGoals) items += dueItem(g, WidgetLinks.goal(g.id.ifEmpty { null }))
        }
        val dueProjects = WidgetDueRules.rows(snapshot, "projectsDue")
        if (dueProjects.isNotEmpty()) {
            items += AgendaItem.Section("PROJECTS")
            for (p in dueProjects) items += dueItem(p, WidgetLinks.project(p.id.ifEmpty { null }))
        }

        // 1.75 hyperGLANCE sessions — today's + overdue project sessions
        val hyperGlanceArray = snapshot.optJSONArray("hyperGlance")
        if (hyperGlanceArray != null && hyperGlanceArray.length() > 0) {
            items += AgendaItem.Section("hyperGLANCE")
            for (i in 0 until hyperGlanceArray.length()) {
                val hg = hyperGlanceArray.optJSONObject(i) ?: continue
                items += AgendaItem.HyperGLANCE(
                    title = hg.optString("title", "").ifEmpty { context.getString(R.string.widget_untitled) },
                    colorHex = hg.optString("colorHex", "#4f46e5"),
                    startTime = hg.optString("startTime", ""),
                    duration = hg.optInt("duration", 60),
                    isOverdue = hg.optBoolean("isOverdue", false),
                    link = WidgetLinks.project(hg.optString("id", "").ifEmpty { null }),
                )
            }
        }

        // 2. OVERDUE section — prior-day tasks only (no time, no badge — section header is enough)
        val overdueArray = snapshot.optJSONArray("overdue")
        if (overdueArray != null && overdueArray.length() > 0) {
            items += AgendaItem.Section("OVERDUE", isOverdue = true)
            for (i in 0 until overdueArray.length()) {
                val t = overdueArray.optJSONObject(i) ?: continue
                items += AgendaItem.Task(
                    title = t.optString("title", "").ifEmpty { context.getString(R.string.widget_untitled) },
                    colorHex = t.optString("colorHex", "#ef4444"),
                    badge = "",
                    timeStr = "",
                    projectName = t.optString("projectName", ""),
                    link = taskLink(t),
                )
            }
        }

        // 3. All-day events
        val allDayArray = snapshot.optJSONArray("allDay")
        if (allDayArray != null && allDayArray.length() > 0) {
            items += AgendaItem.Section("ALL DAY")
            for (i in 0 until allDayArray.length()) {
                val t = allDayArray.optJSONObject(i) ?: continue
                items += AgendaItem.Task(
                    title = t.optString("title", "").ifEmpty { context.getString(R.string.widget_untitled) },
                    colorHex = t.optString("colorHex", "#3b82f6"),
                    badge = "ALL DAY",
                    skipped = t.optBoolean("skipped", false),
                    missed = t.optBoolean("missed", false),
                    timeStr = "",
                    projectName = t.optString("projectName", ""),
                    link = taskLink(t),
                )
            }
        }

        // 4. Deadline tasks ("Due Today")
        val deadlineArray = snapshot.optJSONArray("deadlines")
        if (deadlineArray != null && deadlineArray.length() > 0) {
            for (i in 0 until deadlineArray.length()) {
                val t = deadlineArray.optJSONObject(i) ?: continue
                items += AgendaItem.Task(
                    title = t.optString("title", "").ifEmpty { context.getString(R.string.widget_untitled) },
                    colorHex = t.optString("colorHex", "#f97316"),
                    badge = "DUE TODAY",
                    timeStr = "",
                    projectName = t.optString("projectName", ""),
                    link = taskLink(t),
                )
            }
        }

        // 5. SCHEDULED section — today's past-endtime tasks + frames + unframed tasks
        //    Emit a single "SCHEDULED" header before any frame/task content.
        val overdueTodayArray = snapshot.optJSONArray("overdueToday")
        val sectionsArray = snapshot.optJSONArray("sections")

        val hasOverdueToday = overdueTodayArray != null && overdueTodayArray.length() > 0
        val hasSections = sectionsArray != null && (0 until (sectionsArray.length())).any { i ->
            val sec = sectionsArray.optJSONObject(i) ?: return@any false
            val tasks = sec.optJSONArray("tasks") ?: return@any false
            tasks.length() > 0 || sec.optInt("availableMinutes", 0) > 0 || sec.optBoolean("busy", false)
        }

        if (hasOverdueToday || hasSections) {
            items += AgendaItem.Section("SCHEDULED")
        }

        // Today's tasks that have passed their end time — shown with time and OVERDUE badge
        if (overdueTodayArray != null) {
            for (i in 0 until overdueTodayArray.length()) {
                val t = overdueTodayArray.optJSONObject(i) ?: continue
                items += AgendaItem.Task(
                    title = t.optString("title", "").ifEmpty { context.getString(R.string.widget_untitled) },
                    colorHex = t.optString("colorHex", "#ef4444"),
                    badge = "OVERDUE",
                    timeStr = buildTimeStr(t),
                    projectName = t.optString("projectName", ""),
                    link = taskLink(t),
                )
            }
        }

        // Frames and unframed tasks — all under the single SCHEDULED header above
        if (sectionsArray != null) {
            for (i in 0 until sectionsArray.length()) {
                val sec = sectionsArray.optJSONObject(i) ?: continue
                when (sec.optString("type")) {
                    "frame" -> {
                        val frameTasks = sec.optJSONArray("tasks") ?: JSONArray()
                        val availMins = sec.optInt("availableMinutes", 0)
                        val busy = sec.optBoolean("busy", false)
                        if (frameTasks.length() > 0 || availMins > 0 || busy) {
                            items += AgendaItem.FrameHeader(
                                name = sec.optString("name", "Frame"),
                                colorHex = sec.optString("colorHex", "#3b82f6"),
                                start = sec.optString("start", ""),
                                end = sec.optString("end", ""),
                                availableMinutes = availMins,
                                busy = busy,
                            )
                            for (j in 0 until frameTasks.length()) {
                                val t = frameTasks.optJSONObject(j) ?: continue
                                items += AgendaItem.Task(
                                    title = t.optString("title", "").ifEmpty { context.getString(R.string.widget_untitled) },
                                    colorHex = t.optString("colorHex", "#3b82f6"),
                                    badge = if (isInProgress(t)) "IN PROGRESS" else "",
                                    skipped = t.optBoolean("skipped", false),
                                    missed = t.optBoolean("missed", false),
                                    timeStr = buildTimeStr(t),
                                    indent = true,
                                    projectName = t.optString("projectName", ""),
                                    link = taskLink(t),
                                )
                            }
                        }
                    }
                    "unframed" -> {
                        val tasks = sec.optJSONArray("tasks") ?: continue
                        for (j in 0 until tasks.length()) {
                            val t = tasks.optJSONObject(j) ?: continue
                            items += AgendaItem.Task(
                                title = t.optString("title", "").ifEmpty { context.getString(R.string.widget_untitled) },
                                colorHex = t.optString("colorHex", "#3b82f6"),
                                badge = if (isInProgress(t)) "IN PROGRESS" else "",
                                skipped = t.optBoolean("skipped", false),
                                missed = t.optBoolean("missed", false),
                                timeStr = buildTimeStr(t),
                                indent = false,
                                projectName = t.optString("projectName", ""),
                                link = taskLink(t),
                            )
                        }
                    }
                }
            }
        }

        // 6. Routines — collapsed into a single grouped row, sorted by start time
        val routinesArray = snapshot.optJSONArray("routines")
        if (routinesArray != null && routinesArray.length() > 0) {
            data class RoutineEntry(val name: String, val startTime: String)
            val entries = (0 until routinesArray.length()).mapNotNull { i ->
                val obj = routinesArray.optJSONObject(i) ?: return@mapNotNull null
                if (obj.optBoolean("completed", false)) return@mapNotNull null
                RoutineEntry(
                    name = obj.optString("name", "Routine"),
                    startTime = obj.optString("startTime", ""),
                )
            }
            // Sort: timed routines first (by time), then all-day ones alphabetically
            val sorted = entries.sortedWith(compareBy(
                { it.startTime.isEmpty() },          // timed first
                { it.startTime },                     // chronological for timed
                { it.name },                          // alpha for all-day
            ))
            val labels = sorted.map { entry ->
                if (entry.startTime.isNotEmpty()) {
                    val timeLabel = try {
                        val parts = entry.startTime.split(":").map { it.toInt() }
                        LocalTime.of(parts[0], parts.getOrNull(1) ?: 0).format(if (use24Hour) TWENTY_FOUR_HR else TWELVE_HR_SHORT)
                    } catch (_: Throwable) { entry.startTime }
                    "$timeLabel ${entry.name}"
                } else {
                    entry.name
                }
            }
            if (labels.isNotEmpty()) {
                items += AgendaItem.Section("ROUTINES")
                items += AgendaItem.RoutineGroup(labels)
            }
        }

        // 6.5 Repeating projects — the day's series the agenda leaves out,
        //     one row per project with what is done (GLANCE's list,
        //     WidgetRepeating.kt). A project done for the day leaves; once
        //     all are, one quiet line stays.
        WidgetRepeatingRules.section(snapshot)?.let { section ->
            items += AgendaItem.Section("REPEATING PROJECTS")
            if (section.allDone) {
                items += AgendaItem.RoutineGroup(listOf(context.getString(R.string.widget_repeating_all_done)))
            } else {
                for (row in section.rows) {
                    items += AgendaItem.Task(
                        title = row.title.ifEmpty { context.getString(R.string.widget_untitled) },
                        colorHex = row.colorHex,
                        badge = "${row.done}/${row.total}",
                        timeStr = "",
                        link = WidgetLinks.project(row.id.ifEmpty { null }),
                    )
                }
            }
        }

        // 7. GLANCEahead — tomorrow preview (when day is done or evening).
        //    "Tomorrow" was computed against the snapshot's day; on a stale
        //    snapshot it names today or an earlier day as a preview, so it is
        //    dropped rather than shown dimmed.
        val glanceAheadObj = if (snapshotIsToday) snapshot.optJSONObject("glanceAhead") else null
        if (glanceAheadObj != null) {
            val dayLabel = glanceAheadObj.optString("dayLabel", "")
            val isEmpty = glanceAheadObj.optBoolean("isEmpty", true)
            val firstStart = glanceAheadObj.optString("firstStartTime", "")
            val committedStr = glanceAheadObj.optString("committedStr", "")
            val taskCount = glanceAheadObj.optInt("taskCount", 0)
            val eventCount = glanceAheadObj.optInt("eventCount", 0)
            val deadlineCount = glanceAheadObj.optInt("deadlineCount", 0)

            // Build start time label
            val startTimeStr = if (firstStart.isNotEmpty()) {
                try {
                    val parts = firstStart.split(":").map { it.toInt() }
                    val t = LocalTime.of(parts[0], parts.getOrNull(1) ?: 0)
                    context.getString(R.string.widget_day_starts_at, t.format(if (use24Hour) TWENTY_FOUR_HR else TWELVE_HR))
                } catch (_: Throwable) { "" }
            } else ""

            // Build counts string
            val countParts = mutableListOf<String>()
            if (taskCount > 0) countParts += context.resources.getQuantityString(R.plurals.widget_count_tasks, taskCount, taskCount)
            if (eventCount > 0) countParts += context.resources.getQuantityString(R.plurals.widget_count_events, eventCount, eventCount)
            if (deadlineCount > 0) countParts += context.resources.getQuantityString(R.plurals.widget_count_deadlines, deadlineCount, deadlineCount)
            val countsStr = countParts.joinToString("  ·  ")

            items += AgendaItem.GlanceAhead(
                dayLabel = dayLabel,
                startTimeStr = startTimeStr,
                countsStr = countsStr,
                committedStr = if (committedStr.isNotEmpty()) context.getString(R.string.widget_committed, committedStr) else "",
                isEmpty = isEmpty,
            )
        }

        if (items.isEmpty()) items += AgendaItem.Empty
    }

    /**
     * Whether the wall clock is inside this task's block. Date-aware: the task
     * carries only "HH:mm", and that time belongs to the SNAPSHOT'S day, so the
     * comparison is meaningful only when that day is today. Without the guard,
     * yesterday's 08:00–09:00 block read as IN PROGRESS at 08:15 this morning.
     * A skipped event is never in progress; its row says SKIPPED instead.
     */
    private fun isInProgress(t: JSONObject): Boolean {
        if (!snapshotIsToday || t.optBoolean("skipped", false)) return false
        val start = t.optString("startTime", "")
        val duration = t.optInt("duration", 0)
        if (start.isEmpty() || duration <= 0) return false
        return try {
            val parts = start.split(":").map { it.toInt() }
            val startMin = parts[0] * 60 + (parts.getOrNull(1) ?: 0)
            val endMin = startMin + duration
            val now = LocalTime.now()
            val nowMin = now.hour * 60 + now.minute
            nowMin in startMin until endMin
        } catch (_: Throwable) { false }
    }

    private fun buildTimeStr(t: JSONObject): String {
        val start = t.optString("startTime", "")
        val duration = t.optInt("duration", 0)
        if (start.isEmpty()) return ""
        return try {
            val parts = start.split(":").map { it.toInt() }
            val startMin = parts[0] * 60 + (parts.getOrNull(1) ?: 0)
            val endMin = startMin + duration
            val s = LocalTime.of(parts[0], parts.getOrNull(1) ?: 0)
            val e = LocalTime.of(endMin / 60 % 24, endMin % 60)
            // Build tags suffix
            val tagsArr = t.optJSONArray("tags")
            val tags = if (tagsArr != null && tagsArr.length() > 0)
                (0 until tagsArr.length()).joinToString(" ") { "#${tagsArr.optString(it)}" }
            else ""
            val timeRange = if (duration > 0)
                WidgetTimeRange.format(s, e, use24Hour)
            else
                s.format(if (use24Hour) TWENTY_FOUR_HR else TWELVE_HR)
            if (tags.isNotEmpty()) "$timeRange  $tags" else timeRange
        } catch (_: Throwable) { start }
    }

    // ── View building ────────────────────────────────────────────────────────

    // ── Row taps ──────────────────────────────────────────────────────────────
    // The list's template is a VIEW intent with no data (DayGlanceWidget,
    // MonthAgendaWidget); each row's fill-in supplies the dayglance:// link
    // (WidgetLinks). A task row opens that task, a goal row the goal, a
    // hyperGLANCE row its project; every other row the list's default: today,
    // or on another day of the month + agenda widget, that day in MONTH.

    private var rowLink: String = WidgetLinks.TODAY

    private fun rowFillIn(link: String = ""): android.content.Intent =
        android.content.Intent().apply { data = android.net.Uri.parse(link.ifEmpty { rowLink }) }

    /** A missed task's row has no task behind it to open: the row default, its day. */
    private fun taskLink(t: JSONObject): String =
        t.optString("id", "").takeIf { it.isNotEmpty() && !t.optBoolean("missed", false) }?.let { WidgetLinks.task(it) } ?: ""

    private fun buildView(item: AgendaItem): RemoteViews = when (item) {
        is AgendaItem.Habits -> buildHabitsView(item)
        is AgendaItem.Section -> buildSectionView(item)
        is AgendaItem.Task -> buildTaskView(item)
        is AgendaItem.FrameHeader -> buildFrameHeaderView(item)
        is AgendaItem.RoutineGroup -> buildRoutineGroupView(item)
        is AgendaItem.GlanceAhead -> buildGlanceAheadView(item)
        is AgendaItem.Goal -> buildGoalView(item)
        is AgendaItem.HyperGLANCE -> buildHyperGLANCEView(item)
        is AgendaItem.Note -> buildNoteView(item)
        AgendaItem.Empty -> buildEmptyView()
    }

    private fun buildHabitsView(item: AgendaItem.Habits): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_habits)

        val slotIds = listOf(
            Triple(R.id.habit_slot_1, R.id.habit_ring_1, R.id.habit_name_1),
            Triple(R.id.habit_slot_2, R.id.habit_ring_2, R.id.habit_name_2),
            Triple(R.id.habit_slot_3, R.id.habit_ring_3, R.id.habit_name_3),
            Triple(R.id.habit_slot_4, R.id.habit_ring_4, R.id.habit_name_4),
            Triple(R.id.habit_slot_5, R.id.habit_ring_5, R.id.habit_name_5),
        )

        for ((index, slot) in slotIds.withIndex()) {
            val (slotId, ringId, nameId) = slot
            val habit = item.list.getOrNull(index)
            if (habit == null) {
                rv.setViewVisibility(slotId, View.GONE)
            } else {
                rv.setViewVisibility(slotId, View.VISIBLE)
                val ringBitmap = drawHabitRing(habit)
                rv.setImageViewBitmap(ringId, ringBitmap)
                rv.setTextViewText(nameId, habit.name)
                // The ring is an image: say what it shows.
                rv.setContentDescription(slotId,
                    if (habit.isComplete) context.getString(R.string.a11y_item_done, habit.name)
                    else context.getString(R.string.a11y_habit_progress, habit.name, (habit.progress * 100).toInt().coerceIn(0, 100)))
            }
        }
        rv.setOnClickFillInIntent(R.id.habits_item_root, rowFillIn())
        return rv
    }

    private fun dueItem(row: WidgetDueRules.DueRow, link: String) = AgendaItem.Goal(
        title = row.title.ifEmpty { context.getString(R.string.widget_untitled) },
        progressPct = row.progressPct ?: 0,
        totalTasks = row.totalTasks,
        completedTasks = row.completedTasks,
        link = link,
        measured = row.progressPct != null,
    )

    private fun buildGoalView(item: AgendaItem.Goal): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_goal)
        rv.setTextViewText(R.id.tv_goal_title, item.title)

        // Show the colour-appropriate progress bar; GONE the other two
        val (visRed, visAmber, visGreen) = when {
            item.progressPct >= 80 -> Triple(View.GONE,    View.GONE,    View.VISIBLE)
            item.progressPct >= 40 -> Triple(View.GONE,    View.VISIBLE, View.GONE)
            else                   -> Triple(View.VISIBLE, View.GONE,    View.GONE)
        }
        // A project with nothing to measure draws no bar (#2160).
        rv.setViewVisibility(R.id.pb_goal_progress_red,   if (item.measured) visRed else View.GONE)
        rv.setViewVisibility(R.id.pb_goal_progress_amber, if (item.measured) visAmber else View.GONE)
        rv.setViewVisibility(R.id.pb_goal_progress_green, if (item.measured) visGreen else View.GONE)
        val activeBarId = when {
            item.progressPct >= 80 -> R.id.pb_goal_progress_green
            item.progressPct >= 40 -> R.id.pb_goal_progress_amber
            else                   -> R.id.pb_goal_progress_red
        }
        rv.setProgressBar(activeBarId, 100, item.progressPct, false)

        val statsStr = when {
            !item.measured && item.totalTasks > 0 -> "${item.completedTasks}/${item.totalTasks}"
            !item.measured -> ""
            item.totalTasks > 0 ->
                context.getString(R.string.widget_goal_stats, item.progressPct, item.completedTasks, item.totalTasks)
            else -> "${item.progressPct}%"
        }
        rv.setTextViewText(R.id.tv_goal_stats, statsStr)
        rv.boostTextSizeForOneUi(R.id.tv_goal_title, 13f)
        rv.boostTextSizeForOneUi(R.id.tv_goal_badge, 11f)
        rv.boostTextSizeForOneUi(R.id.tv_goal_stats, 11f)
        rv.setOnClickFillInIntent(R.id.goal_item_root, rowFillIn(item.link))
        return rv
    }

    private fun buildHyperGLANCEView(item: AgendaItem.HyperGLANCE): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_hyperglance)
        rv.setTextViewText(R.id.tv_hg_title, item.title)
        val color = safeParseColor(item.colorHex, "#4f46e5")
        rv.setInt(R.id.hg_color_bar, "setBackgroundColor", color)

        // Time range
        if (item.startTime.isNotEmpty() && item.duration > 0) {
            try {
                val parts = item.startTime.split(":").map { it.toInt() }
                val startMin = parts[0] * 60 + (parts.getOrNull(1) ?: 0)
                val endMin = startMin + item.duration
                val s = LocalTime.of(parts[0], parts.getOrNull(1) ?: 0)
                val e = LocalTime.of(endMin / 60 % 24, endMin % 60)
                rv.setTextViewText(R.id.tv_hg_time, WidgetTimeRange.format(s, e, use24Hour))
                rv.setViewVisibility(R.id.tv_hg_time, View.VISIBLE)
            } catch (_: Throwable) {
                rv.setViewVisibility(R.id.tv_hg_time, View.GONE)
            }
        } else {
            rv.setViewVisibility(R.id.tv_hg_time, View.GONE)
        }

        // Overdue badge
        rv.setViewVisibility(R.id.tv_hg_badge, if (item.isOverdue) View.VISIBLE else View.GONE)

        rv.boostTextSizeForOneUi(R.id.tv_hg_title, 13f)
        rv.boostTextSizeForOneUi(R.id.tv_hg_time, 11f)
        rv.boostTextSizeForOneUi(R.id.tv_hg_badge, 11f)
        rv.setOnClickFillInIntent(R.id.hg_item_root, rowFillIn(item.link))
        return rv
    }

    private fun buildSectionView(item: AgendaItem.Section): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_section)
        rv.setTextViewText(R.id.tv_section_label, localizedSection(item.label))
        val labelColor = if (item.isOverdue) R.color.widget_overdue_text else R.color.widget_section_text
        rv.setThemedTextColor(context, R.id.tv_section_label, labelColor)
        rv.boostTextSizeForOneUi(R.id.tv_section_label, 11f)
        rv.setOnClickFillInIntent(R.id.section_item_root, rowFillIn())
        return rv
    }

    private fun buildTaskView(item: AgendaItem.Task): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_task)
        // A done item (month + agenda widget, another day): struck through,
        // badged DONE — the Project widget's word for it — and dimmed. A
        // skipped event the same, badged SKIPPED (a row cannot hatch), and a
        // missed task badged MISSED. Alpha
        // is set on every row, so a recycled row never keeps a dimmed state.
        rv.setTextViewText(R.id.tv_task_title, if (item.completed || item.skipped) {
            android.text.SpannableString(item.title).apply {
                setSpan(android.text.style.StrikethroughSpan(), 0, length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        } else item.title)
        rv.setFloat(R.id.task_item_root, "setAlpha", if (item.completed || item.skipped) COMPLETED_ROW_ALPHA else 1f)
        val color = safeParseColor(item.colorHex, "#3b82f6")

        // Show the tall bar (44dp) for 3-line rows that include a project chip,
        // and the short bar (28dp) for standard 2-line rows. Both are TextViews
        // so RemoteViews can inflate them — base <View> is not in the supported subset.
        if (item.projectName.isNotEmpty()) {
            rv.setViewVisibility(R.id.task_color_bar, View.GONE)
            rv.setViewVisibility(R.id.task_color_bar_tall, View.VISIBLE)
            rv.setInt(R.id.task_color_bar_tall, "setBackgroundColor", color)
        } else {
            rv.setViewVisibility(R.id.task_color_bar, View.VISIBLE)
            rv.setViewVisibility(R.id.task_color_bar_tall, View.GONE)
            rv.setInt(R.id.task_color_bar, "setBackgroundColor", color)
        }

        // Indent frame-nested tasks and give them the same gray background as the frame header
        val startPad = if (item.indent) dpToPx(14) else 0
        rv.setViewPadding(R.id.task_item_root, startPad, dpToPx(4), 0, dpToPx(4))
        if (item.indent) {
            rv.setThemedBackgroundColor(context, R.id.task_item_root, R.color.widget_frame_bg)
        } else {
            rv.setInt(R.id.task_item_root, "setBackgroundColor", android.graphics.Color.TRANSPARENT)
        }

        // Badge
        val badge = if (item.missed) "MISSED" else if (item.skipped) "SKIPPED" else if (item.completed) "DONE" else item.badge
        if (badge.isNotEmpty()) {
            rv.setTextViewText(R.id.tv_task_badge, localizedBadge(badge))
            rv.setViewVisibility(R.id.tv_task_badge, View.VISIBLE)
            val badgeColor = when (badge) {
                "OVERDUE" -> R.color.widget_overdue_text
                "DUE TODAY" -> R.color.widget_deadline_text
                "IN PROGRESS" -> R.color.widget_in_progress_text
                else -> R.color.widget_text_secondary
            }
            rv.setThemedTextColor(context, R.id.tv_task_badge, badgeColor)
        } else {
            rv.setViewVisibility(R.id.tv_task_badge, View.GONE)
        }

        // Project chip — shown as a styled pill when task belongs to a project
        if (item.projectName.isNotEmpty()) {
            rv.setTextViewText(R.id.tv_task_project, item.projectName)
            rv.setViewVisibility(R.id.tv_task_project, View.VISIBLE)
        } else {
            rv.setViewVisibility(R.id.tv_task_project, View.GONE)
        }

        // Time line
        if (item.timeStr.isNotEmpty()) {
            rv.setTextViewText(R.id.tv_task_time, item.timeStr)
            rv.setViewVisibility(R.id.tv_task_time, View.VISIBLE)
        } else {
            rv.setViewVisibility(R.id.tv_task_time, View.GONE)
        }

        rv.boostTextSizeForOneUi(R.id.tv_task_title, 13f)
        rv.boostTextSizeForOneUi(R.id.tv_task_badge, 11f)
        rv.boostTextSizeForOneUi(R.id.tv_task_project, 10f)
        rv.boostTextSizeForOneUi(R.id.tv_task_time, 12f)
        rv.setOnClickFillInIntent(R.id.task_item_root, rowFillIn(item.link))
        return rv
    }

    private fun buildFrameHeaderView(item: AgendaItem.FrameHeader): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_frame_header)
        rv.setTextViewText(R.id.tv_frame_name, item.name)
        val color = safeParseColor(item.colorHex, "#3b82f6")
        rv.setInt(R.id.frame_color_bar, "setBackgroundColor", color)

        // Format times
        val timeRange = buildFrameTimeRange(item.start, item.end)
        rv.setTextViewText(R.id.tv_frame_times, timeRange)

        // Available time, or that there is none to have
        if (item.busy) {
            rv.setTextViewText(R.id.tv_frame_avail, context.getString(R.string.widget_frame_busy))
            rv.setViewVisibility(R.id.tv_frame_avail, View.VISIBLE)
        } else if (item.availableMinutes > 0) {
            val avail = formatMinutes(item.availableMinutes)
            rv.setTextViewText(R.id.tv_frame_avail, context.getString(R.string.widget_free, avail))
            rv.setViewVisibility(R.id.tv_frame_avail, View.VISIBLE)
        } else {
            rv.setViewVisibility(R.id.tv_frame_avail, View.GONE)
        }
        rv.boostTextSizeForOneUi(R.id.tv_frame_name, 12f)
        rv.boostTextSizeForOneUi(R.id.tv_frame_times, 11f)
        rv.boostTextSizeForOneUi(R.id.tv_frame_avail, 11f)
        rv.setOnClickFillInIntent(R.id.frame_header_item_root, rowFillIn())
        return rv
    }

    private fun buildRoutineGroupView(item: AgendaItem.RoutineGroup): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_routine)
        rv.setTextViewText(R.id.tv_routine_name, item.names.joinToString("  ·  "))
        rv.boostTextSizeForOneUi(R.id.tv_routine_name, 12f)
        rv.setOnClickFillInIntent(R.id.routine_item_root, rowFillIn())
        return rv
    }

    private fun buildGlanceAheadView(item: AgendaItem.GlanceAhead): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_glanceahead)

        // Header: "GLANCEahead — Monday"
        rv.setTextViewText(R.id.tv_glanceahead_header, context.getString(R.string.widget_glanceahead_header, item.dayLabel))

        if (item.isEmpty) {
            rv.setViewVisibility(R.id.tv_glanceahead_empty, View.VISIBLE)
            rv.setViewVisibility(R.id.tv_glanceahead_start, View.GONE)
            rv.setViewVisibility(R.id.tv_glanceahead_counts, View.GONE)
            rv.setViewVisibility(R.id.tv_glanceahead_committed, View.GONE)
        } else {
            rv.setViewVisibility(R.id.tv_glanceahead_empty, View.GONE)

            if (item.startTimeStr.isNotEmpty()) {
                rv.setTextViewText(R.id.tv_glanceahead_start, item.startTimeStr)
                rv.setViewVisibility(R.id.tv_glanceahead_start, View.VISIBLE)
            } else {
                rv.setViewVisibility(R.id.tv_glanceahead_start, View.GONE)
            }

            if (item.countsStr.isNotEmpty()) {
                rv.setTextViewText(R.id.tv_glanceahead_counts, item.countsStr)
                rv.setViewVisibility(R.id.tv_glanceahead_counts, View.VISIBLE)
            } else {
                rv.setViewVisibility(R.id.tv_glanceahead_counts, View.GONE)
            }

            if (item.committedStr.isNotEmpty()) {
                rv.setTextViewText(R.id.tv_glanceahead_committed, item.committedStr)
                rv.setViewVisibility(R.id.tv_glanceahead_committed, View.VISIBLE)
            } else {
                rv.setViewVisibility(R.id.tv_glanceahead_committed, View.GONE)
            }
        }

        rv.boostTextSizeForOneUi(R.id.tv_glanceahead_header, 11f)
        rv.boostTextSizeForOneUi(R.id.tv_glanceahead_start, 13f)
        rv.boostTextSizeForOneUi(R.id.tv_glanceahead_counts, 13f)
        rv.boostTextSizeForOneUi(R.id.tv_glanceahead_committed, 11f)
        rv.setOnClickFillInIntent(R.id.glanceahead_item_root, rowFillIn())
        return rv
    }

    private fun buildNoteView(item: AgendaItem.Note): RemoteViews {
        val rv = RemoteViews(context.packageName, R.layout.widget_item_section)
        rv.setTextViewText(R.id.tv_section_label, item.text)
        rv.setThemedTextColor(context, R.id.tv_section_label, R.color.widget_section_text)
        rv.boostTextSizeForOneUi(R.id.tv_section_label, 11f)
        rv.setOnClickFillInIntent(R.id.section_item_root, rowFillIn())
        return rv
    }

    private fun buildEmptyView(): RemoteViews {
        // Reuse the section layout to show an "all caught up" message — or, on a
        // stale snapshot, no claim at all: "all caught up" is about today, and
        // the snapshot is not.
        val rv = RemoteViews(context.packageName, R.layout.widget_item_section)
        val label = if (snapshotIsToday) R.string.widget_all_caught_up else R.string.widget_outdated
        rv.setTextViewText(R.id.tv_section_label, context.getString(label))
        rv.setOnClickFillInIntent(R.id.section_item_root, rowFillIn())
        return rv
    }

    // ── Habit ring bitmap drawing ─────────────────────────────────────────────

    /**
     * Draws a circular progress ring for a habit using [Canvas].
     *
     * RemoteViews cannot host custom views, so we bake the ring into a [Bitmap]
     * and set it on the slot's [android.widget.ImageView] via setImageViewBitmap.
     *
     * The bitmap carries no theme: it is baked when the list is built and would
     * keep the old theme after a light/dark switch (until the next redraw). So
     * the track is a translucent neutral grey that reads on either ground, and
     * the completed check is drawn in the ring's colour (the ring's middle is
     * transparent, and a white check vanished on a light widget).
     *
     * @param habit  the habit data (progress 0.0–1.0, ring colour hex, completion)
     */
    private fun drawHabitRing(habit: HabitData): Bitmap {
        val size = 80 // pixels — scaled to 36dp in the layout via scaleType=fitCenter
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val stroke = size * 0.13f
        val cx = size / 2f
        val cy = size / 2f
        val r = (size - stroke) / 2f
        val oval = RectF(stroke / 2, stroke / 2, size - stroke / 2, size - stroke / 2)

        // Track (background ring)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = stroke
        paint.color = Color.argb(90, 128, 128, 128)
        canvas.drawCircle(cx, cy, r, paint)

        // Progress arc
        val ringColor = safeParseColor(habit.ringColorHex, "#3b82f6")
        paint.color = ringColor
        paint.strokeCap = Paint.Cap.ROUND
        if (habit.isComplete) {
            // Full ring for completed habits
            canvas.drawCircle(cx, cy, r, paint)
        } else if (habit.progress > 0f) {
            canvas.drawArc(oval, -90f, 360f * habit.progress, false, paint)
        }

        // Check mark in centre for completed habits
        if (habit.isComplete) {
            paint.color = ringColor
            paint.strokeWidth = stroke * 0.7f
            paint.style = Paint.Style.STROKE
            paint.strokeCap = Paint.Cap.ROUND
            paint.strokeJoin = Paint.Join.ROUND
            val checkPath = android.graphics.Path()
            checkPath.moveTo(cx - size * 0.15f, cy)
            checkPath.lineTo(cx - size * 0.02f, cy + size * 0.13f)
            checkPath.lineTo(cx + size * 0.17f, cy - size * 0.12f)
            canvas.drawPath(checkPath, paint)
        }

        return bmp
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    /**
     * One UI's launcher applies its own font scaling to widget RemoteViews, making text render
     * smaller than the declared sp value. Detect One UI specifically (not just Samsung hardware)
     * so third-party launchers on Samsung devices are unaffected.
     */
    private val isOneUiLauncher: Boolean by lazy {
        val intent = android.content.Intent(android.content.Intent.ACTION_MAIN)
            .addCategory(android.content.Intent.CATEGORY_HOME)
        val info = context.packageManager.resolveActivity(intent, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)
        info?.activityInfo?.packageName == "com.sec.android.app.launcher"
    }

    private fun RemoteViews.boostTextSizeForOneUi(viewId: Int, baseSp: Float) {
        if (isOneUiLauncher) setTextViewTextSize(viewId, TypedValue.COMPLEX_UNIT_SP, baseSp + 2f)
    }

    // The agenda model carries the English constants ("OVERDUE", …) because
    // logic — the badge color switch, isOverdue flags — keys on them. Only the
    // rendered text is localized, here at the last moment.
    private fun localizedSection(label: String): String = when (label) {
        "GOALS" -> context.getString(R.string.section_goals)
        "PROJECTS" -> context.getString(R.string.section_projects)
        "OVERDUE" -> context.getString(R.string.section_overdue)
        "ALL DAY" -> context.getString(R.string.section_all_day)
        "SCHEDULED" -> context.getString(R.string.section_scheduled)
        "ROUTINES" -> context.getString(R.string.section_routines)
        "REPEATING PROJECTS" -> context.getString(R.string.section_repeating_projects)
        else -> label
    }

    private fun localizedBadge(badge: String): String = when (badge) {
        "OVERDUE" -> context.getString(R.string.badge_overdue)
        "DUE TODAY" -> context.getString(R.string.badge_due_today)
        "IN PROGRESS" -> context.getString(R.string.badge_in_progress)
        "ALL DAY" -> context.getString(R.string.section_all_day)
        "DUE" -> context.getString(R.string.badge_due)
        "MISSED" -> context.getString(R.string.badge_missed)
        "SKIPPED" -> context.getString(R.string.badge_skipped)
        "DONE" -> context.getString(R.string.badge_done)
        else -> badge
    }

    private fun safeParseColor(hex: String, fallback: String): Int = try {
        Color.parseColor(if (hex.startsWith("#")) hex else "#$hex")
    } catch (_: Throwable) {
        Color.parseColor(fallback)
    }

    private fun dpToPx(dp: Int): Int =
        (dp * context.resources.displayMetrics.density).toInt()

    private fun formatMinutes(minutes: Int): String {
        val h = minutes / 60
        val m = minutes % 60
        return when {
            h > 0 && m > 0 -> context.getString(R.string.widget_duration_hours_minutes, h, m)
            h > 0 -> context.getString(R.string.widget_duration_hours, h)
            else -> context.getString(R.string.widget_duration_minutes, m)
        }
    }

    private fun formatHhMm(hhmm: String): String = try {
        val parts = hhmm.split(":").map { it.toInt() }
        val t = LocalTime.of(parts[0], parts.getOrNull(1) ?: 0)
        t.format(TWELVE_HR)
    } catch (_: Throwable) { hhmm }

    private fun buildFrameTimeRange(start: String, end: String): String {
        if (start.isEmpty() || end.isEmpty()) return ""
        return try {
            val s = parseHhMm(start)
            val e = parseHhMm(end)
            WidgetTimeRange.format(s, e, use24Hour)
        } catch (_: Throwable) { "$start – $end" }
    }

    private fun parseHhMm(hhmm: String): LocalTime {
        val parts = hhmm.split(":").map { it.toInt() }
        return LocalTime.of(parts[0], parts.getOrNull(1) ?: 0)
    }
}
