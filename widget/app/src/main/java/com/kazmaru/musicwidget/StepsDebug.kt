package com.kazmaru.musicwidget

import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.records.metadata.DataOrigin
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.launch

private val STEPS_READ_PERMISSION = HealthPermission.getReadPermission(StepsRecord::class)

/**
 * Health Connectの歩数ソース特定用の仮置きデバッグ表示。
 * 今日のStepsRecordからdataOrigin（パッケージ名）一覧を拾い、
 * ソースごとにaggregate + dataOriginFilterで集計して表示する。
 * 前面読み取りのみ（バックグラウンド権限は使わない）。
 */
@Composable
fun StepsDebugSection(context: Context) {
    var result by remember { mutableStateOf("") }
    var running by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun runDump() {
        running = true
        scope.launch {
            result = try {
                dumpStepsBySource(context)
            } catch (e: Exception) {
                "エラー: ${e.javaClass.simpleName}: ${e.message}"
            }
            running = false
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        remember { PermissionController.createRequestPermissionResultContract() }
    ) { granted ->
        if (STEPS_READ_PERMISSION in granted) {
            runDump()
        } else {
            result = "歩数の読み取り権限が許可されなかったよ。Health Connectの設定でこのアプリに歩数の読み取りを許可してから、もう一度押してね。"
        }
    }

    Column {
        Text("歩数ソース確認（Health Connect）", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        Button(
            enabled = !running,
            onClick = {
                when (HealthConnectClient.getSdkStatus(context)) {
                    HealthConnectClient.SDK_AVAILABLE -> {
                        scope.launch {
                            val granted = try {
                                HealthConnectClient.getOrCreate(context)
                                    .permissionController.getGrantedPermissions()
                            } catch (e: Exception) {
                                emptySet()
                            }
                            if (STEPS_READ_PERMISSION in granted) {
                                runDump()
                            } else {
                                permissionLauncher.launch(setOf(STEPS_READ_PERMISSION))
                            }
                        }
                    }
                    HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ->
                        result = "Health Connectの更新が必要だよ。PlayストアでHealth Connectを更新してから、もう一度押してね。"
                    else ->
                        result = "この端末ではHealth Connectが使えないみたい。"
                }
            },
        ) { Text(if (running) "確認中…" else "歩数ソースを確認") }
        if (result.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(result, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

private suspend fun dumpStepsBySource(context: Context): String {
    val client = HealthConnectClient.getOrCreate(context)
    val zone = ZoneId.systemDefault()
    val startOfDay = LocalDate.now(zone).atStartOfDay(zone).toInstant()
    val now = Instant.now()
    val range = TimeRangeFilter.between(startOfDay, now)

    // 今日のレコードからdataOrigin一覧を拾う（ページングあり）
    val origins = linkedSetOf<String>()
    var recordCount = 0
    var pageToken: String? = null
    do {
        val response = client.readRecords(
            ReadRecordsRequest(
                recordType = StepsRecord::class,
                timeRangeFilter = range,
                pageToken = pageToken,
            )
        )
        recordCount += response.records.size
        response.records.forEach { origins.add(it.metadata.dataOrigin.packageName) }
        pageToken = response.pageToken
    } while (pageToken != null)

    val timeText = LocalTime.now(zone).format(DateTimeFormatter.ofPattern("HH:mm:ss"))
    if (origins.isEmpty()) {
        return "取得時刻 $timeText\n今日の歩数レコードがHealth Connectに無いよ（レコード0件）。"
    }

    val total = client.aggregate(
        AggregateRequest(metrics = setOf(StepsRecord.COUNT_TOTAL), timeRangeFilter = range)
    )[StepsRecord.COUNT_TOTAL] ?: 0L

    val lines = mutableListOf<String>()
    lines.add("取得時刻 $timeText（レコード${recordCount}件）")
    lines.add("全体の合算: $total 歩")
    for (pkg in origins.sorted()) {
        val steps = client.aggregate(
            AggregateRequest(
                metrics = setOf(StepsRecord.COUNT_TOTAL),
                timeRangeFilter = range,
                dataOriginFilter = setOf(DataOrigin(pkg)),
            )
        )[StepsRecord.COUNT_TOTAL] ?: 0L
        lines.add("$pkg : $steps 歩")
    }
    lines.add("歩数アプリの表示と近い値のソースが、正しい歩数ソースだよ。")
    return lines.joinToString("\n")
}
