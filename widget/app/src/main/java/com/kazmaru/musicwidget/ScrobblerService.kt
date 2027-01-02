package com.kazmaru.musicwidget

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Current track for the HubScreen NOW PLAYING card (phase 2b). */
data class HubNowPlaying(
    val title: String,
    val artist: String,
    val album: String,
    val durationMs: Long,
    val isPlaying: Boolean,
    /** When playback paused (0 while playing). The card stays visible
     *  for LauncherConfig.NOW_PLAYING_PAUSE_VISIBLE_MS after this. */
    val pausedSinceMs: Long,
    val updatedAtMs: Long,
) {
    val trackKey: String get() = "$artist|$title"
}

// Shadow scrobbler: detect playback via MediaSession and log it.
// When the plays_shadow toggle is ON (default OFF), each finished
// session is also queued as a play event for parallel recording;
// aggregates keep using the Spotify collector either way.
class ScrobblerService : NotificationListenerService() {
    companion object {
        // True while the system has this listener bound in this process.
        // MainActivity uses it to request a rebind only when needed
        // (fresh process after being killed, or listener disconnected).
        @Volatile var isConnected = false
        // Live instance in this process, so MainActivity can trigger an
        // active-session scan on resume instead of only requestRebind()
        // (which is a no-op when the listener is already bound, so an
        // idle-but-bound listener never rescanned and last_alive stayed
        // stuck at the previous evening).
        @Volatile var instance: ScrobblerService? = null
        // HubScreen NOW PLAYING source. Published from tick()/detach()
        // only; the confirm/log/FGS logic is untouched. Null until the
        // first tick in this process (Hub falls back to sess_* prefs).
        private val _nowPlaying = MutableStateFlow<HubNowPlaying?>(null)
        val nowPlaying: StateFlow<HubNowPlaying?> = _nowPlaying
        private const val FGS_NOTIFICATION_ID = 4711
        private const val FGS_CHANNEL_ID = "scrobbler_fgs"
        private const val FGS_GRACE_MS = 90_000L
        // A session paused (or detached) this long is finalized as-is,
        // so the last track of a listening stretch does not wait for
        // the next track to produce its event. Matches the persisted
        // session restore window in tick().
        private const val SESSION_CUTOFF_MS = 15 * 60_000L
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
    // Parallel-recording event identity for this session. Issued at
    // session start and persisted with sess_* so a process death /
    // listener rebind mid-track keeps the same event_id (the server
    // dedupes on it). eventCompleted is kept apart from `confirmed`:
    // `confirmed` also turns true when the last_confirmed dedupe
    // suppresses a second log line, and that suppressed session must
    // not produce a second completed event either.
    private var sessionEventId: String? = null
    private var sessionDetectedAt: Long = 0
    private var sessionStartedAt: Long = 0
    private var eventCompleted = false
    private var eventSuppressed = false
    // Decided at detection time from the toggle: a session detected
    // while ON is recorded even if it ends after the toggle goes OFF
    // (sending still waits for the next ON), and one already playing
    // when the toggle goes ON is not recorded at all.
    private var sessionShadowEligible = false
    private var sessionConfirmRule = ""
    // After a long-pause cutoff, the same paused track must not start
    // a fresh session on the next watchdog tick (that would also reset
    // the Hub card's paused timer). Cleared when playback resumes, the
    // track changes, or the position moves.
    private var finalizedPausedKey: String? = null
    private var finalizedPausedPosition: Long = 0
    private var finalizedPausedSince: Long = 0
    private var maxPosition: Long = 0
    private var isPlaying = false
    private var pausedSinceMs: Long = 0
    private var fgsActive = false
    private var fgsTrackKey: String? = null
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

    // Idle watchdog: the ticker only runs while playing, so after a
    // long pause nothing ever rescanned active sessions. If a session
    // change was missed (or the process was frozen), playback starting
    // again went undetected. While the listener is bound, rescan once
    // a minute; cheap, and only in a process that is already alive.
    private val watchdog = object : Runnable {
        override fun run() {
            scanActiveSessions("watchdog")
            handler.postDelayed(this, 60_000)
        }
    }

    // Plan B: while music is playing, promote this already-bound listener
    // service to a foreground service (mediaPlayback) so the process is
    // not frozen/killed with the screen off. Promoting an existing bound
    // service avoids the Android 12+ background FGS-start restrictions
    // that a separate startForegroundService() call would hit. After
    // playback stops, keep it for a grace period so track gaps and
    // brief pauses do not flicker the notification.
    private val stopFgsRunnable = Runnable { stopForegroundService() }

    private fun updateForegroundState(playing: Boolean) {
        if (playing) {
            handler.removeCallbacks(stopFgsRunnable)
            startForegroundService()
        } else if (fgsActive) {
            handler.removeCallbacks(stopFgsRunnable)
            handler.postDelayed(stopFgsRunnable, FGS_GRACE_MS)
        }
    }

    private fun startForegroundService() {
        val key = sessionKey
        if (fgsActive && key == fgsTrackKey) return
        try {
            val notification = buildFgsNotification()
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(FGS_NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(FGS_NOTIFICATION_ID, notification)
            }
            fgsActive = true
            fgsTrackKey = key
            setFgsState("active")
        } catch (e: Exception) {
            // e.g. ForegroundServiceStartNotAllowedException: fall back to
            // Plan A behavior (wall-clock credit) and record for diagnosis.
            Log.w("Scrobbler", "startForeground failed", e)
            fgsActive = false
            setFgsState("error: " + e.javaClass.simpleName)
        }
    }

    private fun stopForegroundService() {
        handler.removeCallbacks(stopFgsRunnable)
        if (!fgsActive) return
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (e: Exception) {
            Log.w("Scrobbler", "stopForeground failed", e)
        }
        fgsActive = false
        fgsTrackKey = null
        setFgsState("stopped")
    }

    private fun setFgsState(state: String) {
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .putString("fgs_state", state)
            .putLong("fgs_state_at", System.currentTimeMillis())
            .apply()
    }

    private fun buildFgsNotification(): Notification {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(FGS_CHANNEL_ID) == null) {
            manager.createNotificationChannel(NotificationChannel(
                FGS_CHANNEL_ID, "スクロブル記録",
                NotificationManager.IMPORTANCE_LOW).apply {
                description = "再生中にスクロブルを記録するための常駐通知"
                setShowBadge(false)
            })
        }
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val track = listOf(currentArtist, currentTitle)
            .filter { it.isNotEmpty() }.joinToString(" - ")
        return Notification.Builder(this, FGS_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("🎧 スクロブル記録中")
            .setContentText(track.ifEmpty { "再生を検知しています" })
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setShowWhen(false)
            .build()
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
        instance = this
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .putLong("listener_connected_at", System.currentTimeMillis())
            .apply()
        cleanup()
        scanActiveSessions("connected")
        handler.removeCallbacks(watchdog)
        handler.postDelayed(watchdog, 60_000)
        ScrobblerReviveWorker.schedule(this)
        markAlive()
    }

    // Actively look for a Spotify session and attach/tick, instead of
    // waiting for a session-changed event that may never come after a
    // long idle period or process death. Also (re)registers the
    // sessions listener if it is missing. Records diagnostics so the
    // settings screen can show when the last scan/rebind happened.
    fun scanActiveSessions(reason: String) {
        val manager = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
        val component = ComponentName(this, ScrobblerService::class.java)
        var result = "none"
        try {
            if (sessionsListener == null) {
                val listener = MediaSessionManager.OnActiveSessionsChangedListener { list ->
                    val spotify = list?.firstOrNull { it.packageName == "com.spotify.music" }
                    if (spotify != null) attach(spotify) else detach()
                }
                sessionsListener = listener
                manager.addOnActiveSessionsChangedListener(listener, component)
            }
            val spotify = manager.getActiveSessions(component)
                .firstOrNull { it.packageName == "com.spotify.music" }
            if (spotify != null) {
                result = if (spotify.playbackState?.state ==
                    PlaybackState.STATE_PLAYING) "playing" else "paused"
                attach(spotify)
            } else if (controller != null) {
                detach()
            } else {
                // No Spotify session and nothing attached: a persisted
                // session left behind by a detach / process death is
                // settled once it has been stopped long enough, instead
                // of waiting for the next track to appear.
                val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
                val savedAt = prefs.getLong("sess_saved_at", 0)
                if (prefs.getString("sess_key", null) != null && savedAt > 0 &&
                    System.currentTimeMillis() - savedAt >= SESSION_CUTOFF_MS) {
                    settlePersistedSession(System.currentTimeMillis(), 0)
                }
            }
        } catch (e: Exception) {
            result = "error: " + e.javaClass.simpleName
            Log.w("Scrobbler", "scanActiveSessions failed", e)
        }
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .putLong("last_scan_at", System.currentTimeMillis())
            .putString("last_scan_reason", reason)
            .putString("last_scan_result", result)
            .apply()
    }

    override fun onListenerDisconnected() {
        isConnected = false
        cleanup()
        // Documented recovery: ask the system to rebind. Without this,
        // a listener disconnected overnight (process killed while idle,
        // FGS already stopped) may stay unbound and miss the next
        // playback session entirely.
        try {
            requestRebind(ComponentName(this, ScrobblerService::class.java))
            getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
                .putLong("last_rebind_at", System.currentTimeMillis())
                .putString("last_rebind_reason", "disconnected")
                .apply()
        } catch (e: Exception) {
            Log.w("Scrobbler", "requestRebind failed", e)
        }
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        isConnected = false
        if (instance === this) instance = null
        cleanup()
        super.onDestroy()
    }

    private fun cleanup() {
        stopForegroundService()
        handler.removeCallbacks(ticker)
        handler.removeCallbacks(watchdog)
        sessionsListener?.let {
            val manager = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
            manager.removeOnActiveSessionsChangedListener(it)
        }
        sessionsListener = null
        detach()
    }

    private fun publishNowPlaying() {
        if (currentTitle.isEmpty()) return
        _nowPlaying.value = HubNowPlaying(
            title = currentTitle,
            artist = currentArtist,
            album = currentAlbum,
            durationMs = currentDuration,
            isPlaying = isPlaying,
            pausedSinceMs = pausedSinceMs,
            updatedAtMs = System.currentTimeMillis(),
        )
    }

    private fun detach() {
        // No Spotify session: start the grace countdown to drop the FGS.
        updateForegroundState(false)
        handler.removeCallbacks(ticker)
        // Persist instead of finishing: after a rebind / process restart the
        // same track may resume and continue this session. If a different
        // track starts instead, tick() re-evaluates the persisted session.
        persistSession()
        // Hub card: treat as paused from now (15-minute visibility).
        if (isPlaying || pausedSinceMs == 0L) {
            pausedSinceMs = System.currentTimeMillis()
        }
        isPlaying = false
        publishNowPlaying()
        lastTick = 0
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
            .putLong("sess_last_position", lastPosition)
            .putLong("sess_last_tick_at", lastTick)
            .putBoolean("sess_playing", isPlaying)
            .putString("sess_event_id", sessionEventId)
            .putLong("sess_detected_at", sessionDetectedAt)
            .putLong("sess_started_at", sessionStartedAt)
            .putBoolean("sess_event_completed", eventCompleted)
            .putBoolean("sess_event_suppressed", eventSuppressed)
            .putBoolean("sess_shadow_eligible", sessionShadowEligible)
            .putString("sess_confirm_rule", sessionConfirmRule)
            .apply()
    }

    private fun clearPersistedSession() {
        getSharedPreferences("scrobbler", Context.MODE_PRIVATE).edit()
            .remove("sess_key").remove("sess_start")
            .remove("sess_accumulated_ms").remove("sess_confirmed")
            .remove("sess_max_position").remove("sess_title")
            .remove("sess_artist").remove("sess_album")
            .remove("sess_duration").remove("sess_saved_at")
            .remove("sess_last_position").remove("sess_last_tick_at")
            .remove("sess_playing")
            .remove("sess_event_id").remove("sess_detected_at")
            .remove("sess_started_at").remove("sess_event_completed")
            .remove("sess_event_suppressed").remove("sess_shadow_eligible")
            .remove("sess_confirm_rule")
            .apply()
    }

    private fun attach(c: MediaController) {
        if (controller?.sessionToken == c.sessionToken) {
            // Same controller, but the ticker may have died while the
            // process was frozen (screen off). Tick now and make sure the
            // ticker is scheduled again.
            tick()
            if (c.playbackState?.state == PlaybackState.STATE_PLAYING) {
                handler.removeCallbacks(ticker)
                handler.postDelayed(ticker, 5_000)
            }
            return
        }
        controller?.unregisterCallback(callback)
        controller = c
        c.registerCallback(callback)
        tick()
        if (c.playbackState?.state == PlaybackState.STATE_PLAYING) {
            handler.removeCallbacks(ticker)
            handler.postDelayed(ticker, 5_000)
        }
    }

    // Wall-clock credit for the interval since the last observation.
    // Screen-off freezes can make tick gaps minutes long; credit the
    // elapsed time only as far as the playback position actually
    // advanced, so pauses during the gap are not credited and seek
    // jumps (position advances without time passing) earn nothing extra.
    private fun intervalCredit(fromTickAt: Long, fromPosition: Long,
                               toAt: Long, toPosition: Long): Long {
        if (fromTickAt <= 0) return 0
        val wallDelta = toAt - fromTickAt
        if (wallDelta <= 0) return 0
        val posDelta = toPosition - fromPosition
        if (posDelta <= 0) return 0
        return minOf(wallDelta, posDelta)
    }

    private fun thresholdFor(durationMs: Long): Long? {
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val minMs = prefs.getInt("min_duration_sec", 30) * 1000L
        val maxMs = prefs.getInt("max_duration_min", 20) * 60_000L
        if (durationMs !in minMs..maxMs) return null
        val percent = prefs.getInt("confirm_percent", 50)
        val capMs = prefs.getInt("confirm_cap_min", 4) * 60_000L
        return minOf(durationMs * percent / 100, capMs)
    }

    // Re-evaluate a persisted session whose track ended while we were
    // gone (process killed / frozen with screen off). The previous
    // track's end is back-calculated from the current track's position
    // (now - currentPosition); credit is capped at the unplayed
    // remainder, so a skipped track (short span) is not confirmed.
    private fun settlePersistedSession(now: Long, currentPosition: Long) {
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val savedKey = prefs.getString("sess_key", null) ?: return
        val savedAccumulated = prefs.getLong("sess_accumulated_ms", 0)
        val savedDuration = prefs.getLong("sess_duration", 0)
        val savedConfirmed = prefs.getBoolean("sess_confirmed", false)
        val savedTickAt = prefs.getLong("sess_last_tick_at", 0)
        val savedPosition = prefs.getLong("sess_last_position", 0)
        // Final listening amount, including the stretch played while we
        // were gone. This runs even when the session had already
        // confirmed: the log line was written at confirm time, but the
        // parallel-recording event is only finalized here, at the end,
        // so its played_ms is the final total rather than the amount
        // at the confirm threshold.
        var played = savedAccumulated
        var settledMaxPosition = prefs.getLong("sess_max_position", 0)
        var endedAt = savedTickAt.takeIf { it > 0 }
            ?: prefs.getLong("sess_saved_at", now)
        if (prefs.getBoolean("sess_playing", false) && savedTickAt > 0) {
            val prevEnd = now - currentPosition
            val remaining = (savedDuration - savedPosition).coerceAtLeast(0)
            val credit = (prevEnd - savedTickAt).coerceIn(0, remaining + 2_000)
            played += credit
            if (savedDuration > 0) played = minOf(played, savedDuration)
            val reached = savedPosition + credit
            settledMaxPosition = maxOf(settledMaxPosition,
                if (savedDuration > 0) minOf(reached, savedDuration) else reached)
            // End estimate: last observation plus the credited stretch.
            // Using prevEnd directly would stretch ended_at across any
            // paused gap before the next track started.
            endedAt = minOf(savedTickAt + credit, now)
        }
        var eventStatus: String? = null
        val savedEventCompleted =
            prefs.getBoolean("sess_event_completed", savedConfirmed)
        val savedSuppressed = prefs.getBoolean("sess_event_suppressed", false)
        if (!savedSuppressed) {
            if (savedConfirmed) {
                if (savedEventCompleted) eventStatus = "completed"
            } else {
                val threshold = thresholdFor(savedDuration)
                val alreadyConfirmed =
                    prefs.getString("last_confirmed_key", null) == savedKey &&
                        now - prefs.getLong("last_confirmed_at", 0) <
                            maxOf(savedDuration, 60_000L)
                if (threshold != null && played >= threshold && !alreadyConfirmed) {
                    prefs.edit()
                        .putString("last_confirmed_key", savedKey)
                        .putLong("last_confirmed_at", now)
                        .apply()
                    writeLog("completed", prefs.getLong("sess_start", 0),
                        prefs.getString("sess_title", "") ?: "",
                        prefs.getString("sess_artist", "") ?: "",
                        prefs.getString("sess_album", "") ?: "",
                        savedDuration, played)
                    eventStatus = "completed"
                } else if (played > 5_000) {
                    writeLog("skipped", prefs.getLong("sess_start", 0),
                        prefs.getString("sess_title", "") ?: "",
                        prefs.getString("sess_artist", "") ?: "",
                        prefs.getString("sess_album", "") ?: "",
                        savedDuration, played)
                    // alreadyConfirmed means this session is the dedupe
                    // shadow of a completed one; the log keeps its
                    // skipped line, but no second event is queued.
                    if (!alreadyConfirmed) eventStatus = "skipped"
                }
            }
        }
        if (eventStatus != null) {
            val detectedAt = prefs.getLong("sess_detected_at", 0)
                .takeIf { it > 0 } ?: prefs.getLong("sess_start", now)
            val eligible = prefs.getBoolean("sess_shadow_eligible",
                PlayEventQueue.wasEnabledAt(this, detectedAt))
            val startedAt = prefs.getLong("sess_started_at", 0)
                .takeIf { it > 0 }
                ?: (detectedAt - savedPosition.coerceIn(0, PlayEvent.MAX_DURATION_MS))
            if (eligible) {
                enqueueShadowEvent(
                    eventId = prefs.getString("sess_event_id", null)
                        ?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString(),
                    startedAt = startedAt,
                    detectedAt = detectedAt,
                    endedAt = endedAt,
                    artist = prefs.getString("sess_artist", "") ?: "",
                    title = prefs.getString("sess_title", "") ?: "",
                    album = prefs.getString("sess_album", "") ?: "",
                    durationMs = savedDuration,
                    playedMs = played,
                    maxPositionMs = settledMaxPosition,
                    status = eventStatus,
                    confirmRule = prefs.getString("sess_confirm_rule", "")
                        ?.takeIf { it.isNotBlank() } ?: currentConfirmRule(),
                )
            }
        }
        clearPersistedSession()
    }

    private fun tick() {
        val c = controller ?: return
        // A live controller means detection is working even if metadata
        // has not arrived yet; do not leave last_alive stuck overnight.
        markAlive()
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

        // Keep the process alive while playing (Plan B). On track change
        // the notification text is refreshed via fgsTrackKey mismatch;
        // sessionKey is still the previous track here, so use the new key
        // by updating after the session switch below as well.
        updateForegroundState(playing)

        if (finalizedPausedKey != null) {
            val stillFinalized = !playing && key == finalizedPausedKey &&
                kotlin.math.abs(position - finalizedPausedPosition) <= 5_000
            if (stillFinalized) {
                pausedSinceMs = finalizedPausedSince
                publishNowPlaying()
                return
            }
            finalizedPausedKey = null
            finalizedPausedSince = 0
        }

        val rewound = key == sessionKey && position < 5_000 &&
            (lastPosition > 60_000 || accumulatedMs > 30_000)

        if (key != sessionKey || rewound) {
            var previousEndedAt = pausedSinceMs.takeIf { it > 0 } ?: now
            if (sessionKey != null && lastTick > 0) {
                // Settle the previous track before switching. Ticks may
                // have been frozen (screen off) while it played out, so
                // back-calculate its end from the new track's position
                // and credit up to the unplayed remainder.
                val prevEnd = if (rewound) now else now - position
                val remaining = (currentDuration - lastPosition).coerceAtLeast(0)
                val credit = (prevEnd - lastTick).coerceIn(0, remaining + 2_000)
                accumulatedMs += credit
                if (currentDuration > 0) {
                    accumulatedMs = minOf(accumulatedMs, currentDuration)
                    maxPosition = maxOf(maxPosition,
                        minOf(currentDuration, lastPosition + credit))
                } else {
                    maxPosition = maxOf(maxPosition, lastPosition + credit)
                }
                previousEndedAt = if (rewound) now
                    else minOf(lastTick + credit, now)
            }
            checkConfirm()
            finishSession(previousEndedAt)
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
            if (!restore && savedKey != null && sessionKey == null) {
                // Previous session ended while we were gone and a different
                // (or replayed) track is playing now: re-evaluate it from
                // wall-clock span instead of blindly logging it as skipped.
                settlePersistedSession(now, position)
            }
            sessionKey = key
            sessionStart = if (restore) {
                prefs0.getLong("sess_start", now).takeIf { it > 0 } ?: now
            } else now
            accumulatedMs = if (restore) {
                var acc = prefs0.getLong("sess_accumulated_ms", 0)
                if (prefs0.getBoolean("sess_playing", false)) {
                    acc += intervalCredit(
                        prefs0.getLong("sess_last_tick_at", 0),
                        prefs0.getLong("sess_last_position", 0),
                        now, position)
                }
                if (duration > 0) minOf(acc, duration) else acc
            } else 0
            // Parallel-recording identity: a restored session keeps its
            // event_id and timestamps; a fresh one issues a new UUID and
            // estimates the real start by rewinding the detection time
            // by the position already reached (mid-track detection after
            // an app restart would otherwise look like a late start).
            sessionEventId = if (restore) {
                prefs0.getString("sess_event_id", null)
                    ?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
            } else UUID.randomUUID().toString()
            sessionDetectedAt = if (restore) {
                prefs0.getLong("sess_detected_at", 0).takeIf { it > 0 }
                    ?: sessionStart
            } else now
            sessionStartedAt = if (restore) {
                prefs0.getLong("sess_started_at", 0).takeIf { it > 0 }
                    ?: (sessionDetectedAt -
                        prefs0.getLong("sess_last_position", 0)
                            .coerceIn(0, PlayEvent.MAX_DURATION_MS))
            } else {
                now - position.coerceIn(0, PlayEvent.MAX_DURATION_MS)
            }
            // Dedupe: same track already confirmed recently (e.g. app reopened)
            val restoredConfirmed =
                restore && prefs0.getBoolean("sess_confirmed", false)
            val deduped = !rewound && !replayed &&
                prefs0.getString("last_confirmed_key", null) == key &&
                now - prefs0.getLong("last_confirmed_at", 0) < maxOf(duration, 60_000L)
            confirmed = restoredConfirmed || deduped
            eventCompleted = restore &&
                prefs0.getBoolean("sess_event_completed", restoredConfirmed)
            eventSuppressed =
                (restore && prefs0.getBoolean("sess_event_suppressed", false)) ||
                    (deduped && !eventCompleted)
            sessionShadowEligible = if (restore) {
                prefs0.getBoolean("sess_shadow_eligible",
                    PlayEventQueue.wasEnabledAt(this, sessionDetectedAt))
            } else {
                PlayEventQueue.isEnabled(this)
            }
            sessionConfirmRule = if (restore) {
                prefs0.getString("sess_confirm_rule", "") ?: ""
            } else ""
            maxPosition = if (restore) maxOf(savedMaxPosition, position) else position
            currentTitle = title; currentArtist = artist
            currentAlbum = album; currentDuration = duration
            pausedSinceMs = if (playing) 0 else now
            lastTick = if (playing) now else 0
            lastPosition = position
            checkConfirm()
            persistSession()
            publishNowPlaying()
            if (playing) startForegroundService()
            return
        }
        if (playing) pausedSinceMs = 0
        else if (pausedSinceMs == 0L) pausedSinceMs = now
        if (playing && lastTick > 0) {
            accumulatedMs += intervalCredit(lastTick, lastPosition, now, position)
            if (currentDuration > 0) {
                accumulatedMs = minOf(accumulatedMs, currentDuration)
            }
        }
        lastTick = if (playing) now else 0
        lastPosition = position
        if (position > maxPosition) maxPosition = position

        checkConfirm()
        persistSession()
        publishNowPlaying()
        // Long-pause cutoff: finalize the session instead of leaving
        // the last track of a stretch unrecorded until the next one.
        // Resuming later starts a new session for the remainder, the
        // same split the persisted-session restore window already
        // makes after a process death.
        if (!playing && pausedSinceMs > 0 &&
            now - pausedSinceMs >= SESSION_CUTOFF_MS) {
            val cutoffKey = sessionKey
            val cutoffSince = pausedSinceMs
            finishSession(cutoffSince)
            finalizedPausedKey = cutoffKey
            finalizedPausedPosition = position
            finalizedPausedSince = cutoffSince
            sessionKey = null
            sessionEventId = null
            sessionDetectedAt = 0
            sessionStartedAt = 0
            accumulatedMs = 0
            confirmed = false
            eventCompleted = false
            eventSuppressed = false
            sessionShadowEligible = false
            sessionConfirmRule = ""
            maxPosition = position
            lastTick = 0
            lastPosition = position
            pausedSinceMs = cutoffSince
            publishNowPlaying()
        }
    }

    private fun checkConfirm() {
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val threshold = thresholdFor(currentDuration)
        if (!confirmed && threshold != null) {
            if (accumulatedMs >= threshold || (isPlaying && accumulatedMs >= 10_000 && maxPosition >= threshold)) {
                confirmed = true
                eventCompleted = true
                sessionConfirmRule = currentConfirmRule()
                prefs.edit()
                    .putString("last_confirmed_key", sessionKey)
                    .putLong("last_confirmed_at", System.currentTimeMillis())
                    .apply()
                writeLog("completed")
                markAlive()
            }
        }
    }

    private fun finishSession(endedAt: Long = System.currentTimeMillis()) {
        if (sessionKey == null || currentTitle.isEmpty()) return
        if (!confirmed && accumulatedMs > 5_000) writeLog("skipped")
        // Parallel recording: finalize the event now that the session
        // is over, with the final accumulated listening time.
        // Eligibility was decided at detection time; the queue waits
        // for the toggle to be ON before actually sending.
        if (sessionShadowEligible && !eventSuppressed &&
            (eventCompleted || accumulatedMs > 5_000)) {
            enqueueShadowEvent(
                eventId = sessionEventId ?: UUID.randomUUID().toString(),
                startedAt = sessionStartedAt,
                detectedAt = sessionDetectedAt,
                endedAt = endedAt,
                artist = currentArtist,
                title = currentTitle,
                album = currentAlbum,
                durationMs = currentDuration,
                playedMs = accumulatedMs,
                maxPositionMs = maxPosition,
                status = if (eventCompleted) "completed" else "skipped",
                confirmRule = sessionConfirmRule.ifBlank { currentConfirmRule() },
            )
        }
        // The in-memory session is settled; drop its persisted copy so it is
        // not logged again as a stale session on the next track.
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        if (prefs.getString("sess_key", null) == sessionKey) clearPersistedSession()
    }

    private fun currentConfirmRule(): String {
        val prefs = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        return "pct${prefs.getInt("confirm_percent", 50)}" +
            "_cap${prefs.getInt("confirm_cap_min", 4)}m" +
            "_min${prefs.getInt("min_duration_sec", 30)}s" +
            "_max${prefs.getInt("max_duration_min", 20)}m"
    }

    private fun enqueueShadowEvent(
        eventId: String,
        startedAt: Long,
        detectedAt: Long,
        endedAt: Long,
        artist: String,
        title: String,
        album: String,
        durationMs: Long,
        playedMs: Long,
        maxPositionMs: Long,
        status: String,
        confirmRule: String,
    ) {
        val safeDetectedAt = detectedAt.takeIf { it > 0 } ?: endedAt
        val safeStartedAt = minOf(
            startedAt.takeIf { it > 0 } ?: safeDetectedAt, safeDetectedAt)
        val safeEndedAt = maxOf(endedAt, safeStartedAt)
        val playedCap = if (durationMs in 1..PlayEvent.MAX_DURATION_MS) {
            durationMs + PlayEvent.PLAYED_OVER_MS
        } else {
            PlayEvent.MAX_DURATION_MS + PlayEvent.PLAYED_OVER_MS
        }
        PlayEventQueue.enqueue(this, PlayEvent(
            eventId = eventId,
            startedAt = safeStartedAt,
            detectedAt = safeDetectedAt,
            endedAt = safeEndedAt,
            artist = artist,
            title = title,
            album = album,
            durationMs = durationMs,
            playedMs = playedMs.coerceIn(0, playedCap),
            maxPositionMs = maxPositionMs.coerceIn(0, playedCap),
            status = status,
            confirmRule = confirmRule,
            playerPackage = "com.spotify.music",
            appVersion = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
        ))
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
