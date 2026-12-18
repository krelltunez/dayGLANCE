package com.dayglance.app.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.json.JSONObject

/**
 * The day widget's "Repeating projects" section, held to the payload the JS
 * side builds (dayglance-ios/TestFixtures/widgetSnapshot.live.json: Daily
 * Habits 1/3 and Herbs 2/2 on the pushed day, both at nothing done on each
 * projected day).
 */
class WidgetRepeatingRulesTest {

    private fun fixture(): JSONObject = JSONObject(
        WidgetRepeatingRulesTest::class.java.getResourceAsStream("/widgetSnapshot.live.json")!!
            .bufferedReader().use { it.readText() },
    )

    @Test
    fun `a project done for the day leaves, as in GLANCE`() {
        val section = WidgetRepeatingRules.section(fixture())!!
        assertEquals(
            listOf(WidgetRepeatingRules.Row("habits", "Daily Habits", "#14b8a6", 1, 3)),
            section.rows,
        )
        assertEquals(false, section.allDone)
    }

    @Test
    fun `a projected day lists its own rows, by title`() {
        val day = fixture().getJSONArray("days").getJSONObject(0)
        val section = WidgetRepeatingRules.section(day)!!
        assertEquals(listOf("Daily Habits" to 0, "Herbs" to 0), section.rows.map { it.title to it.done })
    }

    @Test
    fun `once every project is done, one quiet line stays`() {
        val fields = JSONObject("""{"repeatingProjects":[{"id":"h","title":"Herbs","colorHex":"#22c55e","done":2,"total":2}]}""")
        val section = WidgetRepeatingRules.section(fields)!!
        assertEquals(emptyList<WidgetRepeatingRules.Row>(), section.rows)
        assertEquals(true, section.allDone)
    }

    @Test
    fun `a day with none, or a payload from before the field, draws nothing`() {
        assertNull(WidgetRepeatingRules.section(JSONObject("""{"repeatingProjects":[]}""")))
        assertNull(WidgetRepeatingRules.section(JSONObject("{}")))
        // A row with nothing to count is no row.
        assertNull(WidgetRepeatingRules.section(JSONObject("""{"repeatingProjects":[{"id":"x","done":0,"total":0}]}""")))
    }
}
