package com.kazmaru.musicwidget

import android.content.Context
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CalendarContract
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import android.os.Bundle
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val D_BG = Color(0xFF171310)
private val D_FG = Color(0xFFF5EFE6)
private val D_CARD = Color(0xFF26221E)
private const val API_BASE = "https://music-web-app-kappa.vercel.app"

class DashboardActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(background = D_BG, surface = D_CARD, onBackground = D_FG, onSurface = D_FG)) {
                Surface(modifier = Modifier.fillMaxSize(), color = D_BG) { Dashboard(this) }
            }
        }
    }
}

@Composable
fun Dashboard(context: Context) {
    var tab by remember { mutableStateOf("home") }
    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    if (landscape) {
        Row(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxHeight()) { DashboardBody(context, tab) }
            DashboardTabs(tab) { tab = it }
        }
    } else {
        Column(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxWidth()) { DashboardBody(context, tab) }
            DashboardTabs(tab) { tab = it }
        }
    }
}

@Composable
fun DashboardTabs(tab: String, onSelect: (String) -> Unit) {
    val items = listOf("home" to "ホーム", "music" to "音楽", "deepdive" to "DeepDive")
    Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { (key, label) ->
            val selected = tab == key
            Box(
                Modifier.background(if (selected) D_FG else D_CARD, RoundedCornerShape(999.dp))
                    .clickable { onSelect(key) }.padding(horizontal = 16.dp, vertical = 8.dp)
            ) { Text(label, color = if (selected) D_BG else D_FG, fontWeight = FontWeight.Bold) }
        }
    }
}

@Composable
fun DashboardBody(context: Context, tab: String) {
    when (tab) {
        "music" -> MusicTab()
        "deepdive" -> AndroidView(factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                webViewClient = WebViewClient()
                loadUrl(API_BASE)
            }
        }, modifier = Modifier.fillMaxSize())
        else -> HomeTab(context)
    }
}

