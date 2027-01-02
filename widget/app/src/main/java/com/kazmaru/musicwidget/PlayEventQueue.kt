package com.kazmaru.musicwidget

import android.content.Context
import android.content.SharedPreferences
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.TimeUnit

// ---------------------------------------------------------------------------
// Play-event queue (plays_shadow parallel recording, Android PR-2).
//
// ScrobblerService finalizes one event per listening session detected
// while the settings toggle is ON and puts it here. A single unique
// WorkManager job sends batches of at most 100 to
// POST /api/player/plays-shadow. The server is idempotent on event_id,
// so resending a batch after a network failure is safe: already-stored
// events come back as "duplicate" and leave the queue.
//
// This queue is deliberately separate from RatingQueue: play events are
// high-frequency, batch-sent and never parked for user confirmation,
// while ratings are low-frequency and can park as NEEDS_CONFIRM. Mixing
// them would let one kind of backlog block the other.
//
// Storage: SharedPreferences JSON (no Room, same pattern as ratings).
// The toggle itself lives in the "scrobbler" prefs next to the other
// scrobbler settings and defaults to OFF, so installing this build
// sends nothing until the user turns it on. Turning it OFF also stops
// the worker from draining what is already queued; turning it back ON
// resumes. Eligibility is decided when a session is detected: only
// sessions detected while ON are recorded (no backfill from the
// on-device log), and one that ends after the toggle was turned OFF
// still lands in the queue, to be sent on the next ON.
// ---------------------------------------------------------------------------

data class PlayEvent(
    val eventId: String,
    val startedAt: Long,
    val detectedAt: Long,
    val endedAt: Long,
    val artist: String,
    val title: String,
    val album: String,
    val durationMs: Long,
    val playedMs: Long,
    val maxPositionMs: Long,
    /** "completed" (confirm threshold reached) or "skipped". */
    val status: String,
    val confirmRule: String,
    val playerPackage: String,
    val appVersion: String,
    val queuedAt: Long = System.currentTimeMillis(),
) {
    fun toStorageJson(): JSONObject = JSONObject().apply {
        put("event_id", eventId)
        put("started_at", startedAt)
        put("detected_at", detectedAt)
        put("ended_at", endedAt)
        put("artist", artist)
        put("title", title)
        put("album", album)
        put("duration_ms", durationMs)
        put("played_ms", playedMs)
        put("max_position_ms", maxPositionMs)
        put("status", status)
        put("confirm_rule", confirmRule)
        put("player_package", playerPackage)
        put("app_version", appVersion)
        put("queued_at", queuedAt)
    }

    /** Wire format for POST /api/player/plays-shadow. */
    fun toPayloadJson(): JSONObject = JSONObject().apply {
        put("event_id", eventId)
        put("started_at", isoTime(startedAt))
        put("detected_at", isoTime(detectedAt))
        put("ended_at", isoTime(endedAt))
        put("artist", artist.take(MAX_TEXT_LEN))
        put("title", title.take(MAX_TEXT_LEN))
        if (album.isNotBlank()) put("album", album.take(MAX_TEXT_LEN))
        // The API rejects durations over 2h; omit an implausible value
        // instead of losing the whole event (played_ms is still kept).
        if (durationMs in 1..MAX_DURATION_MS) put("duration_ms", durationMs)
        val playedCap = if (durationMs in 1..MAX_DURATION_MS) {
            durationMs + PLAYED_OVER_MS
        } else {
            MAX_DURATION_MS + PLAYED_OVER_MS
        }
        put("played_ms", playedMs.coerceIn(0, playedCap))
        put("max_position_ms", maxPositionMs.coerceIn(0, playedCap))
        put("status", status)
        if (confirmRule.isNotBlank()) put("confirm_rule", confirmRule.take(MAX_SHORT_TEXT_LEN))
        put("player_package", playerPackage.take(MAX_SHORT_TEXT_LEN))
        put("app_version", appVersion.take(MAX_SHORT_TEXT_LEN))
    }

    companion object {
        const val MAX_TEXT_LEN = 512
        const val MAX_SHORT_TEXT_LEN = 128
        const val MAX_DURATION_MS = 2 * 60 * 60 * 1000L
        const val PLAYED_OVER_MS = 10_000L

        fun fromJson(obj: JSONObject): PlayEvent = PlayEvent(
            eventId = obj.optString("event_id", UUID.randomUUID().toString()),
            startedAt = obj.optLong("started_at", 0),
            detectedAt = obj.optLong("detected_at", 0),
            endedAt = obj.optLong("ended_at", 0),
            artist = obj.optString("artist", ""),
            title = obj.optString("title", ""),
            album = obj.optString("album", ""),
            durationMs = obj.optLong("duration_ms", 0),
            playedMs = obj.optLong("played_ms", 0),
            maxPositionMs = obj.optLong("max_position_ms", 0),
            status = obj.optString("status", "skipped"),
            confirmRule = obj.optString("confirm_rule", ""),
            playerPackage = obj.optString("player_package", "com.spotify.music"),
            appVersion = obj.optString("app_version", ""),
            queuedAt = obj.optLong("queued_at", 0),
        )

        fun isoTime(ms: Long): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US)
                .format(Date(ms))
    }
}

