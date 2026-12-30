package com.kazmaru.musicwidget

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.layout.size
import androidx.glance.layout.ContentScale
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.state.GlanceStateDefinition
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import androidx.compose.ui.graphics.Color
import androidx.glance.appwidget.updateAll
import androidx.glance.appwidget.state.updateAppWidgetState

// ---------------------------------------------------------------------------
// Launcher widget (trial): translucent dark x monochrome, 4 category tabs.
// App list is provisional (mock-based); edit DEFAULT_CATEGORIES to swap apps.
// Package names are launch targets; uninstalled apps simply do nothing.
// ---------------------------------------------------------------------------

private val TAB_KEY = stringPreferencesKey("launcher_tab")

data class AppEntry(val label: String, val pkg: String)

val DEFAULT_CATEGORIES: Map<String, List<AppEntry>> = linkedMapOf(
    "決済" to listOf(
        AppEntry("PayPay", "jp.ne.paypay.android.app"),
        AppEntry("楽天ペイ", "jp.co.rakuten.pay"),
        AppEntry("d払い", "com.nttdocomo.android.dpayment"),
        AppEntry("au PAY", "jp.auone.wallet"),
        AppEntry("メルペイ", "com.kouzoh.mercari"),
        AppEntry("モバイルSuica", "com.mobilesuica.mobilesuica"),
        AppEntry("iD", "com.id_creditcard"),
        AppEntry("QUICPay", "com.jcb.myjcb"),
        AppEntry("楽天Edy", "jp.rakuten.edy.app"),
        AppEntry("WAON", "jp.aeon.waon"),
    ),
    "金融" to listOf(
        AppEntry("楽天銀行", "jp.co.rakuten_bank.rakutenbank"),
        AppEntry("住信SBI", "jp.co.netbk.smartphoneapp"),
        AppEntry("三菱UFJ", "jp.mufg.bk.applisp"),
        AppEntry("ゆうちょ", "jp.japanpost.jp_bank"),
        AppEntry("楽天証券", "jp.co.rakuten_sec.ist"),
        AppEntry("SBI証券", "jp.co.sbisec.android.stock"),
        AppEntry("MoneyForward", "com.moneyforward.moneyforward"),
        AppEntry("家計簿", "net.zaim.beta"),
        AppEntry("PayPay銀行", "jp.co.japannetbank.smartphoneapp"),
        AppEntry("イオン銀行", "jp.co.aeonbank.aeonbank"),
    ),
    "エンタメ" to listOf(
        AppEntry("Spotify", "com.spotify.music"),
        AppEntry("YouTube", "com.google.android.youtube"),
        AppEntry("Netflix", "com.netflix.mediaclient"),
        AppEntry("Prime Video", "com.amazon.avod.thirdpartyclient"),
        AppEntry("X", "com.twitter.android"),
        AppEntry("Instagram", "com.instagram.android"),
        AppEntry("LINE", "jp.naver.line.android"),
        AppEntry("Kindle", "com.amazon.kindle"),
        AppEntry("TVer", "jp.tver.app"),
        AppEntry("radiko", "jp.radiko.Player"),
    ),
    "ツール" to listOf(
        AppEntry("Gmail", "com.google.android.gm"),
        AppEntry("カレンダー", "com.google.android.calendar"),
        AppEntry("マップ", "com.google.android.apps.maps"),
        AppEntry("Chrome", "com.android.chrome"),
        AppEntry("Obsidian", "md.obsidian"),
        AppEntry("メモ", "com.google.android.keep"),
        AppEntry("カメラ", "com.google.android.GoogleCamera"),
        AppEntry("設定", "com.android.settings"),
        AppEntry("翻訳", "com.google.android.apps.translate"),
        AppEntry("電卓", "com.google.android.calculator"),
    ),
)

private val DOCK = listOf(
    AppEntry("電話", "com.google.android.dialer"),
    AppEntry("LINE", "jp.naver.line.android"),
    AppEntry("Spotify", "com.spotify.music"),
    AppEntry("Gmail", "com.google.android.gm"),
    AppEntry("カメラ", "com.google.android.GoogleCamera"),
)

