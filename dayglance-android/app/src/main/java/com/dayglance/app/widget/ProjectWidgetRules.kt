package com.dayglance.app.widget

import org.json.JSONObject

/**
 * What the Project widget draws for a project, as its card in the app draws
 * it (src/components/projects/ProjectCard.jsx), from the payload the JS side
 * builds (utils/widgetGoalsProjects.js):
 *
 *  - the main bar only when the card has one (`measured`: a project whose
 *    only work is its series has nothing to measure, and a series is not in
 *    it, since it never finishes), and no "0/0" above a list of series;
 *  - the card's Today bar, from the day's `projectsToday` (the pushed day's
 *    or a projected day's fields), which starts again each day;
 *  - the rows: the project's tasks, then the day's occurrences of its
 *    series, the open ones first.
 *
 * Pure, so the JVM tests hold it to the live fixture
 * (dayglance-ios/TestFixtures/widgetSnapshot.live.json).
 */
object ProjectWidgetRules {

    data class Row(val title: String, val completed: Boolean)

    data class Today(val done: Int, val total: Int, val progressPct: Int, val rows: List<Row>)

    /** Whether the main bar is drawn. A payload from before the field: yes, as it was. */
    fun showsMainBar(project: JSONObject): Boolean = project.optBoolean("measured", true)

    /**
     * The count beside the main bar: "3/5  ·  60%", "60%" with no tasks to
     * count, the count alone with nothing measured, and nothing at all for a
     * project of series alone (the card leaves its "0/0 tasks" out there).
     */
    fun stats(project: JSONObject): String {
        val total = project.optInt("totalTasks", 0)
        val done = project.optInt("completedTasks", 0)
        if (!showsMainBar(project)) {
            return if (total == 0 && project.optBoolean("hasSeries", false)) "" else "$done/$total"
        }
        val pct = project.optInt("progressPct", 0)
        return if (total > 0) "$done/$total  ·  $pct%" else "$pct%"
    }

    /** Whether the bar-and-count row is drawn at all. */
    fun showsProgressRow(project: JSONObject): Boolean = showsMainBar(project) || stats(project).isNotEmpty()

    /** The project's day in [fields] (a day's fields), or null on a day with no repeating work. */
    fun today(fields: JSONObject?, projectId: String): Today? {
        val array = fields?.optJSONArray("projectsToday") ?: return null
        for (i in 0 until array.length()) {
            val o = array.optJSONObject(i) ?: continue
            if (o.optString("id") != projectId) continue
            val total = o.optInt("total", 0)
            if (total <= 0) return null
            return Today(
                done = o.optInt("done", 0).coerceIn(0, total),
                total = total,
                progressPct = o.optInt("progressPct", 0).coerceIn(0, 100),
                rows = rowsOf(o),
            )
        }
        return null
    }

    /** The rows: the project's tasks and the day's series occurrences, open ones first. */
    fun rows(project: JSONObject, today: Today?): List<Row> {
        val all = rowsOf(project) + (today?.rows ?: emptyList())
        return all.filter { !it.completed } + all.filter { it.completed }
    }

    /** How many rows there are in all, beyond the ones the payload carries. */
    fun rowCount(project: JSONObject, today: Today?): Int =
        maxOf(project.optInt("totalTasks", 0), rowsOf(project).size) + (today?.rows?.size ?: 0)

    private fun rowsOf(o: JSONObject): List<Row> {
        val tasks = o.optJSONArray("tasks") ?: return emptyList()
        return (0 until tasks.length()).mapNotNull { i ->
            val t = tasks.optJSONObject(i) ?: return@mapNotNull null
            Row(t.optString("title", ""), t.optBoolean("completed", false))
        }
    }
}