data class PlayQueueStats(
    val pending: Int = 0,
    val dropped: Long = 0,
    val rejected: Long = 0,
    val authError: Boolean = false,
    val lastError: String = "",
    val lastSentAt: Long = 0,
)

object PlayEventQueue {
    private const val PREFS = "plays_shadow_queue"
    private const val KEY_ITEMS = "items"
    private const val KEY_DROPPED = "dropped_count"
    private const val KEY_REJECTED = "rejected_count"
    private const val KEY_AUTH_ERROR = "auth_error"
    private const val KEY_LAST_ERROR = "last_error"
    private const val KEY_LAST_SENT_AT = "last_sent_at"
    private const val KEY_BATCH_LIMIT = "batch_limit"
    private const val WORK_NAME = "plays_shadow_queue"

    private const val SCROBBLER_PREFS = "scrobbler"
    private const val KEY_ENABLED = "plays_shadow_enabled"
    private const val KEY_ENABLED_AT = "plays_shadow_enabled_at"

    private const val MAX_QUEUE = 2_000
    private const val MAX_BATCH = 100

    private val lock = Any()
    private val _stats = MutableStateFlow(PlayQueueStats())
    val stats: StateFlow<PlayQueueStats> = _stats

    // --- Toggle ------------------------------------------------------------

    fun isEnabled(context: Context): Boolean =
        context.getSharedPreferences(SCROBBLER_PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_ENABLED, false)

