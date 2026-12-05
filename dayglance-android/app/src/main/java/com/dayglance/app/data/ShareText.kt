package com.dayglance.app.data

import org.json.JSONObject

/**
 * Text shared to dayGLANCE from another app (ACTION_SEND), on its way to the
 * web layer. Pure, so the two things that went wrong here are tested:
 *
 *  - The pending action was built by hand, escaping quotes and backslashes
 *    only. A share with a line break in it made invalid JSON; the web layer's
 *    parse failed and, the text having been cleared as it was read, the share
 *    was lost without a word. Any share of more than one line.
 *  - The text was cut to 500 characters. The web layer now decides what a
 *    share becomes (a long one opens Brain Dump, src/brainDump/share.js) and
 *    makes that cut itself, on the way to the Add-task form only.
 */
object ShareText {

    /**
     * The subject and the text as one string: a browser shares the page title
     * as the subject and its address as the text. A text that already begins
     * with the subject is left as it is.
     */
    fun combine(subject: String?, text: String): String =
        if (!subject.isNullOrBlank() && !text.startsWith(subject)) "$subject $text".trim() else text

    /** The pending action the web layer reads: `{"action":"share","text":…}`, every character escaped. */
    fun pendingActionJson(text: String): String =
        JSONObject().put("action", "share").put("text", text).toString()
}
