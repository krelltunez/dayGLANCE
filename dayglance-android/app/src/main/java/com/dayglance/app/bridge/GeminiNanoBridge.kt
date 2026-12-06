package com.dayglance.app.bridge

import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Candidate
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * Gemini Nano as an AI provider (docs/gemini-nano.md): window.DayGlanceGeminiNano.
 *
 * The model belongs to the system (AICore) and runs on the device. This is
 * the one file that calls ML Kit's GenAI Prompt API; the page's side is
 * src/geminiNano.js.
 *
 * JS contract, one entry point:
 *   send(callbackId, messageJson) → void; later
 *     window.__dgGeminiNanoDispatch(callbackId, replyJsonText)
 * with these messages and replies:
 *   { op: "status" }                          → { status, tokenLimit?, model?, sdk } | { error, sdk }
 *   { op: "download" }                        → { ok } | { error }   (when the download ends)
 *   { op: "complete", id, text, maxOutputTokens? } → { text, stopped? } | { error }
 *   { op: "cancel", id }                      → { ok }
 * While a download runs, window.__dgGeminiNanoEvent(jsonText) is called with
 * { type: "download", done, total } about once a second.
 *
 * This side decides nothing. `status` is the library's own name
 * (AVAILABLE, DOWNLOADABLE, DOWNLOADING, UNAVAILABLE), `error.case` is the
 * library's own error name, and what either means for the app is decided on
 * the page. The model allows a call only while the app is the one on screen;
 * every call here starts from a tap, so nothing runs in the background.
 */