    /**
     * Whether a session detected at [detectedAt] belongs to the current
     * ON period. Used as the fallback for sessions persisted before the
     * eligibility flag existed.
     */
    fun wasEnabledAt(context: Context, detectedAt: Long): Boolean {
        val prefs = context
            .getSharedPreferences(SCROBBLER_PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_ENABLED, false)) return false
        val enabledAt = prefs.getLong(KEY_ENABLED_AT, 0)
        return enabledAt <= 0 || detectedAt >= enabledAt
    }

    fun setEnabled(context: Context, enabled: Boolean) {
        val editor = context
            .getSharedPreferences(SCROBBLER_PREFS, Context.MODE_PRIVATE).edit()
        if (enabled) {
            // Boundary for enqueue: only sessions detected at/after this
            // moment are recorded, so the parallel run starts clean.
            editor.putBoolean(KEY_ENABLED, true)
                .putLong(KEY_ENABLED_AT, System.currentTimeMillis())
        } else {
            editor.putBoolean(KEY_ENABLED, false)
        }
        editor.apply()
        if (enabled) {
            // Toggling back ON is also the manual retry signal after an
            // auth error (e.g. a fixed APK was installed meanwhile).
            synchronized(lock) {
                prefs(context).edit().putBoolean(KEY_AUTH_ERROR, false).commit()
                refreshStatsLocked(context)
            }
            schedule(context)
        }
    }

    // --- Queue storage -----------------------------------------------------

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun load(context: Context): List<PlayEvent> = synchronized(lock) {
        val list = loadLocked(context)
        refreshStatsLocked(context, list.size)
        list
    }

    private fun loadLocked(context: Context): List<PlayEvent> {
        val raw = prefs(context).getString(KEY_ITEMS, null)
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length())
                .map { PlayEvent.fromJson(arr.getJSONObject(it)) }
                .distinctBy { it.eventId }
        } catch (e: Exception) { emptyList() }
    }

    private fun itemsJson(list: List<PlayEvent>): String {
        val arr = JSONArray()
        list.forEach { arr.put(it.toStorageJson()) }
        return arr.toString()
    }

    private fun refreshStatsLocked(context: Context, pending: Int? = null) {
        val p = prefs(context)
        _stats.value = PlayQueueStats(
            pending = pending ?: loadLocked(context).size,
            dropped = p.getLong(KEY_DROPPED, 0),
            rejected = p.getLong(KEY_REJECTED, 0),
            authError = p.getBoolean(KEY_AUTH_ERROR, false),
            lastError = p.getString(KEY_LAST_ERROR, "") ?: "",
            lastSentAt = p.getLong(KEY_LAST_SENT_AT, 0),
        )
    }

    /**
     * Queue one finalized session event. The caller (ScrobblerService)
     * has already decided eligibility from the toggle state at session
     * detection time; this only validates and stores. Sending still
     * waits for the toggle to be ON. A fresh enqueue clears a parked
     * auth error, mirroring RatingQueue: it is the signal that sending
     * may work again.
     */
    fun enqueue(context: Context, event: PlayEvent): Boolean {
        if (event.artist.isBlank() || event.title.isBlank()) return false
        if (event.status != "completed" && event.status != "skipped") return false

        synchronized(lock) {
            val list = loadLocked(context).toMutableList()
            if (list.none { it.eventId == event.eventId }) {
                list.add(event)
            }
            var droppedNow = 0
            while (list.size > MAX_QUEUE) {
                list.removeAt(0)
                droppedNow++
            }
            val p = prefs(context)
            p.edit()
                .putString(KEY_ITEMS, itemsJson(list))
                .putLong(KEY_DROPPED, p.getLong(KEY_DROPPED, 0) + droppedNow)
                .putBoolean(KEY_AUTH_ERROR, false)
                .commit()
            refreshStatsLocked(context, list.size)
        }
        schedule(context)
        return true
    }

    /** Manual retry from settings: clear a parked auth error and drain. */
    fun retryNow(context: Context) {
        synchronized(lock) {
            prefs(context).edit().putBoolean(KEY_AUTH_ERROR, false).commit()
            refreshStatsLocked(context)
        }
        schedule(context)
    }

    fun schedule(context: Context) {
        if (!isEnabled(context)) return
        val request = OneTimeWorkRequestBuilder<PlayEventWorker>()
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        // One unique name = serial drain; APPEND_OR_REPLACE queues a
        // follow-up run when events arrive mid-drain.
        WorkManager.getInstance(context).enqueueUniqueWork(
            WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request
        )
    }

    // --- Worker bookkeeping ------------------------------------------------

    internal fun isAuthError(context: Context): Boolean =
        prefs(context).getBoolean(KEY_AUTH_ERROR, false)

    internal fun batchLimit(context: Context): Int =
        prefs(context).getInt(KEY_BATCH_LIMIT, MAX_BATCH).coerceIn(1, MAX_BATCH)

    internal fun setBatchLimit(context: Context, limit: Int) {
        synchronized(lock) {
            prefs(context).edit()
                .putInt(KEY_BATCH_LIMIT, limit.coerceIn(1, MAX_BATCH))
                .commit()
            refreshStatsLocked(context)
        }
    }

    internal fun setAuthError(context: Context, message: String) {
        synchronized(lock) {
            prefs(context).edit()
                .putBoolean(KEY_AUTH_ERROR, true)
                .putString(KEY_LAST_ERROR, message)
                .commit()
            refreshStatsLocked(context)
        }
    }

    internal fun setLastError(context: Context, message: String) {
        synchronized(lock) {
            prefs(context).edit().putString(KEY_LAST_ERROR, message).commit()
            refreshStatsLocked(context)
        }
    }

    /**
     * Drop events the server gave a final answer for
     * (inserted / duplicate / rejected). Rejected ones are counted so
     * the loss stays visible in settings instead of vanishing silently.
     */
    internal fun removeResolved(
        context: Context,
        ids: Set<String>,
        rejectedDelta: Int,
        resetBatchLimit: Boolean,
    ) {
        synchronized(lock) {
            val list = loadLocked(context).filterNot { it.eventId in ids }
            val p = prefs(context)
            val editor = p.edit()
                .putString(KEY_ITEMS, itemsJson(list))
                .putLong(KEY_REJECTED, p.getLong(KEY_REJECTED, 0) + rejectedDelta)
                .putLong(KEY_LAST_SENT_AT, System.currentTimeMillis())
                .remove(KEY_LAST_ERROR)
            if (resetBatchLimit) editor.putInt(KEY_BATCH_LIMIT, MAX_BATCH)
            editor.commit()
            refreshStatsLocked(context, list.size)
        }
    }

    /** A single event the server refuses as a whole batch (HTTP 400). */
    internal fun dropPoison(context: Context, eventId: String, reason: String) {
        synchronized(lock) {
            val list = loadLocked(context).filterNot { it.eventId == eventId }
            val p = prefs(context)
            p.edit()
                .putString(KEY_ITEMS, itemsJson(list))
                .putLong(KEY_REJECTED, p.getLong(KEY_REJECTED, 0) + 1)
                .putString(KEY_LAST_ERROR, "送信できないイベントを破棄: $reason")
                .commit()
            refreshStatsLocked(context, list.size)
        }
    }
}

class PlayEventWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val context = applicationContext
        while (true) {
            // Toggle OFF stops draining too (rollback switch). Whatever
            // is queued stays queued until it is turned back ON.
            if (!PlayEventQueue.isEnabled(context)) {
                return@withContext Result.success()
            }
            if (PlayEventQueue.isAuthError(context)) {
                return@withContext Result.success()
            }
            val items = PlayEventQueue.load(context)
            if (items.isEmpty()) return@withContext Result.success()
            val batch = items.take(PlayEventQueue.batchLimit(context))
            when (sendBatch(context, batch)) {
                Outcome.DONE -> Unit // continue with the next batch
                Outcome.STOP -> return@withContext Result.success()
                Outcome.RETRY -> return@withContext Result.retry()
            }
        }
        @Suppress("UNREACHABLE_CODE")
        Result.success()
    }

    private enum class Outcome { DONE, STOP, RETRY }

    private fun sendBatch(context: Context, batch: List<PlayEvent>): Outcome {
        if (BuildConfig.HUB_API_KEY.isBlank()) {
            PlayEventQueue.setAuthError(
                context, "APIキー未設定（APKにHUB_API_KEYが入っていない）")
            return Outcome.STOP
        }

        val events = JSONArray()
        batch.forEach { events.put(it.toPayloadJson()) }
        val body = JSONObject().apply {
            put("sent_at", PlayEvent.isoTime(System.currentTimeMillis()))
            put("events", events)
        }

        var connection: HttpURLConnection? = null
        try {
            connection = (URL("${LauncherConfig.DEEPDIVE_BASE}/api/player/plays-shadow")
                .openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 15_000
                readTimeout = 30_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Api-Key", BuildConfig.HUB_API_KEY)
            }
            OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use {
                it.write(body.toString())
            }
            val code = connection.responseCode
            val text = try {
                val stream = if (code in 200..299) connection.inputStream
                    else connection.errorStream
                stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            } catch (e: Exception) { "" }
            val json = try { JSONObject(text) } catch (e: Exception) { JSONObject() }

            return when {
                code == 200 -> {
                    val results = json.optJSONArray("results")
                    if (results == null) {
                        PlayEventQueue.setLastError(context, "応答にresultsが無い")
                        Outcome.RETRY
                    } else {
                        val resolved = mutableSetOf<String>()
                        val rejectedIds = mutableSetOf<String>()
                        for (i in 0 until results.length()) {
                            val item = results.optJSONObject(i) ?: continue
                            val id = item.optString("event_id", "")
                            if (id.isBlank()) continue
                            when (item.optString("result", "")) {
                                "inserted", "duplicate" -> resolved.add(id)
                                "rejected" -> {
                                    resolved.add(id)
                                    rejectedIds.add(id)
                                }
                            }
                        }
                        val batchIds = batch.map { it.eventId }.toSet()
                        val resolvedInBatch = resolved.intersect(batchIds)
                        if (resolvedInBatch.isNotEmpty()) {
                            PlayEventQueue.removeResolved(
                                context, resolvedInBatch,
                                rejectedIds.intersect(batchIds).size,
                                resetBatchLimit = resolvedInBatch.size == batch.size,
                            )
                        }
                        if (resolvedInBatch.size == batch.size) {
                            Outcome.DONE
                        } else {
                            // Partial answer: keep the rest queued and
                            // let WorkManager back off instead of
                            // resending the same batch in a tight loop.
                            PlayEventQueue.setLastError(
                                context,
                                "一部の結果が返らなかった（${resolvedInBatch.size}/${batch.size}件）")
                            Outcome.RETRY
                        }
                    }
                }
                code == 400 -> {
                    // Whole batch malformed. Split it until the poison
                    // event is isolated, then drop just that one so it
                    // cannot block the queue forever.
                    val reason = json.optString("reason",
                        json.optString("error", json.optString("status", "bad_request")))
                    if (batch.size > 1) {
                        PlayEventQueue.setBatchLimit(
                            context, maxOf(1, batch.size / 2))
                        PlayEventQueue.setLastError(
                            context, "バッチ不正のため分割して再送: $reason")
                        Outcome.RETRY
                    } else {
                        PlayEventQueue.dropPoison(context, batch[0].eventId, reason)
                        Outcome.DONE
                    }
                }
                code == 401 || code == 403 -> {
                    PlayEventQueue.setAuthError(
                        context, "認証エラー（APIキーが合っていない）")
                    Outcome.STOP
                }
                else -> {
                    // 503 (key not configured on server), 502, 5xx: retry.
                    PlayEventQueue.setLastError(context, "サーバーエラー HTTP $code")
                    Outcome.RETRY
                }
            }
        } catch (e: Exception) {
            PlayEventQueue.setLastError(
                context, "通信エラー: ${e.javaClass.simpleName}")
            return Outcome.RETRY
        } finally {
            connection?.disconnect()
        }
    }
}
