package com.kazmaru.musicwidget

import android.content.ComponentName
import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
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

    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() {
            tick()
            handler.postDelayed(this, 5_000)
        }
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        handler.removeCallbacks(ticker)
        handler.post(ticker)
        val manager = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
        val component = ComponentName(this, ScrobblerService::class.java)
        try {
            val controllers = manager.getActiveSessions(component)
            controllers.firstOrNull { it.packageName == "com.spotify.music" }
                ?.let { attach(it) }
            manager.addOnActiveSessionsChangedListener({ list ->
                list?.firstOrNull { it.packageName == "com.spotify.music" }
                    ?.let { attach(it) }
            }, component)
        } catch (e: Exception) { }
        markAlive()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) { markAlive() }

    private fun markAlive() {
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .putLong("last_alive", System.currentTimeMillis()).apply()
    }

    private fun attach(c: MediaController) {
        if (controller?.sessionToken == c.sessionToken) return
        controller = c
        c.registerCallback(object : MediaController.Callback() {
            override fun onMetadataChanged(metadata: MediaMetadata?) { tick() }
            override fun onPlaybackStateChanged(state: PlaybackState?) { tick() }
        })
        tick()
    }

    private fun tick() {
        val c = controller ?: return
        val md = c.metadata ?: return
        val state = c.playbackState
        val title = md.getString(MediaMetadata.METADATA_KEY_TITLE) ?: ""
        val artist = md.getString(MediaMetadata.METADATA_KEY_ARTIST)
            ?: md.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST) ?: ""
        val album = md.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: ""
        val duration = md.getLong(MediaMetadata.METADATA_KEY_DURATION)
        val position = state?.position ?: 0
        val playing = state?.state == PlaybackState.STATE_PLAYING
        val now = System.currentTimeMillis()
        val key = "$artist|$title"

        // Repeat detection: same track, position rewound near 0
        val rewound = key == sessionKey && lastPosition > 30_000 && position < 5_000

        if (key != sessionKey || rewound) {
            finishSession()
            sessionKey = key
            sessionStart = now
            accumulatedMs = 0
            confirmed = false
            currentTitle = title; currentArtist = artist
            currentAlbum = album; currentDuration = duration
        }
        if (playing && lastTick > 0) {
            accumulatedMs += (now - lastTick).coerceIn(0, 10_000)
        }
        lastTick = if (playing) now else 0
        lastPosition = position
        markAlive()

        // Confirm: duration 30s..20min, played >= half or 4min
        if (!confirmed && currentDuration in 30_000..1_200_000) {
            val threshold = minOf(currentDuration / 2, 240_000L)
            if (accumulatedMs >= threshold) {
                confirmed = true
                writeLog("completed")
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
        // keep last 500
        val trimmed = JSONArray()
        for (i in maxOf(0, arr.length() - 500) until arr.length()) trimmed.put(arr.get(i))
        prefs.edit().putString("log", trimmed.toString()).apply()
    }
}