// Converted-icon cache: tab switches were re-fetching and re-converting
// every icon. Memory cache for repeat switches, file cache in cacheDir
// so it also survives process death. Key includes tint.
private val iconCache = java.util.concurrent.ConcurrentHashMap<String, Bitmap>()
internal val labelCache = java.util.concurrent.ConcurrentHashMap<String, String>()

internal fun monoIcon(context: Context, pkg: String): Bitmap? {
    val tintKey = context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
        .getString("icon_tint", "gray") ?: "gray"
    val key = "$pkg|$tintKey"
    iconCache[key]?.let { return it }
    val cacheFile = java.io.File(context.cacheDir, "launcher_icon_" + key.hashCode() + ".png")
    if (cacheFile.exists()) {
        android.graphics.BitmapFactory.decodeFile(cacheFile.absolutePath)?.let {
            iconCache[key] = it
            return it
        }
    }
    val bmp = convertIcon(context, pkg, tintKey) ?: return null
    iconCache[key] = bmp
    try {
        cacheFile.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    } catch (e: Exception) { }
    return bmp
}

private fun convertIcon(context: Context, pkg: String, tint: String): Bitmap? {
    return try {
        val drawable = context.packageManager.getApplicationIcon(pkg)
        val size = 96
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        drawable.setBounds(0, 0, size, size)
        val matrix = ColorMatrix().apply { setSaturation(0f) }
        when (tint) {
            "warm" -> matrix.postConcat(ColorMatrix(floatArrayOf(
                1.1f,0f,0f,0f,10f, 0f,1f,0f,0f,0f, 0f,0f,0.85f,0f,-10f, 0f,0f,0f,1f,0f)))
            "cool" -> matrix.postConcat(ColorMatrix(floatArrayOf(
                0.85f,0f,0f,0f,-10f, 0f,1f,0f,0f,0f, 0f,0f,1.15f,0f,15f, 0f,0f,0f,1f,0f)))
            "sepia" -> matrix.postConcat(ColorMatrix(floatArrayOf(
                1.07f,0f,0f,0f,0f, 0f,0.95f,0f,0f,0f, 0f,0f,0.75f,0f,0f, 0f,0f,0f,1f,0f)))
            "bright" -> matrix.postConcat(ColorMatrix(floatArrayOf(
                1.2f,0f,0f,0f,20f, 0f,1.2f,0f,0f,20f, 0f,0f,1.2f,0f,20f, 0f,0f,0f,1f,0f)))
            "dark" -> matrix.postConcat(ColorMatrix(floatArrayOf(
                0.75f,0f,0f,0f,0f, 0f,0.75f,0f,0f,0f, 0f,0f,0.75f,0f,0f, 0f,0f,0f,1f,0f)))
        }
        val paint = Paint().apply { colorFilter = ColorMatrixColorFilter(matrix) }
        val layer = canvas.saveLayer(null, paint)
        drawable.draw(canvas)
        canvas.restoreToCount(layer)
        bmp
    } catch (e: Exception) { null }
}

private val BG = Color(0xCC171310)
private val FG = Color(0xFFF5EFE6)
private val MUTED = Color(0xFF9A9186)
private val CHIP_BG = Color(0x33F5EFE6)

class LauncherWidget : GlanceAppWidget() {
    override val stateDefinition: GlanceStateDefinition<*> = PreferencesGlanceStateDefinition

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            val prefs = currentState<Preferences>()
            val tabs = context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
                .getString("tabs", null)?.split(",")?.filter { it.isNotBlank() }
                ?.takeIf { it.isNotEmpty() }
                ?: DEFAULT_CATEGORIES.keys.toList()
            val allTabs = if ("🐾" in tabs) tabs else tabs + "🐾"
            val tab = prefs[TAB_KEY]?.takeIf { it in allTabs } ?: allTabs.first()
            LauncherBody(context, tab, allTabs, prefs)
        }
    }
}

class LauncherWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = LauncherWidget()
}

class LaunchAppAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val pkg = parameters[ActionParameters.Key<String>("pkg")] ?: return
        val intent = when {
            pkg.startsWith("url:") -> Intent(Intent.ACTION_VIEW, android.net.Uri.parse(pkg.removePrefix("url:")))
            pkg.startsWith("shortcut:") -> shortcutIntent(context, pkg.removePrefix("shortcut:"))
            else -> context.packageManager.getLaunchIntentForPackage(pkg)
        } ?: return
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(intent) } catch (e: Exception) { }
    }
}

fun shortcutIntent(context: Context, id: String): Intent? = when (id) {
    "paypay_pay" -> context.packageManager.getLaunchIntentForPackage("jp.ne.paypay.android.app")
    "camera_qr" -> Intent("android.media.action.STILL_IMAGE_CAMERA")
    "line_talk" -> context.packageManager.getLaunchIntentForPackage("jp.naver.line.android")
    "spotify_search" -> Intent(Intent.ACTION_VIEW, android.net.Uri.parse("spotify:search"))
    "maps_home" -> Intent(Intent.ACTION_VIEW, android.net.Uri.parse("geo:0,0?q=home"))
    else -> null
}

val SHORTCUTS = listOf(
    "shortcut:paypay_pay" to "PayPay支払い",
    "shortcut:camera_qr" to "カメラQR",
    "shortcut:line_talk" to "LINEトーク",
    "shortcut:spotify_search" to "Spotify検索",
    "shortcut:maps_home" to "マップ自宅",
)

class OpenSettingsAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val intent = Intent(context, MainActivity::class.java)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }
}

class SetLauncherTabAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val tab = parameters[ActionParameters.Key<String>("tab")] ?: return
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
            prefs.toMutablePreferences().apply { this[TAB_KEY] = tab }
        }
        LauncherWidget().update(context, glanceId)
    }
}

@Composable
private fun LauncherBody(context: Context, tab: String, tabs: List<String> = DEFAULT_CATEGORIES.keys.toList(), prefs: Preferences? = null) {
    val skinPrefs = context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
    val alpha = skinPrefs.getFloat("skin_alpha", 0.8f).coerceIn(0f, 1f)
    val corner = skinPrefs.getFloat("skin_corner", 24f).coerceIn(0f, 48f)
    Column(
        modifier = GlanceModifier.fillMaxSize()
            .background(ColorProvider(BG.copy(alpha = alpha)))
            .cornerRadius(corner.dp)
            .padding(12.dp)
    ) {
        if (tab == "🐾") {
            NobiruTab(prefs)
        } else {
        // App grid: 4 per row
        val columns = skinPrefs.getInt("grid_columns", 5).coerceIn(3, 7)
        val saved = context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
            .getString(tab, null)
        val apps = if (saved.isNullOrBlank()) DEFAULT_CATEGORIES[tab] ?: emptyList()
            else saved.split(",").filter { it.isNotBlank() }.map { pkg ->
                val label = when {
                    pkg.startsWith("url:") -> pkg.removePrefix("url:")
                        .removePrefix("https://").removePrefix("http://").take(12)
                    pkg.startsWith("shortcut:") ->
                        SHORTCUTS.firstOrNull { it.first == pkg }?.second ?: pkg
                    else -> labelCache.getOrPut(pkg) {
                        try {
                            context.packageManager.getApplicationLabel(
                                context.packageManager.getApplicationInfo(pkg, 0)).toString()
                        } catch (e: Exception) { pkg }
                    }
                }
                AppEntry(label, pkg)
            }
        apps.chunked(columns).forEach { rowApps ->
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                rowApps.forEach { app ->
                    AppCell(context, app, GlanceModifier.defaultWeight())
                }
                repeat(columns - rowApps.size) { Spacer(GlanceModifier.defaultWeight()) }
            }
            Spacer(GlanceModifier.height(8.dp))
        }

        }
        Spacer(GlanceModifier.defaultWeight())
        // Category tabs
        Row(modifier = GlanceModifier.fillMaxWidth()) {
            // GlanceのRowは子要素10個までしか描画しないため、タブ1つ=1要素にまとめる
            // （チップ＋Spacerの2要素だと6タブ目=🐾が落ちる）。間隔は外側paddingで作る。
            tabs.forEach { name ->
                val selected = name == tab
                Box(
                    modifier = GlanceModifier.defaultWeight().padding(horizontal = 3.dp),
                ) {
                    Box(
                        modifier = GlanceModifier.fillMaxWidth()
                            .background(ColorProvider(if (selected) FG else CHIP_BG))
                            .cornerRadius(16.dp)
                            .clickable(
                                if (selected) actionRunCallback<OpenSettingsAction>()
                                else actionRunCallback<SetLauncherTabAction>(
                                    actionParametersOf(ActionParameters.Key<String>("tab") to name)
                                )
                            )
                            .padding(vertical = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            name,
                            style = TextStyle(
                                color = ColorProvider(if (selected) Color(0xFF26221E) else FG),
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        )
                    }
                }
            }
        }
        Spacer(GlanceModifier.height(10.dp))

    }
}

