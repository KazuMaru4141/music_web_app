package com.kazmaru.musicwidget

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

private const val BASE = "https://music-web-app-kappa.vercel.app"
private const val CONNECT_TIMEOUT_MS = 5_000
private const val READ_TIMEOUT_MS = 10_000
private const val BEST_COUNT = 50

private val TAB_KEY = stringPreferencesKey("tab")
private val YEAR_KEY = intPreferencesKey("year")
private val MSG_KEY = stringPreferencesKey("last_msg")
private val YEARS = listOf(2026, 2007, 1997)

private val BG = Color(0xFF171310)
private val FG = Color(0xFFF5EFE6)
private val MUTED = Color(0xFFB8B0A1)
private val CHIP = Color(0xFF2A241E)

data class BestAlbum(val name: String, val artist: String, val score: Double, val image: Bitmap?)
data class Upcoming(val artist: String, val title: String, val date: String, val note: String?)
data class DailyPick(val kind: String, val artist: String, val title: String, val albumId: String?)
data class FridayState(
    val week: String,
    val done: Int,
    val total: Int,
    val nextId: Int,
    val nextArtist: String,
    val nextTitle: String,
    val nextAlbumId: String?,
)

class MusicWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = MusicWidget()
}

class MusicWidget : GlanceAppWidget() {
    override val stateDefinition = PreferencesGlanceStateDefinition

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val cacheDir = context.cacheDir
        provideContent {
            val prefs = currentState<Preferences>()
            val tab = prefs[TAB_KEY] ?: "best"
            val year = prefs[YEAR_KEY] ?: 2026
            WidgetBody(tab, year, prefs[MSG_KEY], cacheDir)
        }
    }
}

class OpenUrlAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val url = parameters[ActionParameters.Key<String>("url")] ?: return
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }
}

class PostAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val path = parameters[ActionParameters.Key<String>("path")] ?: return
        val body = parameters[ActionParameters.Key<String>("body")] ?: "{}"
        val label = when {
            path.contains("queue") -> "キュー"
            path.contains("album-tank") -> "Tank"
            path.contains("checklist") -> "スキップ"
            else -> "送信"
        }
        val msg = withContext(Dispatchers.IO) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(BASE + path).openConnection() as HttpURLConnection).apply {
                    connectTimeout = CONNECT_TIMEOUT_MS
                    readTimeout = READ_TIMEOUT_MS
                    requestMethod = if (path.contains("checklist")) "PATCH" else "POST"
                    setRequestProperty("Content-Type", "application/json")
                    doOutput = true
                }
                conn.outputStream.use { it.write(body.toByteArray()) }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
                when {
                    code !in 200..299 -> "$label: エラー $code"
                    path.contains("queue") -> {
                        val n = JSONObject(text).optInt("queued")
                        "キューに${n}曲追加したよ"
                    }
                    path.contains("album-tank") -> {
                        val n = JSONObject(text).optInt("total_added")
                        if (n > 0) "Tankに${n}曲追加したよ" else "Tank: 追加対象なし（再生済み等）"
                    }
                    else -> "$label したよ"
                }
            } catch (e: Exception) {
                "$label: 通信エラー"
            } finally {
                conn?.disconnect()
            }
        }
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
            prefs.toMutablePreferences().apply { this[MSG_KEY] = msg }
        }
        MusicWidget().update(context, glanceId)
    }
}

class SetTabAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val tab = parameters[ActionParameters.Key<String>("tab")] ?: return
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
            prefs.toMutablePreferences().apply {
                this[TAB_KEY] = tab
                remove(MSG_KEY)
            }
        }
        MusicWidget().update(context, glanceId)
    }
}

class SetYearAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val year = parameters[ActionParameters.Key<Int>("year")] ?: return
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
            prefs.toMutablePreferences().apply {
                this[YEAR_KEY] = year
                remove(MSG_KEY)
            }
        }
        MusicWidget().update(context, glanceId)
    }
}

@Composable
private fun Chip(label: String, selected: Boolean, modifier: GlanceModifier) {
    Text(
        text = label,
        style = TextStyle(
            color = ColorProvider(if (selected) BG else FG),
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
        ),
        modifier = modifier
            .background(if (selected) FG else CHIP)
            .cornerRadius(999.dp)
            .padding(horizontal = 10.dp, vertical = 4.dp),
    )
}

