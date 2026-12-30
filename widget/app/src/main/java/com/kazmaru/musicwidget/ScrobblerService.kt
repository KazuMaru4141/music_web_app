package com.kazmaru.musicwidget

import android.content.ComponentName
import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

// Shadow scrobbler: detect playback via MediaSession, log only (no sending).
class ScrobblerService : NotificationListenerService() {
    companion object {
        // True while the system has this listener bound in this process.
        // MainActivity uses it to request a rebind only when needed
        // (fresh process after being killed, or listener disconnected).
        @Volatile var isConnected = false
    }

    private var controller: MediaController? = null
    private var sessionKey: String? = null
    private var sessionStart: Long = 0
    private var accumulatedMs: Long = 0
    private var lastTick: Long = 0
    private var lastPosition: Long = 0
    private var currentTitle = ""
    private var currentArtist = ""
    private var currentAlbum = ""
    private var currentDuration: Long = 0
    private var confirmed = false
    private var maxPosition: Long = 0
    private var isPlaying = false
    private var sessionsListener: MediaSessionManager.OnActiveSessionsChangedListener? = null

    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() {
            tick()
            if (controller?.playbackState?.state == PlaybackState.STATE_PLAYING) {
                handler.postDelayed(this, 5_000)
            }
        }
    }

    private val callback = object : MediaController.Callback() {
        override fun onMetadataChanged(metadata: MediaMetadata?) { tick() }
        override fun onPlaybackStateChanged(state: PlaybackState?) {
            tick()
            handler.removeCallbacks(ticker)
            if (state?.state == PlaybackState.STATE_PLAYING) {
                handler.postDelayed(ticker, 5_000)
            }
        }
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        isConnected = true
        cleanup()
        val manager = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
        val component = ComponentName(this, ScrobblerService::class.java)
        try {
            manager.getActiveSessions(component)
                .firstOrNull { it.packageName == "com.spotify.music" }
                ?.let { attach(it) }
            val listener = MediaSessionManager.OnActiveSessionsChangedListener { list ->
                val spotify = list?.firstOrNull { it.packageName == "com.spotify.music" }
                if (spotify != null) attach(spotify) else detach()
            }
            sessionsListener = listener
            manager.addOnActiveSessionsChangedListener(listener, component)
        } catch (e: Exception) {
            Log.w("Scrobbler", "Failed to attach", e)
        }
        markAlive()
    }

    override fun onListenerDisconnected() {
        isConnected = false
        cleanup()
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        isConnected = false
        cleanup()
        super.onDestroy()
    }

    private fun cleanup() {
        handler.removeCallbacks(ticker)
        sessionsListener?.let {
            val manager = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
            manager.removeOnActiveSessionsChangedListener(it)
        }
        sessionsListener = null
        detach()
    }

    private fun detach() {
        handler.removeCallbacks(ticker)
        lastTick = 0
        // Persist instead of finishing: after a rebind / process restart the
        // same track may resume and continue this session. If a different
        // track starts instead, tick() logs the persisted session as skipped.
        persistSession()
        controller?.unregisterCallback(callback)
        controller = null
        sessionKey = null
    }

    private fun markAlive() {
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .putLong("last_alive", System.currentTimeMillis()).apply()
    }

    // Session persistence (sess_* keys): survive process death / listener
    // rebind so accumulated listening time is not lost mid-track.
    private fun persistSession() {
        val key = sessionKey ?: return
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .putString("sess_key", key)
            .putLong("sess_start", sessionStart)
            .putLong("sess_accumulated_ms", accumulatedMs)
            .putBoolean("sess_confirmed", confirmed)
            .putLong("sess_max_position", maxPosition)
            .putString("sess_title", currentTitle)
            .putString("sess_artist", currentArtist)
            .putString("sess_album", currentAlbum)
            .putLong("sess_duration", currentDuration)
            .putLong("sess_saved_at", System.currentTimeMillis())
            .apply()
    }

    private fun clearPersistedSession() {
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .remove("sess_key").remove("sess_start")
            .remove("sess_accumulated_ms").remove("sess_confirmed")
            .remove("sess_max_position").remove("sess_title")
            .remove("sess_artist").remove("sess_album")
            .remove("sess_duration").remove("sess_saved_at")
            .apply()
    }

    private fun attach(c: MediaController) {
        if (controller?.sessionToken == c.sessionToken) return
        controller?.unregisterCallback(callback)
        controller = c
        c.registerCallback(callback)
        tick()
        if (c.playbackState?.state == PlaybackState.STATE_PLAYING) {
            handler.removeCallbacks(ticker)
            handler.postDelayed(ticker, 5_000)
        }
    }

    private fun tick() {
        val c = controller ?: return
        val md = c.metadata ?: return
        val state = c.playbackState
        val title = md.getString(MediaMetadata.METADATA_KEY_TITLE) ?: ""
        if (title.isEmpty()) return
        val artist = md.getString(MediaMetadata.METADATA_KEY_ARTIST)
            ?: md.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST) ?: ""
        val album = md.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: ""
        val duration = md.getLong(MediaMetadata.METADATA_KEY_DURATION)
        val playing = state?.state == PlaybackState.STATE_PLAYING
        isPlaying = playing
        // Estimate current position (state.position can be stale)
        val position = if (state != null && playing) {
            state.position + (SystemClock.elapsedRealtime() - state.lastPositionUpdateTime)
        } else state?.position ?: 0
        val now = System.currentTimeMillis()
        val key = "$artist|$title"
        markAlive()

        val rewound = key == sessionKey && position < 5_000 &&
            (lastPosition > 60_000 || accumulatedMs > 30_000)

        if (key != sessionKey || rewound) {
            if (playing && lastTick > 0) {
                // settle previous track time before switching
                accumulatedMs += (now - lastTick).coerceIn(0, 10_000)
            }
            checkConfirm()
            finishSession()
            // Restore a persisted session for the same track (process death /
            // listener rebind mid-track), unless it looks like a fresh replay
            // (position back near 0 after having played far) or is too old.
            val prefs0 = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
            val savedKey = prefs0.getString("sess_key", null)
            val savedMaxPosition = prefs0.getLong("sess_max_position", 0)
            val savedAt = prefs0.getLong("sess_saved_at", 0)
            val replayed = position < 5_000 && savedMaxPosition > 60_000
            val fresh = now - savedAt < maxOf(duration, 900_000L)
            val restore = !rewound && !replayed && fresh && savedKey == key
            if (!restore && savedKey != null && sessionKey == null &&
                !prefs0.getBoolean("sess_confirmed", false) &&
                prefs0.getLong("sess_accumulated_ms", 0) > 5_000) {
                // Previous session ended while we were gone and a different
                // (or replayed) track is playing now: log it as skipped.
                writeLog(
                    "skipped",
                    prefs0.getLong("sess_start", 0),
                    prefs0.getString("sess_title", "") ?: "",
                    prefs0.getString("sess_artist", "") ?: "",
                    prefs0.getString("sess_album", "") ?: "",
                    prefs0.getLong("sess_duration", 0),
                    prefs0.getLong("sess_accumulated_ms", 0),
                )
                clearPersistedSession()
            }
            sessionKey = key
            sessionStart = if (restore) {
                prefs0.getLong("sess_start", now).takeIf { it > 0 } ?: now
            } else now
            accumulatedMs = if (restore) prefs0.getLong("sess_accumulated_ms", 0) else 0
            // Dedupe: same track already confirmed recently (e.g. app reopened)
            confirmed = (restore && prefs0.getBoolean("sess_confirmed", false)) ||
                (!rewound && !replayed &&
                    prefs0.getString("last_confirmed_key", null) == key &&
                    now - prefs0.getLong("last_confirmed_at", 0) < maxOf(duration, 60_000L))
            maxPosition = if (restore) maxOf(savedMaxPosition, position) else position
            currentTitle = title; currentArtist = artist
            currentAlbum = album; currentDuration = duration
            lastTick = if (playing) now else 0
            lastPosition = position
            checkConfirm()
            persistSession()
            return
        }
        if (playing && lastTick > 0) {
            accumulatedMs += (now - lastTick).coerceIn(0, 10_000)
        }
        lastTick = if (playing) now else 0
        lastPosition = position
        if (position > maxPosition) maxPosition = position

        checkConfirm()
        persistSession()
    }

    private fun checkConfirm() {
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val minMs = prefs.getInt("min_duration_sec", 30) * 1000L
        val maxMs = prefs.getInt("max_duration_min", 20) * 60_000L
        if (!confirmed && currentDuration in minMs..maxMs) {
            val percent = prefs.getInt("confirm_percent", 50)
            val capMs = prefs.getInt("confirm_cap_min", 4) * 60_000L
            val threshold = minOf(currentDuration * percent / 100, capMs)
            if (accumulatedMs >= threshold || (isPlaying && accumulatedMs >= 10_000 && maxPosition >= threshold)) {
                confirmed = true
                prefs.edit()
                    .putString("last_confirmed_key", sessionKey)
                    .putLong("last_confirmed_at", System.currentTimeMillis())
                    .apply()
                writeLog("completed")
                markAlive()
            }
        }
    }

    private fun finishSession() {
        if (sessionKey == null || currentTitle.isEmpty()) return
        if (!confirmed && accumulatedMs > 5_000) writeLog("skipped")
        // The in-memory session is settled; drop its persisted copy so it is
        // not logged again as a stale session on the next track.
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        if (prefs.getString("sess_key", null) == sessionKey) clearPersistedSession()
    }

    private fun writeLog(status: String) {
        writeLog(status, sessionStart, currentTitle, currentArtist,
            currentAlbum, currentDuration, accumulatedMs)
    }

    private fun writeLog(
        status: String, start: Long, title: String, artist: String,
        album: String, durationMs: Long, playedMs: Long,
    ) {
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val arr = try { JSONArray(prefs.getString("log", "[]")) } catch (e: Exception) { JSONArray() }
        arr.put(JSONObject().apply {
            put("start", start)
            put("title", title)
            put("artist", artist)
            put("album", album)
            put("duration_ms", durationMs)
            put("played_ms", playedMs)
            put("status", status)
        })
        val trimmed = JSONArray()
        for (i in maxOf(0, arr.length() - 500) until arr.length()) trimmed.put(arr.get(i))
        prefs.edit().putString("log", trimmed.toString()).apply()
    }
}
