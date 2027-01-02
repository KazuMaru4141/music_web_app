package com.kazmaru.musicwidget

import android.content.Context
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
import java.util.UUID
import java.util.concurrent.TimeUnit

// ---------------------------------------------------------------------------
// Rating queue (HubScreen phase 2b): star ratings from the Hub are queued
// locally first so they survive offline / process death, then sent FIFO by
// a single unique WorkManager job to POST /api/player/rate-by-meta.
//
// Storage: SharedPreferences "hub_rating_queue", JSON array (no Room).
// Item states:
//   PENDING       waiting to send (worker drains in order)
//   SENDING       worker is sending it right now
//   NEEDS_CONFIRM server answered 409/422 (ambiguous / not found); parked
//                 for the user to check and discard, rating is done by
//                 hand in DeepDive
//   AUTH_ERROR    401 or no API key baked into the APK; sending stops
//                 until the next enqueue (which resets these to PENDING,
//                 e.g. after installing an APK with the key fixed)
// UNDO: if the original request is still queued it is simply removed.
// If it was already sent, an UNDO item referencing it is queued; the
// worker resolves the previous values from the stored server response
// (prev_rating / prev_excluded) when it reaches it, in FIFO order.
// ---------------------------------------------------------------------------

enum class RatingState { PENDING, SENDING, NEEDS_CONFIRM, AUTH_ERROR }

data class RatingRequest(
    val requestId: String,
    val artist: String,
    val title: String,
    val album: String,
    val durationMs: Long,
    val rating: Int? = null,
    val excluded: Boolean? = null,
    val trackId: String? = null,
    /** When set, this item undoes the referenced request instead of
     *  carrying its own rating/excluded. */
    val undoOf: String? = null,
    val queuedAt: Long = System.currentTimeMillis(),
    val state: RatingState = RatingState.PENDING,
    val detail: String = "",
) {
    val trackKey: String get() = "$artist|$title"

    fun toJson(): JSONObject = JSONObject().apply {
        put("request_id", requestId)
        put("artist", artist); put("title", title); put("album", album)
        put("duration_ms", durationMs)
        rating?.let { put("rating", it) }
        excluded?.let { put("excluded", it) }
        trackId?.let { put("track_id", it) }
        undoOf?.let { put("undo_of", it) }
        put("queued_at", queuedAt)
        put("state", state.name)
        put("detail", detail)
    }

    companion object {
        fun fromJson(obj: JSONObject): RatingRequest = RatingRequest(
            requestId = obj.optString("request_id", UUID.randomUUID().toString()),
            artist = obj.optString("artist", ""),
            title = obj.optString("title", ""),
            album = obj.optString("album", ""),
            durationMs = obj.optLong("duration_ms", 0),
            rating = if (obj.has("rating")) obj.optInt("rating") else null,
            excluded = if (obj.has("excluded")) obj.optBoolean("excluded") else null,
            trackId = obj.optString("track_id", "").ifBlank { null },
            undoOf = obj.optString("undo_of", "").ifBlank { null },
            queuedAt = obj.optLong("queued_at", 0),
            state = try {
                RatingState.valueOf(obj.optString("state", "PENDING"))
            } catch (e: Exception) { RatingState.PENDING },
            detail = obj.optString("detail", ""),
        )
    }
}

object RatingQueue {
    private const val PREFS = "hub_rating_queue"
    private const val KEY_ITEMS = "items"
    private const val KEY_RESULTS = "results"
    private const val WORK_NAME = "hub_rating_queue"
    private val lock = Any()

    private val _items = MutableStateFlow<List<RatingRequest>>(emptyList())
    val items: StateFlow<List<RatingRequest>> = _items

