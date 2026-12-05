package com.dayglance.app.data

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class ShareTextTest {

    private fun textOf(json: String): String = JSONObject(json).getString("text")

    @Test
    fun `a page title and its address are joined`() {
        assertEquals("Kitchen ideas https://example.org/k", ShareText.combine("Kitchen ideas", "https://example.org/k"))
    }

    @Test
    fun `a text that already begins with the subject is left alone`() {
        assertEquals("Headline\n\nhttps://example.org", ShareText.combine("Headline", "Headline\n\nhttps://example.org"))
    }

    @Test
    fun `no subject, or a blank one, is just the text`() {
        assertEquals("Buy milk", ShareText.combine(null, "Buy milk"))
        assertEquals("Buy milk", ShareText.combine("  ", "Buy milk"))
    }

    // The 500-character cut is the web layer's now: a long share is what
    // Brain Dump is for, and it needs all of it.
    @Test
    fun `a long text is kept whole`() {
        val long = "word ".repeat(4000)
        assertEquals(long.trim(), ShareText.combine("Notes", long).removePrefix("Notes ").trim())
        assertEquals(long, textOf(ShareText.pendingActionJson(long)))
    }

    // A line break used to make invalid JSON, and the share was lost.
    @Test
    fun `a text of several lines survives the trip as JSON`() {
        val text = "Get three quotes by Friday\nBook the electrician\r\n\tindented"
        val json = ShareText.pendingActionJson(text)
        assertEquals("share", JSONObject(json).getString("action"))
        assertEquals(text, textOf(json))
        // One line of JSON: no raw control character in it.
        assertEquals(false, json.any { it == '\n' || it == '\r' || it == '\t' })
    }

    @Test
    fun `quotes, backslashes and other scripts survive too`() {
        for (text in listOf("He said \"go\"", "C:\\Users\\me", "会議 — café 👍", "</script>", "\u0000\u001f")) {
            assertEquals(text, textOf(ShareText.pendingActionJson(text)))
        }
    }
}
