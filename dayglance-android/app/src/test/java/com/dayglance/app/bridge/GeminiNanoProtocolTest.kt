package com.dayglance.app.bridge

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GeminiNanoProtocolTest {
    @Test
    fun acceptsTheIdsThePageMakes() {
        assertTrue(GeminiNanoProtocol.validCallbackId("gn_1"))
        assertTrue(GeminiNanoProtocol.validCallbackId("gn_lx2k9a_123456789"))
    }

    @Test
    fun refusesAnythingThatCouldBreakOutOfTheScript() {
        assertFalse(GeminiNanoProtocol.validCallbackId(null))
        assertFalse(GeminiNanoProtocol.validCallbackId(""))
        assertFalse(GeminiNanoProtocol.validCallbackId("a');alert(1);('"))
        assertFalse(GeminiNanoProtocol.validCallbackId("GN_1"))
        assertFalse(GeminiNanoProtocol.validCallbackId("a".repeat(41)))
    }

    @Test
    fun readsAMessageOrNothing() {
        assertEquals("status", GeminiNanoProtocol.op(GeminiNanoProtocol.parse("""{"op":"status"}""")))
        assertEquals("", GeminiNanoProtocol.op(GeminiNanoProtocol.parse("""{"text":"hello"}""")))
        for (bad in listOf(null, "", "not json", "[1,2]", "7")) {
            assertNull(bad, GeminiNanoProtocol.parse(bad))
            assertEquals("", GeminiNanoProtocol.op(GeminiNanoProtocol.parse(bad)))
        }
    }

    @Test
    fun takesAnOutputCeilingOnlyInsideTheModelsOwn() {
        fun asked(json: String) = GeminiNanoProtocol.maxOutputTokens(JSONObject(json))
        assertEquals(1024, asked("""{"maxOutputTokens":1024}"""))
        assertEquals(4096, asked("""{"maxOutputTokens":4096}"""))
        assertNull(asked("""{}"""))
        assertNull(asked("""{"maxOutputTokens":null}"""))
        assertNull(asked("""{"maxOutputTokens":0}"""))
        assertNull(asked("""{"maxOutputTokens":-5}"""))
        assertNull(asked("""{"maxOutputTokens":100000}"""))
        assertNull(asked("""{"maxOutputTokens":"many"}"""))
    }

    @Test
    fun reportsAnErrorByTheLibrarysOwnName() {
        val full = GeminiNanoProtocol.error("BUSY", 9, "AICore is busy", 1500).getJSONObject("error")
        assertEquals("BUSY", full.getString("case"))
        assertEquals(9, full.getInt("code"))
        assertEquals("AICore is busy", full.getString("message"))
        assertEquals(1500L, full.getLong("retryDelayMs"))

        val bare = GeminiNanoProtocol.error("CANCELLED", message = "  ", retryDelayMs = 0).getJSONObject("error")
        assertEquals("CANCELLED", bare.getString("case"))
        assertFalse(bare.has("code"))
        assertFalse(bare.has("message"))
        assertFalse(bare.has("retryDelayMs"))
    }

    // The reply travels as a string literal the page parses. Whatever the
    // model wrote, the script calls the dispatcher and does nothing else.
    @Test
    fun handsTheReplyOverAsTextNeverAsCode() {
        val hostile = "\"');alert(1);//</script>\n "
        val script = GeminiNanoProtocol.dispatchScript("gn_7", JSONObject().put("text", hostile))
        val prefix = "window.__dgGeminiNanoDispatch && window.__dgGeminiNanoDispatch('gn_7',"
        assertTrue(script, script.startsWith(prefix))
        assertTrue(script, script.endsWith(")"))
        val literal = script.substring(prefix.length, script.length - 1)
        // One JSON string literal, start to end: read it back as the page would.
        val text = org.json.JSONTokener(literal).nextValue() as String
        assertEquals(hostile, JSONObject(text).getString("text"))
        // No raw quote, line break or closing tag survives outside the escapes.
        assertFalse(literal.substring(1, literal.length - 1).contains(Regex("(?<!\\\\)\"")))
        assertFalse(literal.contains("\n"))
        assertFalse(literal.contains("</script>"))
    }

    @Test
    fun reportsProgressTheSameWay() {
        val script = GeminiNanoProtocol.eventScript(JSONObject().put("type", "download").put("done", 5L).put("total", 10L))
        assertTrue(script.startsWith("window.__dgGeminiNanoEvent && window.__dgGeminiNanoEvent(\""))
        assertTrue(script.endsWith("\")"))
    }
}