@Composable
fun HomeTab(context: Context) {
    var now by remember { mutableStateOf(Date()) }
    LaunchedEffect(Unit) { while (true) { now = Date(); delay(10_000) } }
    val prefs = remember { context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE) }
    val categories = remember {
        prefs.getString("tabs", null)?.split(",")?.filter { it.isNotBlank() }?.takeIf { it.isNotEmpty() }
            ?: DEFAULT_CATEGORIES.keys.toList()
    }
    var category by remember { mutableStateOf(categories.first()) }
    var schedule by remember { mutableStateOf("読み込み中…") }
    LaunchedEffect(Unit) {
        schedule = withContext(Dispatchers.IO) { loadTodaySchedule(context) }
    }
    val apps = remember(category) {
        val saved = prefs.getString("apps_$category", null)
        if (saved.isNullOrBlank()) DEFAULT_CATEGORIES[category] ?: emptyList()
        else saved.split(",").filter { it.isNotBlank() }.map { AppEntry(it, it) }
    }
    Column(Modifier.fillMaxSize().padding(20.dp)) {
        Text(SimpleDateFormat("HH:mm", Locale.JAPAN).format(now), fontSize = 56.sp, fontWeight = FontWeight.ExtraBold, color = D_FG)
        Text(SimpleDateFormat("M月d日(E)", Locale.JAPAN).format(now), color = D_FG.copy(alpha = 0.8f))
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            DashCard("天気", "接続先未定", Modifier.weight(1f))
            DashCard("今日の予定", schedule, Modifier.weight(1f))
            DashCard("歩数・体重", "連携予定", Modifier.weight(1f))
        }
        Spacer(Modifier.weight(1f))
        LazyVerticalGrid(columns = GridCells.Fixed(4), modifier = Modifier.wrapContentHeight().fillMaxWidth(0.62f).align(Alignment.Start),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            items(apps) { app -> DashAppCell(context, app) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            categories.forEach { c ->
                val selected = category == c
                Box(Modifier.background(if (selected) D_FG else D_CARD, RoundedCornerShape(999.dp))
                    .clickable { category = c }.padding(horizontal = 14.dp, vertical = 7.dp)) {
                    Text(c, color = if (selected) D_BG else D_FG, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
            }
        }
    }
}

@Composable
fun DashCard(title: String, body: String, modifier: Modifier = Modifier) {
    Column(modifier.background(D_CARD, RoundedCornerShape(16.dp)).padding(14.dp)) {
        Text(title, color = D_FG.copy(alpha = 0.7f), fontSize = 12.sp, fontWeight = FontWeight.Bold)
        Text(body, color = D_FG, fontSize = 15.sp)
    }
}

@Composable
fun DashAppCell(context: Context, app: AppEntry) {
    val bmp = remember(app.pkg) { monoIcon(context, app.pkg) }
    Column(horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.clickable {
            val intent = context.packageManager.getLaunchIntentForPackage(app.pkg)
            if (intent != null) { intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); context.startActivity(intent) }
        }) {
        if (bmp != null) Image(bmp.asImageBitmap(), contentDescription = app.label, modifier = Modifier.size(52.dp))
        else Box(Modifier.size(52.dp).background(D_CARD, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
            Text(app.label.take(1), color = D_FG, fontWeight = FontWeight.Bold)
        }
        Text(app.label, color = D_FG.copy(alpha = 0.85f), fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
fun MusicTab() {
    var text by remember { mutableStateOf("読み込み中…") }
    LaunchedEffect(Unit) {
        text = withContext(Dispatchers.IO) {
            val sb = StringBuilder()
            runCatching {
                val picks = JSONObject(fetchJson("$API_BASE/api/daily-picks")).optJSONArray("picks")
                sb.append("今日の1枚\n")
                if (picks != null) for (i in 0 until picks.length()) {
                    val o = picks.getJSONObject(i)
                    sb.append("・").append(o.optString("artist_name")).append("『").append(o.optString("title")).append("』\n")
                }
                sb.append("\n")
            }.onFailure { sb.append("今日の1枚: 取得失敗\n\n") }
            runCatching {
                val rel = JSONObject(fetchJson("$API_BASE/api/upcoming")).optJSONArray("releases")
                sb.append("これからの発売予定\n")
                if (rel != null) for (i in 0 until minOf(rel.length(), 10)) {
                    val o = rel.getJSONObject(i)
                    sb.append("・").append(o.optString("release_date")).append(" ")
                        .append(o.optString("artist_name")).append("『").append(o.optString("title")).append("』\n")
                }
            }.onFailure { sb.append("発売予定: 取得失敗") }
            sb.toString()
        }
    }
    Column(Modifier.fillMaxSize().padding(20.dp).verticalScroll(rememberScrollState())) {
        Text("音楽", fontSize = 32.sp, fontWeight = FontWeight.ExtraBold, color = D_FG)
        Spacer(Modifier.height(12.dp))
        Text(text, color = D_FG, fontSize = 13.sp)
    }
}

private fun fetchJson(url: String): String {
    val conn = URL(url).openConnection() as HttpURLConnection
    conn.connectTimeout = 8000; conn.readTimeout = 8000
    return conn.inputStream.bufferedReader().use { it.readText() }
}


private fun loadTodaySchedule(context: Context): String {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) {
        (context as? ComponentActivity)?.let {
            ActivityCompat.requestPermissions(it, arrayOf(Manifest.permission.READ_CALENDAR), 1001)
        }
        return "カレンダー権限を許可してね"
    }
    val start = java.util.Calendar.getInstance().apply {
        set(java.util.Calendar.HOUR_OF_DAY, 0); set(java.util.Calendar.MINUTE, 0); set(java.util.Calendar.SECOND, 0)
    }.timeInMillis
    val end = start + 24 * 60 * 60 * 1000
    val uri = CalendarContract.Instances.CONTENT_URI.buildUpon()
        .appendPath(start.toString()).appendPath(end.toString()).build()
    val cursor = context.contentResolver.query(uri,
        arrayOf(CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.ALL_DAY),
        null, null, CalendarContract.Instances.BEGIN + " ASC") ?: return "予定なし"
    val lines = mutableListOf<String>()
    cursor.use {
        while (it.moveToNext() && lines.size < 4) {
            val title = it.getString(0) ?: continue
            val begin = it.getLong(1)
            val allDay = it.getInt(2) == 1
            val time = if (allDay) "終日" else SimpleDateFormat("HH:mm", Locale.JAPAN).format(Date(begin))
            lines.add("$time $title")
        }
    }
    return if (lines.isEmpty()) "予定なし" else lines.joinToString("\n")
}