class GeminiNanoBridge(private val webView: WebView) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    // Completions that can still be cancelled, by the id the page gave them.
    private val running = ConcurrentHashMap<String, Job>()

    @Volatile
    private var model: GenerativeModel? = null

    @Volatile
    private var downloading: Job? = null

    private fun client(): GenerativeModel =
        model ?: synchronized(this) { model ?: Generation.getClient().also { model = it } }

    @JavascriptInterface
    fun send(callbackId: String?, messageJson: String?) {
        // Interpolated into the evaluated script below: validate before use.
        if (!GeminiNanoProtocol.validCallbackId(callbackId)) return
        val id = callbackId!!
        val message = GeminiNanoProtocol.parse(messageJson)
        when (GeminiNanoProtocol.op(message)) {
            // The system's API level goes with either answer: the page uses it
            // to tell a phone that may yet get the model from one that never will.
            "status" -> answerWith(id, { it.put("sdk", Build.VERSION.SDK_INT) }) { status() }
            "download" -> download(id)
            "complete" -> {
                val key = message!!.optString("id", "")
                val job = answerWith(id) { complete(message) }
                if (key.isNotEmpty()) {
                    running[key] = job
                    job.invokeOnCompletion { running.remove(key, job) }
                }
            }
            "cancel" -> {
                running.remove(message!!.optString("id", ""))?.cancel()
                answer(id, GeminiNanoProtocol.ok())
            }
            else -> answer(id, GeminiNanoProtocol.error("badRequest"))
        }
    }

    /**
     * Runs [block] off the page's thread and answers with what it returns, or
     * with why it could not. [also] adds to either answer.
     */
    private fun answerWith(id: String, also: (JSONObject) -> Unit = {}, block: suspend () -> JSONObject): Job = scope.launch {
        val reply = try {
            block()
        } catch (e: CancellationException) {
            // The page stopped waiting, or the Activity is going away.
            answer(id, GeminiNanoProtocol.error("CANCELLED"))
            throw e
        } catch (e: GenAiException) {
            failure(e)
        } catch (e: Throwable) {
            // No Google Play services, no AICore, a library that will not load:
            // the class name says which, and the page treats all as "not here".
            GeminiNanoProtocol.error(e.javaClass.simpleName, message = e.message)
        }
        also(reply)
        answer(id, reply)
    }

    private suspend fun status(): JSONObject {
        val nano = client()
        val status = nano.checkStatus()
        val reply = JSONObject().put("status", statusName(status))
        if (status == FeatureStatus.AVAILABLE) {
            // Both are extras: a device that will not say is still available.
            try { reply.put("tokenLimit", nano.getTokenLimit()) } catch (e: CancellationException) { throw e } catch (_: Throwable) {}
            try { reply.put("model", nano.getBaseModelName()) } catch (e: CancellationException) { throw e } catch (_: Throwable) {}
        }
        return reply
    }

    /**
     * Asks the system to fetch the model, and answers when that ends. One
     * download at a time: a second request while one runs is answered at once,
     * and the page watches the status instead.
     */
    private fun download(id: String) {
        if (downloading?.isActive == true) {
            answer(id, GeminiNanoProtocol.error("alreadyDownloading"))
            return
        }
        downloading = answerWith(id) {
            var failed: GenAiException? = null
            var total = 0L
            var lastEvent = 0L
            client().download().collect { step ->
                when (step) {
                    is DownloadStatus.DownloadStarted -> total = step.bytesToDownload
                    is DownloadStatus.DownloadProgress -> {
                        val now = System.currentTimeMillis()
                        if (now - lastEvent >= 1000) {
                            lastEvent = now
                            event(JSONObject().put("type", "download").put("done", step.totalBytesDownloaded).put("total", total))
                        }
                    }
                    is DownloadStatus.DownloadFailed -> failed = step.e
                    else -> {}
                }
            }
            val error = failed
            if (error != null) failure(error) else GeminiNanoProtocol.ok()
        }
    }

    private suspend fun complete(message: JSONObject): JSONObject {
        val text = message.optString("text", "")
        val limit = GeminiNanoProtocol.maxOutputTokens(message)
        val request = generateContentRequest(TextPart(text)) {
            if (limit != null) maxOutputTokens = limit
        }
        val candidate = client().generateContent(request).candidates.firstOrNull()
        val reply = JSONObject().put("text", candidate?.text ?: "")
        // The one finish reason the page acts on: the answer ran out of room.
        if (candidate?.finishReason == Candidate.FinishReason.MAX_TOKENS) reply.put("stopped", "MAX_TOKENS")
        return reply
    }

    private fun failure(e: GenAiException): JSONObject {
        val wait = try { e.retryDelay.toMillis() } catch (_: Throwable) { 0L }
        return GeminiNanoProtocol.error(errorName(e.errorCode), e.errorCode, e.message, wait)
    }

    private fun statusName(status: Int): String = when (status) {
        FeatureStatus.AVAILABLE -> "AVAILABLE"
        FeatureStatus.DOWNLOADABLE -> "DOWNLOADABLE"
        FeatureStatus.DOWNLOADING -> "DOWNLOADING"
        FeatureStatus.UNAVAILABLE -> "UNAVAILABLE"
        else -> "STATUS_$status"
    }

    // The library's names for its error codes, as it documents them. A code it
    // adds later is reported by number.
    private fun errorName(code: Int): String = when (code) {
        GenAiException.ErrorCode.BUSY -> "BUSY"
        GenAiException.ErrorCode.REQUEST_TOO_LARGE -> "REQUEST_TOO_LARGE"
        GenAiException.ErrorCode.NOT_AVAILABLE -> "NOT_AVAILABLE"
        GenAiException.ErrorCode.AICORE_INCOMPATIBLE -> "AICORE_INCOMPATIBLE"
        GenAiException.ErrorCode.NEEDS_SYSTEM_UPDATE -> "NEEDS_SYSTEM_UPDATE"
        GenAiException.ErrorCode.NOT_ENOUGH_DISK_SPACE -> "NOT_ENOUGH_DISK_SPACE"
        GenAiException.ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED -> "PER_APP_BATTERY_USE_QUOTA_EXCEEDED"
        GenAiException.ErrorCode.BACKGROUND_USE_BLOCKED -> "BACKGROUND_USE_BLOCKED"
        GenAiException.ErrorCode.REQUEST_PROCESSING_ERROR -> "REQUEST_PROCESSING_ERROR"
        GenAiException.ErrorCode.RESPONSE_PROCESSING_ERROR -> "RESPONSE_PROCESSING_ERROR"
        GenAiException.ErrorCode.RESPONSE_GENERATION_ERROR -> "RESPONSE_GENERATION_ERROR"
        GenAiException.ErrorCode.CANCELLED -> "CANCELLED"
        else -> "CODE_$code"
    }

    private fun answer(callbackId: String, reply: JSONObject) {
        val script = GeminiNanoProtocol.dispatchScript(callbackId, reply)
        webView.post { webView.evaluateJavascript(script, null) }
    }

    private fun event(event: JSONObject) {
        val script = GeminiNanoProtocol.eventScript(event)
        webView.post { webView.evaluateJavascript(script, null) }
    }

    /** From Activity.onDestroy: stop what is running and let go of the model. */
    fun destroy() {
        scope.cancel()
        running.clear()
        try { model?.close() } catch (_: Throwable) {}
        model = null
    }
}
