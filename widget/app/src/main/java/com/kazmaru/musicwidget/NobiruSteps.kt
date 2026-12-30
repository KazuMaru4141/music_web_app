package com.kazmaru.musicwidget

import android.app.Activity
import android.content.Context
import android.os.Bundle
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.appwidget.updateAll
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * 「のびるコロンボ＆ココア」用の実歩数取得。
 *
 * 正のソースはスマホ本体（com.android.healthconnect.phone. で始まる
 * dataOrigin。2026-12-29実機確認で特定）に絞る。前面読み取りのみで、
 * バックグラウンド権限・SDK引き上げは使わない。ウィジェットからの
 * 更新はタップ→前面アクティビティ（[StepsRefreshActivity]）経由。
 */

internal val NOBIRU_STEPS_KEY = intPreferencesKey("nobiru_steps")
internal val NOBIRU_UPDATED_KEY = stringPreferencesKey("nobiru_updated")
internal val NOBIRU_MESSAGE_KEY = stringPreferencesKey("nobiru_message")

private const val PHONE_SOURCE_PREFIX = "com.android.healthconnect.phone."
private val STEPS_PERMISSION = HealthPermission.getReadPermission(StepsRecord::class)

data class NobiruStepsResult(
    val steps: Int?,      // null = 取得できなかった
    val message: String,  // 表示用（取得時刻 or 理由）
)

suspend fun fetchPhoneSteps(context: Context): NobiruStepsResult {
    when (HealthConnectClient.getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> Unit
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ->
            return NobiruStepsResult(null, "Health Connectの更新が必要だよ")
        else -> return NobiruStepsResult(null, "この端末ではHealth Connectが使えないみたい")
    }
    val client = HealthConnectClient.getOrCreate(context)
    val granted = try {
        client.permissionController.getGrantedPermissions()
    } catch (e: Exception) {
        emptySet()
    }
    if (STEPS_PERMISSION !in granted) {
        return NobiruStepsResult(null, "歩数の権限がまだだよ。アプリの設定画面で「歩数ソースを確認」を押して許可してね")
    }

    val zone = ZoneId.systemDefault()
    val startOfDay = LocalDate.now(zone).atStartOfDay(zone).toInstant()
    val range = TimeRangeFilter.between(startOfDay, Instant.now())

    // 今日のレコードからスマホ本体ソースのパッケージ名を特定する
    var phonePackage: String? = null
    var pageToken: String? = null
    do {
        val response = client.readRecords(
            ReadRecordsRequest(
                recordType = StepsRecord::class,
                timeRangeFilter = range,
                pageToken = pageToken,
            )
        )
        if (phonePackage == null) {
            phonePackage = response.records
                .map { it.metadata.dataOrigin.packageName }
                .firstOrNull { it.startsWith(PHONE_SOURCE_PREFIX) }
        }
        pageToken = response.pageToken
    } while (pageToken != null && phonePackage == null)

    if (phonePackage == null) {
        return NobiruStepsResult(null, "今日の歩数がまだ記録されてないみたい")
    }
    val steps = client.aggregate(
        AggregateRequest(
            metrics = setOf(StepsRecord.COUNT_TOTAL),
            timeRangeFilter = range,
            dataOriginFilter = setOf(DataOrigin(phonePackage)),
        )
    )[StepsRecord.COUNT_TOTAL] ?: 0L
    val timeText = LocalTime.now(zone).format(DateTimeFormatter.ofPattern("HH:mm"))
    return NobiruStepsResult(steps.toInt(), "$timeText 更新")
}

/** 取得結果をウィジェット状態へ書き込み、全ランチャーウィジェットを更新する。 */
suspend fun refreshNobiruSteps(context: Context) {
    val result = try {
        fetchPhoneSteps(context)
    } catch (e: Exception) {
        NobiruStepsResult(null, "歩数を取得できなかったよ（${e.javaClass.simpleName}）")
    }
    // GlanceId を個別に持たないため、updateAll 前に全IDへ書く形は取らず、
    // 状態はウィジェットごとの Preferences に保持する。ここでは
    // LauncherWidget の全インスタンスへ同じ値を書き込む。
    val manager = androidx.glance.appwidget.GlanceAppWidgetManager(context)
    val ids = manager.getGlanceIds(LauncherWidget::class.java)
    for (id in ids) {
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, id) { prefs ->
            prefs.toMutablePreferences().apply {
                if (result.steps != null) {
                    this[NOBIRU_STEPS_KEY] = result.steps
                    this[NOBIRU_UPDATED_KEY] = result.message
                    remove(NOBIRU_MESSAGE_KEY)
                } else {
                    this[NOBIRU_MESSAGE_KEY] = result.message
                }
            }
        }
    }
    LauncherWidget().updateAll(context)
}

/**
 * ウィジェットの🐾タブをタップしたときに前面で歩数を読み直すための
 * 透明アクティビティ。読み終わったらすぐ閉じる。
 */
class StepsRefreshActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CoroutineScope(Dispatchers.Main).launch {
            try {
                refreshNobiruSteps(applicationContext)
            } catch (e: Exception) {
                // 失敗してもウィジェット側の前回表示を残す
            }
            finish()
        }
    }
}