@Composable
private fun WidgetBody(tab: String, year: Int, lastMsg: String?, cacheDir: File) {
    var best by remember { mutableStateOf<List<BestAlbum>>(emptyList()) }
    var upcoming by remember { mutableStateOf<List<Upcoming>>(emptyList()) }
    var picks by remember { mutableStateOf<List<DailyPick>>(emptyList()) }
    var friday by remember { mutableStateOf<FridayState?>(null) }
    var loading by remember { mutableStateOf(true) }

    LaunchedEffect(tab, year) {
        loading = true
        when (tab) {
            "best" -> best = fetchBest(year, BEST_COUNT, cacheDir)
            "upcoming" -> upcoming = fetchUpcoming()
            "today" -> picks = fetchDailyPicks()
            "friday" -> friday = fetchFriday()
        }
        loading = false
    }

    Column(
        modifier = GlanceModifier.fillMaxSize().background(BG).cornerRadius(16.dp).padding(12.dp)
    ) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Chip("🏆", tab == "best", GlanceModifier.clickable(
                actionRunCallback<SetTabAction>(actionParametersOf(ActionParameters.Key<String>("tab") to "best"))
            ))
            Spacer(GlanceModifier.width(6.dp))
            Chip("📅", tab == "upcoming", GlanceModifier.clickable(
                actionRunCallback<SetTabAction>(actionParametersOf(ActionParameters.Key<String>("tab") to "upcoming"))
            ))
            Spacer(GlanceModifier.width(6.dp))
            Chip("🎧 今日", tab == "today", GlanceModifier.clickable(
                actionRunCallback<SetTabAction>(actionParametersOf(ActionParameters.Key<String>("tab") to "today"))
            ))
            Spacer(GlanceModifier.width(6.dp))
            Chip("📋 金曜", tab == "friday", GlanceModifier.clickable(
                actionRunCallback<SetTabAction>(actionParametersOf(ActionParameters.Key<String>("tab") to "friday"))
            ))
            Spacer(GlanceModifier.defaultWeight())
            Text(
                text = "発掘へ",
                style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp),
                modifier = GlanceModifier.clickable(
                    actionRunCallback<OpenUrlAction>(actionParametersOf(ActionParameters.Key<String>("url") to "$BASE/discover"))
                ),
            )
        }
        if (!lastMsg.isNullOrEmpty()) {
            Spacer(GlanceModifier.height(6.dp))
            Text(lastMsg, style = TextStyle(color = ColorProvider(Color(0xFF8FE3B0)), fontSize = 15.sp, fontWeight = FontWeight.Bold))
        }
        Spacer(GlanceModifier.height(8.dp))

        when (tab) {
            "best" -> {
                Row {
                    YEARS.forEach { y ->
                        Chip("$y", y == year, GlanceModifier.clickable(
                            actionRunCallback<SetYearAction>(actionParametersOf(ActionParameters.Key<Int>("year") to y))
                        ))
                        Spacer(GlanceModifier.width(6.dp))
                    }
                }
                Spacer(GlanceModifier.height(8.dp))
                if (loading && best.isEmpty()) {
                    Text("読み込み中…", style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp))
                } else {
                    LazyColumn(modifier = GlanceModifier.defaultWeight()) {
                        itemsIndexed(best) { i, a ->
                            Row(
                                modifier = GlanceModifier.fillMaxWidth().padding(vertical = 3.dp)
                                    .clickable(actionRunCallback<OpenUrlAction>(actionParametersOf(ActionParameters.Key<String>("url") to "$BASE/best"))),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("${i + 1}", style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp, fontWeight = FontWeight.Bold))
                                Spacer(GlanceModifier.width(8.dp))
                                if (a.image != null) {
                                    Image(
                                        provider = ImageProvider(a.image),
                                        contentDescription = a.name,
                                        contentScale = ContentScale.Crop,
                                        modifier = GlanceModifier.size(44.dp).cornerRadius(6.dp),
                                    )
                                    Spacer(GlanceModifier.width(8.dp))
                                }
                                Column(modifier = GlanceModifier.defaultWeight()) {
                                    Text(a.name, maxLines = 1, style = TextStyle(color = ColorProvider(FG), fontSize = 17.sp, fontWeight = FontWeight.Bold))
                                    Text(a.artist, maxLines = 1, style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp))
                                }
                                Text(
                                    "★${"%.1f".format(a.score)}",
                                    style = TextStyle(color = ColorProvider(FG), fontSize = 16.sp, fontWeight = FontWeight.Bold),
                                )
                            }
                        }
                    }
                }
            }

            "upcoming" -> {
                if (loading && upcoming.isEmpty()) {
                    Text("読み込み中…", style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp))
                } else if (upcoming.isEmpty()) {
                    Text("発売予定なし", style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp))
                } else {
                    LazyColumn(modifier = GlanceModifier.defaultWeight()) {
                        items(upcoming) { r ->
                            Row(
                                modifier = GlanceModifier.fillMaxWidth().padding(vertical = 3.dp)
                                    .clickable(actionRunCallback<OpenUrlAction>(actionParametersOf(ActionParameters.Key<String>("url") to "$BASE/discover"))),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(r.date.drop(5), style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp, fontWeight = FontWeight.Bold))
                                Spacer(GlanceModifier.width(8.dp))
                                Column(modifier = GlanceModifier.defaultWeight()) {
                                    Text(
                                        r.title + if (r.note == "目玉") " ⭐" else "",
                                        maxLines = 1,
                                        style = TextStyle(color = ColorProvider(FG), fontSize = 17.sp, fontWeight = FontWeight.Bold),
                                    )
                                    Text(r.artist, maxLines = 1, style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp))
                                }
                            }
                        }
                    }
                }
            }

            "today" -> {
                if (loading && picks.isEmpty()) {
                    Text("読み込み中…", style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp))
                } else if (picks.isEmpty()) {
                    Text("今日のピックはまだありません", style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp))
                } else {
                    picks.forEach { pick ->
                        Column(modifier = GlanceModifier.fillMaxWidth().padding(vertical = 4.dp)) {
                            Text(
                                (if (pick.kind == "relisten") "聴き込み直し " else "新規 ") + pick.title,
                                maxLines = 1,
                                style = TextStyle(color = ColorProvider(FG), fontSize = 17.sp, fontWeight = FontWeight.Bold),
                            )
                            Text(pick.artist, maxLines = 1, style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp))
                            if (pick.albumId != null) {
                                Spacer(GlanceModifier.height(4.dp))
                                Row {
                                    Chip("キュー", false, GlanceModifier.clickable(
                                        actionRunCallback<PostAction>(actionParametersOf(
                                            ActionParameters.Key<String>("path") to "/api/player/queue",
                                            ActionParameters.Key<String>("body") to JSONObject().put("album_id", pick.albumId).toString(),
                                        ))
                                    ))
                                    Spacer(GlanceModifier.width(6.dp))
                                    Chip("Tank", false, GlanceModifier.clickable(
                                        actionRunCallback<PostAction>(actionParametersOf(
                                            ActionParameters.Key<String>("path") to "/api/album-tank",
                                            ActionParameters.Key<String>("body") to JSONObject().put("album_ids", JSONArray().put(pick.albumId)).toString(),
                                        ))
                                    ))
                                }
                            }
                        }
                    }
                }
            }

            "friday" -> {
                val f = friday
                if (loading && f == null) {
                    Text("読み込み中…", style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp))
                } else if (f == null) {
                    Text("読み込みに失敗しました", style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp))
                } else {
                    Text(
                        "消化 ${f.done} / ${f.total}",
                        style = TextStyle(color = ColorProvider(MUTED), fontSize = 16.sp, fontWeight = FontWeight.Bold),
                    )
                    Spacer(GlanceModifier.height(6.dp))
                    if (f.nextId > 0) {
                        Text("次に聴く1枚", style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp))
                        Text(f.nextTitle, maxLines = 2, style = TextStyle(color = ColorProvider(FG), fontSize = 16.sp, fontWeight = FontWeight.Bold))
                        Text(f.nextArtist, maxLines = 1, style = TextStyle(color = ColorProvider(MUTED), fontSize = 17.sp))
                        Spacer(GlanceModifier.height(6.dp))
                        Row {
                            if (f.nextAlbumId != null) {
                                Chip("キュー", false, GlanceModifier.clickable(
                                    actionRunCallback<PostAction>(actionParametersOf(
                                        ActionParameters.Key<String>("path") to "/api/player/queue",
                                        ActionParameters.Key<String>("body") to JSONObject().put("album_id", f.nextAlbumId).toString(),
                                    ))
                                ))
                                Spacer(GlanceModifier.width(6.dp))
                                Chip("Tank", false, GlanceModifier.clickable(
                                    actionRunCallback<PostAction>(actionParametersOf(
                                        ActionParameters.Key<String>("path") to "/api/album-tank",
                                        ActionParameters.Key<String>("body") to JSONObject().put("album_ids", JSONArray().put(f.nextAlbumId)).toString(),
                                    ))
                                ))
                                Spacer(GlanceModifier.width(6.dp))
                            }
                            Chip("スキップ", false, GlanceModifier.clickable(
                                actionRunCallback<PostAction>(actionParametersOf(
                                    ActionParameters.Key<String>("path") to "/api/checklist",
                                    ActionParameters.Key<String>("body") to JSONObject().put("id", f.nextId).put("skip", true).toString(),
                                ))
                            ))
                        }
                    } else {
                        Text("今週分は消化済み 🎉", style = TextStyle(color = ColorProvider(FG), fontSize = 17.sp, fontWeight = FontWeight.Bold))
                    }
                }
            }
        }
    }
}

