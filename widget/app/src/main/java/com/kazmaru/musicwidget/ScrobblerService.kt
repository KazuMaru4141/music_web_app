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
        cleanup()
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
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
        finishSession()
        controller?.unregisterCallback(callback)
        controller = null
        sessionKey = null
    }

    private fun markAlive() {
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .putLong("last_alive", System.currentTimeMillis()).apply()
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

        val rewound = key == sessionKey && position < 5_000 &&
            (lastPosition > 60_000 || accumulatedMs > 30_000)

        if (key != sessionKey || rewound) {
            if (playing && lastTick > 0) {
                // settle previous track time before switching
                accumulatedMs += (now - lastTick).coerceIn(0, 10_000)
            }
            checkConfirm()
            finishSession()
            sessionKey = key
            sessionStart = now
            accumulatedMs = 0
            // Dedupe: same track already confirmed recently (e.g. app reopened)
            val prefs0 = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
            confirmed = !rewound && prefs0.getString("last_confirmed_key", null) == key &&
                now - prefs0.getLong("last_confirmed_at", 0) < maxOf(duration, 60_000L)
            maxPosition = position
            currentTitle = title; currentArtist = artist
            currentAlbum = album; currentDuration = duration
            lastTick = if (playing) now else 0
            lastPosition = position
            markAlive()
            checkConfirm()
            return
        }
        if (playing && lastTick > 0) {
            accumulatedMs += (now - lastTick).coerceIn(0, 10_000)
        }
        lastTick = if (playing) now else 0
        lastPosition = position
        if (position > maxPosition) maxPosition = position

        checkConfirm()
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
    }

    private fun writeLog(status: String) {
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val arr = try { JSONArray(prefs.getString("log", "[]")) } catch (e: Exception) { JSONArray() }
        arr.put(JSONObject().apply {
            put("start", sessionStart)
            put("title", currentTitle)
            put("artist", currentArtist)
            put("album", currentAlbum)
            put("duration_ms", currentDuration)
            put("played_ms", accumulatedMs)
            put("status", status)
        })
        val trimmed = JSONArray()
        for (i in maxOf(0, arr.length() - 500) until arr.length()) trimmed.put(arr.get(i))
        prefs.edit().putString("log", trimmed.toString()).apply()
    }
}
