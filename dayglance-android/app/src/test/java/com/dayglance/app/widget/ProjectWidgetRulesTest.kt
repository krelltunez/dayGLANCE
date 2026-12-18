package com.dayglance.app.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

/**
 * The Project widget as the project card draws it, held to the payload the
 * JS side builds (dayglance-ios/TestFixtures/widgetSnapshot.live.json: Daily
 * Habits, three daily series and no one-off task, one series done on the
 * pushed day).
 */
class ProjectWidgetRulesTest {

    private fun fixture(): JSONObject = JSONObject(
        ProjectWidgetRulesTest::class.java.getResourceAsStream("/widgetSnapshot.live.json")!!
            .bufferedReader().use { it.readText() },
    )

    private fun project(root: JSONObject, id: String): JSONObject {
        val all = root.getJSONArray("allProjects")
        return (0 until all.length()).map { all.getJSONObject(it) }.first { it.optString("id") == id }
    }

    @Test
    fun `a project of series alone has no main bar and no 0 of 0`() {
        val habits = project(fixture(), "habits")
        assertFalse(ProjectWidgetRules.showsMainBar(habits))
        assertEquals("", ProjectWidgetRules.stats(habits))
        assertFalse(ProjectWidgetRules.showsProgressRow(habits))
    }

    @Test
    fun `the pushed day carries the Today bar and the day's rows, open ones first`() {
        val root = fixture()
        val today = ProjectWidgetRules.today(root, "habits")!!
        assertEquals(1, today.done)
        assertEquals(3, today.total)
        assertEquals(33, today.progressPct)
        val rows = ProjectWidgetRules.rows(project(root, "habits"), today)
        assertEquals(listOf("Vitamins", "Journal", "Stretch"), rows.map { it.title })
        assertEquals(listOf(false, false, true), rows.map { it.completed })
        assertEquals(3, ProjectWidgetRules.rowCount(project(root, "habits"), today))
    }

    @Test
    fun `a projected day has its own Today, nothing done yet`() {
        val day = fixture().getJSONArray("days").getJSONObject(0)
        val today = ProjectWidgetRules.today(day, "habits")!!
        assertEquals(0, today.done)
        assertEquals(3, today.total)
    }

    @Test
    fun `a day with no repeating work, or a payload from before the field, has no Today`() {
        assertNull(ProjectWidgetRules.today(JSONObject("{}"), "habits"))
        assertNull(ProjectWidgetRules.today(null, "habits"))
        assertNull(ProjectWidgetRules.today(fixture(), "nope"))
    }

    @Test
    fun `a project with tasks keeps its bar and count, and an older payload reads as before`() {
        val measured = JSONObject("""{"measured":true,"progressPct":60,"totalTasks":5,"completedTasks":3}""")
        assertTrue(ProjectWidgetRules.showsMainBar(measured))
        assertEquals("3/5  ·  60%", ProjectWidgetRules.stats(measured))
        val older = JSONObject("""{"progressPct":0,"totalTasks":0,"completedTasks":0}""")
        assertTrue(ProjectWidgetRules.showsMainBar(older))
        assertEquals("0%", ProjectWidgetRules.stats(older))
        // An empty project with no series: the card's "0/0 tasks", no bar.
        val empty = JSONObject("""{"measured":false,"hasSeries":false,"totalTasks":0,"completedTasks":0}""")
        assertEquals("0/0", ProjectWidgetRules.stats(empty))
        assertTrue(ProjectWidgetRules.showsProgressRow(empty))
    }
}