private suspend fun fetchJson(url: String): JSONObject? = withContext(Dispatchers.IO) {
    var conn: HttpURLConnection? = null
    try {
        conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            requestMethod = "GET"
        }
        if (conn.responseCode !in 200..299) return@withContext null
        val text = conn.inputStream.bufferedReader().use { it.readText() }
        JSONObject(text)
    } catch (e: Exception) {
        null
    } finally {
        conn?.disconnect()
    }
}

private suspend fun fetchCoverBitmap(url: String, cacheDir: File): Bitmap? = withContext(Dispatchers.IO) {
    val file = File(cacheDir, "cover_${url.hashCode()}.png")
    if (file.exists()) {
        BitmapFactory.decodeFile(file.absolutePath)?.let { return@withContext it }
    }
    var conn: HttpURLConnection? = null
    try {
        conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
        }
        if (conn.responseCode !in 200..299) return@withContext null
        val raw = conn.inputStream.use { BitmapFactory.decodeStream(it) } ?: return@withContext null
        val scaled = Bitmap.createScaledBitmap(raw, 96, 96, true)
        if (scaled !== raw) raw.recycle()
        runCatching {
            file.outputStream().use { scaled.compress(Bitmap.CompressFormat.PNG, 90, it) }
        }
        scaled
    } catch (e: Exception) {
        null
    } finally {
        conn?.disconnect()
    }
}

