package com.dayglance.app.bridge

import org.json.JSONObject

/**
 * The parts of [GeminiNanoBridge] that need no model and no WebView: what a
 * message from the page may hold, and the shapes the page is answered with
 * (docs/gemini-nano.md). Kept apart so the JVM unit tests can hold them.
 */
internal object GeminiNanoProtocol {
    private val CALLBACK_ID = Regex("[a-z0-9_]{1,40}")

    /** The window function every answer is delivered through. */
    const val DISPATCH = "__dgGeminiNanoDispatch"

    /** The window function download progress is delivered through. */
    const val EVENT = "__dgGeminiNanoEvent"

    // The model's documented output ceiling. A page asking for more is asking
    // for something no device gives.
    private const val MAX_OUTPUT_TOKENS = 4096

    /** An id is interpolated into an evaluated script: only this shape is used. */
    fun validCallbackId(id: String?): Boolean = id != null && CALLBACK_ID.matches(id)

    /** The message as an object, or null when it is not one. */
    fun parse(messageJson: String?): JSONObject? =
        try { if (messageJson.isNullOrEmpty()) null else JSONObject(messageJson) } catch (_: Exception) { null }

    /** The op the message names, or an empty string. */
    fun op(message: JSONObject?): String = message?.optString("op", "") ?: ""

    /**
     * The answer's token ceiling the page asked for: a whole number between 1
     * and the model's own ceiling, or null to leave the model's default.
     */
    fun maxOutputTokens(message: JSONObject): Int? {
        if (!message.has("maxOutputTokens") || message.isNull("maxOutputTokens")) return null
        val asked = message.optInt("maxOutputTokens", 0)
        return if (asked in 1..MAX_OUTPUT_TOKENS) asked else null
    }

    /** `{ ok: true }` */
    fun ok(): JSONObject = JSONObject().put("ok", true)

    /**
     * `{ error: { case, code?, message?, retryDelayMs? } }`. [case] is the
     * library's own name for what went wrong (or the exception's class): what
     * it means is decided on the page, where it is tested.
     */
    fun error(case: String, code: Int? = null, message: String? = null, retryDelayMs: Long? = null): JSONObject {
        val error = JSONObject().put("case", case)
        if (code != null) error.put("code", code)
        if (!message.isNullOrBlank()) error.put("message", message)
        if (retryDelayMs != null && retryDelayMs > 0) error.put("retryDelayMs", retryDelayMs)
        return JSONObject().put("error", error)
    }

    /**
     * The script that hands [reply] to the page. The reply is built with
     * org.json, so its text is JSON; it is passed as a string literal
     * (JSONObject.quote) and parsed on the page, never evaluated as code.
     */
    fun dispatchScript(callbackId: String, reply: JSONObject): String =
        "window.$DISPATCH && window.$DISPATCH('$callbackId',${JSONObject.quote(reply.toString())})"

    /** The script that reports download progress, as a string literal like the above. */
    fun eventScript(event: JSONObject): String =
        "window.$EVENT && window.$EVENT(${JSONObject.quote(event.toString())})"
}
