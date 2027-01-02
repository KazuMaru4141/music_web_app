package com.kazmaru.musicwidget

import android.content.ComponentName
import android.content.Context
import android.service.notification.NotificationListenerService
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

// The in-process watchdog Handler dies with the process: after a long
// idle gap (overnight) the listener stays unbound and nothing rescans,
// so the next morning's playback goes undetected. WorkManager survives
// process death, so a 15-minute periodic job revives the listener:
// scan directly when connected, otherwise ask the system to rebind.
class ScrobblerReviveWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val svc = ScrobblerService.instance
        if (svc != null && ScrobblerService.isConnected) {
            svc.scanActiveSessions("worker")
        } else {
            try {
                NotificationListenerService.requestRebind(
                    ComponentName(applicationContext, ScrobblerService::class.java))
                applicationContext.getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
                    .edit()
                    .putLong("last_rebind_at", System.currentTimeMillis())
                    .putString("last_rebind_reason", "worker")
                    .apply()
            } catch (e: Exception) {
                // Best effort; the next periodic run retries.
            }
        }
        return Result.success()
    }

    companion object {
        private const val WORK_NAME = "scrobbler-revive"

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<ScrobblerReviveWorker>(
                15, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }
}