private suspend fun fetchBest(year: Int, count: Int, cacheDir: File): List<BestAlbum> = coroutineScope {
    val json = fetchJson("$BASE/api/best?year=$year") ?: return@coroutineScope emptyList()
    val albums = json.optJSONArray("albums") ?: return@coroutineScope emptyList()
    val limit = minOf(count, albums.length())
    (0 until limit).map { i ->
        val a = albums.getJSONObject(i)
        async {
            val imageUrl = a.optString("image")
            val image = if (i < 10 && imageUrl.isNotEmpty()) fetchCoverBitmap(imageUrl, cacheDir) else null
            BestAlbum(a.optString("name"), a.optString("artist"), a.optDouble("score"), image)
        }
    }.awaitAll()
}

private suspend fun fetchUpcoming(): List<Upcoming> {
    val json = fetchJson("$BASE/api/upcoming?days=90") ?: return emptyList()
    val releases = json.optJSONArray("releases") ?: return emptyList()
    val out = mutableListOf<Upcoming>()
    for (i in 0 until minOf(6, releases.length())) {
        val r = releases.getJSONObject(i)
        out.add(
            Upcoming(
                r.optString("artist_name"),
                r.optString("title"),
                r.optString("release_date"),
                r.optString("note").ifEmpty { null },
            )
        )
    }
    return out
}

private suspend fun fetchDailyPicks(): List<DailyPick> {
    val json = fetchJson("$BASE/api/daily-picks") ?: return emptyList()
    val picks = json.optJSONArray("picks") ?: return emptyList()
    val out = mutableListOf<DailyPick>()
    for (i in 0 until picks.length()) {
        val p = picks.getJSONObject(i)
        out.add(
            DailyPick(
                p.optString("kind"),
                p.optString("artist_name"),
                p.optString("title"),
                p.optString("spotify_album_id").ifEmpty { null },
            )
        )
    }
    return out
}

private suspend fun fetchFriday(): FridayState? {
    val json = fetchJson("$BASE/api/checklist") ?: return null
    val weeks = json.optJSONArray("weeks") ?: return null
    if (weeks.length() == 0) return null
    val w = weeks.getJSONObject(0)
    val items = json.optJSONArray("items")
    var nextId = 0
    var nextArtist = ""
    var nextTitle = ""
    var nextAlbumId: String? = null
    if (items != null) {
        for (i in 0 until items.length()) {
            val it = items.getJSONObject(i)
            if (!it.optBoolean("heard") && !it.optBoolean("skip") && it.optString("rating").isEmpty()) {
                nextId = it.optInt("id")
                nextArtist = it.optString("artist")
                nextTitle = it.optString("title")
                nextAlbumId = it.optString("spotify_album_id").ifEmpty { null }
                break
            }
        }
    }
    return FridayState(
        json.optString("week"),
        w.optInt("done"),
        w.optInt("total"),
        nextId, nextArtist, nextTitle, nextAlbumId,
    )
}