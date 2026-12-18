package com.dayglance.app.widget

import org.json.JSONObject

/**
 * The day widget's "Repeating projects" section: GLANCE's list
 * (src/components/GlanceRepeatingProjects.jsx), one row per project whose
 * all-day series the agenda leaves out that day (drawn as one chip a day, or
 * not on the calendar), with what is done. The rows come built and counted
 * from the app (`repeatingProjects`, utils/widgetGoalsProjects.js), on the
 * pushed day and on each projected one; this decides only what is drawn.
 *
 * As GLANCE reads it: a project done for the day leaves, and once every
 * project is done one quiet line stays. A day with none draws nothing. Pure,
 * so the JVM tests hold it to the payload the JS side builds
 * (dayglance-ios/TestFixtures/widgetSnapshot.live.json).
 */
object WidgetRepeatingRules {

    data class Row(
        val id: String,
        val title: String,
        val colorHex: String,
        val done: Int,
        val total: Int,
    )

    /** What the section draws: the projects still to do, or [allDone] when none is left. */
    data class Section(val rows: List<Row>, val allDone: Boolean)

    /** The section for a day's fields, or null when the day has no such project. */
    fun section(fields: JSONObject): Section? {
        val array = fields.optJSONArray("repeatingProjects") ?: return null
        val all = (0 until array.length()).mapNotNull { i ->
            val o = array.optJSONObject(i) ?: return@mapNotNull null
            val total = o.optInt("total", 0)
            if (total <= 0) return@mapNotNull null
            Row(
                id = o.optString("id", ""),
                title = o.optString("title", ""),
                colorHex = o.optString("colorHex", "#3b82f6"),
                done = o.optInt("done", 0).coerceIn(0, total),
                total = total,
            )
        }
        if (all.isEmpty()) return null
        val left = all.filter { it.done < it.total }
        return Section(left, allDone = left.isEmpty())
    }
}