@Composable
internal fun AppCell(context: Context, app: AppEntry, modifier: GlanceModifier) {
    val cellModifier = modifier.clickable(actionRunCallback<LaunchAppAction>(
        actionParametersOf(ActionParameters.Key<String>("pkg") to app.pkg)
    ))
    Column(
        modifier = cellModifier.padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val icon = monoIcon(context, app.pkg)
        if (icon != null) {
            Image(
                provider = ImageProvider(icon),
                contentDescription = app.label,
                modifier = GlanceModifier.size(
                    when (context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
                        .getString("icon_size", "medium")) {
                        "small" -> 36.dp; "large" -> 52.dp; else -> 44.dp
                    }).cornerRadius(12.dp),
            )
        } else {
            Box(
                modifier = GlanceModifier.background(ColorProvider(CHIP_BG)).cornerRadius(14.dp)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    app.label.take(1),
                    style = TextStyle(color = ColorProvider(FG), fontSize = 15.sp, fontWeight = FontWeight.Bold)
                )
            }
        }
    }
}

/**
 * 🐾タブ: のびるコロンボ＆ココア。
 * 画像は100歩バケット単位でキャッシュしたBitmap、歩数表示はGlanceテキスト。
 * タップで前面アクティビティ経由の歩数更新（StepsRefreshActivity）。
 */
@Composable
private fun NobiruTab(prefs: Preferences?) {
    val steps = prefs?.get(NOBIRU_STEPS_KEY)
    val updated = prefs?.get(NOBIRU_UPDATED_KEY)
    val message = prefs?.get(NOBIRU_MESSAGE_KEY)
    Column(modifier = GlanceModifier.fillMaxWidth()) {
        Box(
            modifier = GlanceModifier.fillMaxWidth()
                .cornerRadius(16.dp)
                .clickable(actionStartActivity<StepsRefreshActivity>()),
        ) {
            Image(
                provider = ImageProvider(nobiruDogsBitmapCached(steps ?: 0)),
                contentDescription = "のびるコロンボとココア（タップで歩数更新）",
                contentScale = ContentScale.FillBounds,
                modifier = GlanceModifier.fillMaxWidth().height(150.dp).cornerRadius(16.dp),
            )
        }
        Spacer(GlanceModifier.height(8.dp))
        Row(modifier = GlanceModifier.fillMaxWidth()) {
            Text(
                when {
                    steps == null -> "🐾 タップで歩数を読み込むよ"
                    steps >= 10_000 -> "🐾 ${steps}歩：1万歩達成！2匹ともごきげん"
                    else -> "🐾 ${steps}歩：あと${10_000 - steps}歩で1万歩"
                },
                style = TextStyle(color = ColorProvider(FG), fontSize = 14.sp, fontWeight = FontWeight.Bold),
                modifier = GlanceModifier.defaultWeight(),
            )
            if (updated != null) {
                Text(
                    updated,
                    style = TextStyle(color = ColorProvider(MUTED), fontSize = 11.sp),
                )
            }
        }
        if (message != null) {
            Spacer(GlanceModifier.height(4.dp))
            Text(
                message,
                style = TextStyle(color = ColorProvider(MUTED), fontSize = 11.sp),
            )
        }
    }
}