    fun load(context: Context): List<RatingRequest> = synchronized(lock) {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_ITEMS, null)
        val list = if (raw.isNullOrBlank()) emptyList() else try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { RatingRequest.fromJson(arr.getJSONObject(it)) }
        } catch (e: Exception) { emptyList() }
        _items.value = list
        list
    }

    private fun save(context: Context, list: List<RatingRequest>) {
        val arr = JSONArray()
        list.forEach { arr.put(it.toJson()) }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_ITEMS, arr.toString()).apply()
        _items.value = list
    }

    private fun update(
        context: Context,
        transform: (MutableList<RatingRequest>) -> Unit,
    ): List<RatingRequest> = synchronized(lock) {
        val list = loadLocked(context).toMutableList()
        transform(list)
        save(context, list)
        list
    }

    // load() without re-taking the lock (callers already hold it via update).
    private fun loadLocked(context: Context): List<RatingRequest> {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_ITEMS, null)
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { RatingRequest.fromJson(arr.getJSONObject(it)) }
        } catch (e: Exception) { emptyList() }
    }

    fun enqueue(context: Context, request: RatingRequest) {
        update(context) { list ->
            // A fresh enqueue is the signal that auth may work now
            // (new APK / key fixed): give parked auth errors another go,
            // ahead of the new item to keep FIFO order.
            for (i in list.indices) {
                if (list[i].state == RatingState.AUTH_ERROR) {
                    list[i] = list[i].copy(state = RatingState.PENDING, detail = "")
                }
            }
            list.add(request)
        }
        schedule(context)
    }

    /**
     * UNDO before sending: remove the request if it has not been saved
     * on the server. PENDING / NEEDS_CONFIRM / AUTH_ERROR all mean
     * "nothing saved", so removing is a complete undo. Returns false
     * when it is SENDING or already gone (caller queues an UNDO item).
     */
    fun cancelIfUnsent(context: Context, requestId: String): Boolean {
        var removed = false
        update(context) { list ->
            val idx = list.indexOfFirst { it.requestId == requestId }
            if (idx >= 0 && list[idx].state != RatingState.SENDING) {
                list.removeAt(idx)
                removed = true
            }
        }
        return removed
    }

    fun discard(context: Context, requestId: String) {
        update(context) { list -> list.removeAll { it.requestId == requestId } }
    }

    fun schedule(context: Context) {
        val request = OneTimeWorkRequestBuilder<RatingWorker>()
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        // One unique name = serial FIFO drain. APPEND_OR_REPLACE keeps a
        // follow-up run queued when items arrive mid-drain, without ever
        // running two drains in parallel.
        WorkManager.getInstance(context).enqueueUniqueWork(
            WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request
        )
    }

    // --- Server results (UNDO targets) -------------------------------------

    internal fun recordResult(
        context: Context,
        requestId: String,
        prevRating: Int,
        prevExcluded: Boolean,
        hadRating: Boolean,
        hadExcluded: Boolean,
        trackId: String?,
    ) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val obj = try {
                JSONObject(prefs.getString(KEY_RESULTS, "{}") ?: "{}")
            } catch (e: Exception) { JSONObject() }
            obj.put(requestId, JSONObject().apply {
                put("prev_rating", prevRating)
                put("prev_excluded", prevExcluded)
                put("had_rating", hadRating)
                put("had_excluded", hadExcluded)
                trackId?.let { put("track_id", it) }
                put("at", System.currentTimeMillis())
            })
            // Prune: keep the newest 50, drop anything older than a day.
            val cutoff = System.currentTimeMillis() - 24 * 60 * 60_000L
            val keys = obj.keys().asSequence().toList()
                .sortedByDescending { obj.optJSONObject(it)?.optLong("at", 0) ?: 0 }
            keys.forEachIndexed { i, key ->
                val at = obj.optJSONObject(key)?.optLong("at", 0) ?: 0
                if (i >= 50 || at < cutoff) obj.remove(key)
            }
            prefs.edit().putString(KEY_RESULTS, obj.toString()).apply()
        }
    }

    internal fun resultFor(context: Context, requestId: String): JSONObject? {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_RESULTS, null) ?: return null
        return try { JSONObject(raw).optJSONObject(requestId) } catch (e: Exception) { null }
    }

    internal fun setState(
        context: Context,
        requestId: String,
        state: RatingState,
        detail: String = "",
    ) {
        update(context) { list ->
            val idx = list.indexOfFirst { it.requestId == requestId }
            if (idx >= 0) list[idx] = list[idx].copy(state = state, detail = detail)
        }
    }

    internal fun remove(context: Context, requestId: String) {
        update(context) { list -> list.removeAll { it.requestId == requestId } }
    }

    /** A SENDING item left behind by a dead process goes back to PENDING. */
    internal fun resetSending(context: Context) {
        update(context) { list ->
            for (i in list.indices) {
                if (list[i].state == RatingState.SENDING) {
                    list[i] = list[i].copy(state = RatingState.PENDING)
                }
            }
        }
    }
}

class RatingWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val context = applicationContext
        RatingQueue.resetSending(context)
        while (true) {
            // FIFO: NEEDS_CONFIRM items are parked and skipped, but an
            // AUTH_ERROR blocks everything behind it until a fresh
            // enqueue resets it (key presumably fixed by then).
            val head = RatingQueue.load(context)
                .firstOrNull {
                    it.state == RatingState.PENDING || it.state == RatingState.AUTH_ERROR
                }
                ?: return@withContext Result.success()
            if (head.state == RatingState.AUTH_ERROR) {
                return@withContext Result.success()
            }
            when (sendOne(context, head)) {
                Outcome.DONE, Outcome.PARKED -> Unit // continue with next
                Outcome.AUTH_STOP -> return@withContext Result.success()
                Outcome.RETRY -> return@withContext Result.retry()
            }
        }
        @Suppress("UNREACHABLE_CODE")
        Result.success()
    }

    private enum class Outcome { DONE, PARKED, AUTH_STOP, RETRY }

    private fun sendOne(context: Context, item: RatingRequest): Outcome {
        // Resolve UNDO items against the original server response.
        var effective = item
        if (item.undoOf != null) {
            val result = RatingQueue.resultFor(context, item.undoOf)
            if (result == null) {
                // Original never saved (ambiguous / discarded / auth):
                // there is nothing to restore.
                RatingQueue.remove(context, item.requestId)
                return Outcome.DONE
            }
            effective = item.copy(
                trackId = result.optString("track_id", "").ifBlank { null },
                rating = if (result.optBoolean("had_rating")) result.optInt("prev_rating", 0) else null,
                excluded = if (result.optBoolean("had_excluded")) result.optBoolean("prev_excluded", false) else null,
                undoOf = null,
            )
            if (effective.rating == null && effective.excluded == null) {
                RatingQueue.remove(context, item.requestId)
                return Outcome.DONE
            }
        }

        if (BuildConfig.HUB_API_KEY.isBlank()) {
            RatingQueue.setState(
                context, item.requestId, RatingState.AUTH_ERROR,
                "APIキー未設定（APKにHUB_API_KEYが入っていない）",
            )
            return Outcome.AUTH_STOP
        }

        RatingQueue.setState(context, item.requestId, RatingState.SENDING)
        val body = JSONObject().apply {
            put("artist", effective.artist)
            put("title", effective.title)
            put("album", effective.album)
            put("duration_ms", effective.durationMs)
            effective.rating?.let { put("rating", it) }
            effective.excluded?.let { put("excluded", it) }
            effective.trackId?.let { put("track_id", it) }
            put("request_id", effective.requestId)
        }

        var connection: HttpURLConnection? = null
        try {
            connection = (URL("${LauncherConfig.DEEPDIVE_BASE}/api/player/rate-by-meta")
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
                    RatingQueue.recordResult(
                        context, item.requestId,
                        prevRating = json.optInt("prev_rating", 0),
                        prevExcluded = json.optBoolean("prev_excluded", false),
                        hadRating = effective.rating != null,
                        hadExcluded = effective.excluded != null,
                        trackId = json.optJSONObject("track")?.optString("id", "")
                            ?.ifBlank { null },
                    )
                    RatingQueue.remove(context, item.requestId)
                    Outcome.DONE
                }
                code == 409 || code == 422 -> {
                    RatingQueue.setState(
                        context, item.requestId, RatingState.NEEDS_CONFIRM,
                        json.optString("reason", json.optString("status", "要確認")),
                    )
                    Outcome.PARKED
                }
                code == 401 || code == 403 -> {
                    RatingQueue.setState(
                        context, item.requestId, RatingState.AUTH_ERROR,
                        "認証エラー（APIキーが合っていない）",
                    )
                    Outcome.AUTH_STOP
                }
                code == 400 -> {
                    RatingQueue.setState(
                        context, item.requestId, RatingState.NEEDS_CONFIRM,
                        "リクエスト不正: ${json.optString("error", "")}",
                    )
                    Outcome.PARKED
                }
                else -> {
                    // 503 (key not configured on server), 502, 5xx: retry.
                    RatingQueue.setState(context, item.requestId, RatingState.PENDING)
                    Outcome.RETRY
                }
            }
        } catch (e: Exception) {
            RatingQueue.setState(context, item.requestId, RatingState.PENDING)
            return Outcome.RETRY
        } finally {
            connection?.disconnect()
        }
    }
}
