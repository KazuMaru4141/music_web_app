package com.kazmaru.musicwidget

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.drawable.AdaptiveIconDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.LruCache
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.UUID
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

// ---------------------------------------------------------------------------
// HubScreen (phase 1): dark hardware-style hub replacing the dashboard icon.
// Three fixed layers, only the app list scrolls:
//   top    INSTRUMENT + NOW PLAYING (star keys, phase 2b) + PADS
//          (tap = primary; pull-down = secondary, phase 3)
//   middle app grid (outside-tabs by default) + jump bar
//   bottom filter chips + search
// Search focus collapses NOW PLAYING + PADS to widen the result area.
// ---------------------------------------------------------------------------

object HubColors {
    val Bg = Color(0xFF0E0E10)
    val Surface = Color(0xFF17171A)
    val Surface2 = Color(0xFF202024)
    val Border = Color(0xFF2B2B30)
    val Text = Color(0xFFE8E8EA)
    val Muted = Color(0xFF9A9AA2)
    val LedGreen = Color(0xFF4ADE80)
    val LedOrange = Color(0xFFFB923C)
    val LedOff = Color(0xFF3A3A40)
    val Gold = Color(0xFFE8C766)
}

class HubActivity : ComponentActivity() {
    companion object {
        const val EXTRA_AUTO_FOCUS_SEARCH = "auto_focus_search"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Static shortcut extras arrive as strings, hence both checks.
        val autoFocus = intent?.getBooleanExtra(EXTRA_AUTO_FOCUS_SEARCH, false) == true ||
            intent?.getStringExtra(EXTRA_AUTO_FOCUS_SEARCH) == "true"
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    background = HubColors.Bg,
                    surface = HubColors.Surface,
                    onBackground = HubColors.Text,
                    onSurface = HubColors.Text,
                )
            ) {
                Surface(modifier = Modifier.fillMaxSize(), color = HubColors.Bg) {
                    HubScreen(autoFocusSearch = autoFocus)
                }
            }
        }
    }
}

private data class HubApp(val label: String, val pkg: String, val section: String)

private val SECTION_ORDER = listOf(
    "あ", "か", "さ", "た", "な", "は", "ま", "や", "ら", "わ",
) + ('A'..'Z').map { it.toString() } + listOf("#")

private fun sectionOf(label: String): String {
    val c = label.trim().firstOrNull() ?: return "#"
    val h = if (c in 'ァ'..'ヶ') (c.code - 0x60).toChar() else c
    return when (h) {
        in "あいうえおぁぃぅぇぉ" -> "あ"
        in "かきくけこがぎぐげご" -> "か"
        in "さしすせそざじずぜぞ" -> "さ"
        in "たちつてとだぢづでどっ" -> "た"
        in "なにぬねの" -> "な"
        in "はひふへほばびぶべぼぱぴぷぺぽ" -> "は"
        in "まみむめも" -> "ま"
        in "やゆよゃゅょ" -> "や"
        in "らりるれろ" -> "ら"
        in "わをん" -> "わ"
        else -> if (c in 'A'..'Z' || c in 'a'..'z') c.uppercaseChar().toString() else "#"
    }
}

/** Search normalization: case / kana / spacing tolerant. */
private fun normalizeSearch(s: String): String {
    val sb = StringBuilder()
    for (c in s.lowercase()) {
        when {
            c in 'ァ'..'ヶ' -> sb.append((c.code - 0x60).toChar())
            c == 'ー' || c == '・' || c == '-' || c == '_' || c.isWhitespace() -> Unit
            else -> sb.append(c)
        }
    }
    return sb.toString()
}

// Monochrome icon cache for the hub grid: adaptive-icon monochrome layer
// first (API 33+), existing saturation-0 conversion as fallback.
private object HubIconCache {
    private val cache = object : LruCache<String, Bitmap>(8 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    fun load(context: Context, pkg: String): Bitmap? {
        cache.get(pkg)?.let { return it }
        val bmp = try {
            val drawable = context.packageManager.getApplicationIcon(pkg)
            if (Build.VERSION.SDK_INT >= 33 && drawable is AdaptiveIconDrawable) {
                drawable.monochrome?.let { mono ->
                    val size = 96
                    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
                    val canvas = Canvas(out)
                    val inset = size / 5
                    mono.setBounds(inset, inset, size - inset, size - inset)
                    val paint = Paint().apply {
                        colorFilter = PorterDuffColorFilter(0xFFD8D8DC.toInt(), PorterDuff.Mode.SRC_IN)
                    }
                    val layer = canvas.saveLayer(null, paint)
                    mono.draw(canvas)
                    canvas.restoreToCount(layer)
                    out
                } ?: monoIcon(context, pkg)
            } else {
                monoIcon(context, pkg)
            }
        } catch (e: Exception) { null }
        if (bmp != null) cache.put(pkg, bmp)
        return bmp
    }
}

@Composable
private fun HubIcon(pkg: String, label: String, sizeDp: Int = 44) {
    val context = LocalContext.current
    val bmp by produceState<Bitmap?>(initialValue = null, pkg) {
        value = withContext(Dispatchers.IO) { HubIconCache.load(context, pkg) }
    }
    Box(
        modifier = Modifier.size(sizeDp.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(HubColors.Surface2)
            .border(1.dp, HubColors.Border, RoundedCornerShape(10.dp)),
        contentAlignment = Alignment.Center,
    ) {
        val b = bmp
        if (b != null) {
            Image(b.asImageBitmap(), contentDescription = label, modifier = Modifier.size((sizeDp - 8).dp))
        } else {
            Text(label.take(1), color = HubColors.Muted, fontWeight = FontWeight.Bold, fontSize = 15.sp)
        }
    }
}

private fun launchApp(context: Context, pkg: String) {
    val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: return
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
        LauncherConfig.recordHubLaunch(context, pkg)
    } catch (e: Exception) { }
}

private fun openSettingsSection(context: Context, section: Int) {
    val intent = Intent(context, MainActivity::class.java)
        .putExtra(MainActivity.EXTRA_SECTION, section)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try { context.startActivity(intent) } catch (e: Exception) { }
}

/** Presets offered by the empty-pad assignment sheet (phase 3). */
private fun padPresets(): List<PadSlot> = listOf(
    PadSlot(
        "preset_stats", "STATS", "stats library 統計",
        PadAction(
            PadActionType.URL,
            "${LauncherConfig.DEEPDIVE_BASE}/library", "STATS",
        ),
        PadAction(
            PadActionType.URL,
            "${LauncherConfig.DEEPDIVE_BASE}/awards", "GOAT",
        ),
    ),
    PadSlot(
        "preset_keep_new", "KEEP新規", "keep memo メモ 新規",
        PadAction(PadActionType.SHORTCUT, "keep_new_note", "新規メモ"),
        PadAction(PadActionType.APP, "com.google.android.keep", "Keep起動"),
    ),
    PadSlot(
        "preset_spotify", "SPOTIFY", "spotify search 検索",
        PadAction(PadActionType.APP, "com.spotify.music", "Spotify起動"),
        PadAction(PadActionType.SHORTCUT, "spotify_search", "検索"),
    ),
    PadSlot(
        "preset_settings", "設定", "settings 設定 歩数",
        PadAction(PadActionType.IN_APP, "launcher_settings", "ランチャー設定"),
        PadAction(PadActionType.IN_APP, "steps", "歩数"),
    ),
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun HubScreen(autoFocusSearch: Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val focusManager = LocalFocusManager.current
    val searchFocus = remember { FocusRequester() }

    var resumeTick by remember { mutableStateOf(0) }
    var query by remember { mutableStateOf("") }
    var searchFocused by remember { mutableStateOf(false) }
    var filter by remember { mutableStateOf("outside") } // outside | all | <tab>
    var padsCollapsed by remember { mutableStateOf(LauncherConfig.padsCollapsed(context)) }
    var sheetApp by remember { mutableStateOf<HubApp?>(null) }
    var showScrobblerSheet by remember { mutableStateOf(false) }
    var showDiagSheet by remember { mutableStateOf(false) }
    var assignSlot by remember { mutableStateOf<PadSlot?>(null) }
    var steps by remember { mutableStateOf<NobiruStepsResult?>(null) }

    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> resumeTick++
                Lifecycle.Event.ON_STOP -> {
                    // Never leave last time's query behind.
                    query = ""
                    focusManager.clearFocus()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(autoFocusSearch) {
        if (autoFocusSearch) {
            try { searchFocus.requestFocus() } catch (e: Exception) { }
        }
    }
    LaunchedEffect(resumeTick) {
        steps = try { fetchPhoneSteps(context) } catch (e: Exception) { null }
    }

    val tabs = remember(resumeTick) { LauncherConfig.tabs(context) }
    val registered = remember(resumeTick) { LauncherConfig.registeredPackages(context) }
    val pins = remember(resumeTick) { LauncherConfig.hubPins(context) }
    val hidden = remember(resumeTick) { LauncherConfig.hubHidden(context) }
    val launchCounts = remember(resumeTick) { LauncherConfig.hubLaunchCounts(context) }
    val pads = remember(resumeTick) { PadSlots.load(context) }
    val columns = remember(resumeTick) { LauncherConfig.gridColumns(context) }

    val installed by produceState<List<HubApp>>(initialValue = emptyList()) {
        value = withContext(Dispatchers.IO) {
            val pm = context.packageManager
            val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            pm.queryIntentActivities(intent, 0)
                .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
                .distinctBy { it.first }
                .filter { it.first != context.packageName }
                .map { (pkg, label) -> HubApp(label, pkg, sectionOf(label)) }
                .sortedWith(
                    compareBy<HubApp> { SECTION_ORDER.indexOf(it.section) }
                        .thenBy { normalizeSearch(it.label) }
                )
        }
    }

    val searching = query.isNotBlank()
    val normalizedQuery = normalizeSearch(query)
    val visibleApps = remember(installed, filter, searching, normalizedQuery, registered, hidden) {
        installed.filter { app ->
            when {
                searching ->
                    normalizeSearch(app.label).contains(normalizedQuery) ||
                        normalizeSearch(app.pkg).contains(normalizedQuery)
                app.pkg in hidden -> false
                filter == "outside" -> app.pkg !in registered
                filter == "all" -> true
                else -> registered[app.pkg]?.contains(filter) == true
            }
        }
    }
    val padHits = if (searching) pads.filter {
        !it.isEmpty && (normalizeSearch(it.title).contains(normalizedQuery) ||
            normalizeSearch(it.keywords).contains(normalizedQuery))
    } else emptyList()

    // Flattened grid items (headers + apps) with section -> index for jumps.
    val sectionsPresent = remember(visibleApps) { visibleApps.map { it.section }.distinct() }
    val sectionIndex = remember(visibleApps) {
        val map = mutableMapOf<String, Int>()
        var index = 0
        var last: String? = null
        visibleApps.forEach { app ->
            if (app.section != last) {
                map[app.section] = index
                index++ // header
                last = app.section
            }
            index++
        }
        map
    }
    val gridState = rememberLazyGridState()
    fun jumpTo(section: String) {
        val index = sectionIndex[section] ?: return
        scope.launch { gridState.scrollToItem(index) }
    }

    val frequent = remember(installed, pins, launchCounts, registered, hidden) {
        val byPkg = installed.associateBy { it.pkg }
        val pinnedApps = pins.mapNotNull { byPkg[it] }
        val frequentApps = launchCounts.entries.sortedByDescending { it.value }
            .mapNotNull { byPkg[it.key] }
            .filter { it.pkg !in pins && it.pkg !in registered }
        (pinnedApps + frequentApps).filter { it.pkg !in hidden }.take(10)
    }

    Column(modifier = Modifier.fillMaxSize().statusBarsPadding()) {
        // --- ① INSTRUMENT ---------------------------------------------------
        InstrumentRow(
            steps = steps,
            resumeTick = resumeTick,
            onStepsClick = { openSettingsSection(context, MainActivity.SECTION_STEPS) },
            onScrobblerClick = { showScrobblerSheet = true },
            onGearClick = { openSettingsSection(context, MainActivity.SECTION_LAUNCHER) },
            onLongPress = { showDiagSheet = true },
        )

        // --- ② NOW PLAYING + ③ PADS (collapse while searching) --------------
        AnimatedVisibility(visible = !searchFocused) {
            Column {
                NowPlayingCard(resumeTick)
                PadsSection(
                    pads = pads,
                    collapsed = padsCollapsed,
                    onToggleCollapse = {
                        padsCollapsed = !padsCollapsed
                        LauncherConfig.setPadsCollapsed(context, padsCollapsed)
                    },
                    onPadAction = { slot, secondary ->
                        val action = if (secondary) slot.secondary else slot.primary
                        if (action != null) PadSlots.execute(context, action)
                    },
                    onPadLongPress = { slot -> assignSlot = slot },
                )
            }
        }
        if (searchFocused) {
            Box(
                modifier = Modifier.fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(HubColors.Surface)
                    .border(1.dp, HubColors.Border, RoundedCornerShape(8.dp))
                    .clickable { focusManager.clearFocus() }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Text(
                    "検索中 — タップで NOW PLAYING / PADS を戻す",
                    color = HubColors.Muted, fontSize = 12.sp,
                )
            }
        }

        // --- ④ App list (only scrolling area) -------------------------------
        if (!searching && frequent.isNotEmpty()) {
            LazyRow(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(frequent, key = { it.pkg }) { app ->
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.width(52.dp)
                            .combinedClickable(
                                onClick = { launchApp(context, app.pkg) },
                                onLongClick = { sheetApp = app },
                            ),
                    ) {
                        HubIcon(app.pkg, app.label, 40)
                        Text(
                            app.label, color = HubColors.Muted, fontSize = 9.sp, maxLines = 1,
                            overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                        )
                    }
                }
            }
        }
        if (padHits.isNotEmpty()) {
            LazyRow(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(padHits, key = { it.id }) { slot ->
                    Box(
                        modifier = Modifier.clip(RoundedCornerShape(8.dp))
                            .background(HubColors.Surface2)
                            .border(1.dp, HubColors.LedOrange, RoundedCornerShape(8.dp))
                            .clickable { PadSlots.execute(context, slot.primary) }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        Text("PAD · ${slot.title}", color = HubColors.Text, fontSize = 12.sp)
                    }
                }
            }
        }

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (visibleApps.isEmpty()) {
                Text(
                    if (installed.isEmpty()) "アプリを読み込み中…" else "該当するアプリがないよ",
                    color = HubColors.Muted, fontSize = 13.sp,
                    modifier = Modifier.align(Alignment.Center),
                )
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(columns),
                    state = gridState,
                    modifier = Modifier.fillMaxSize().padding(start = 8.dp, end = 30.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    var lastSection: String? = null
                    visibleApps.forEach { app ->
                        if (app.section != lastSection) {
                            lastSection = app.section
                            item(key = "header-${app.section}", span = { GridItemSpan(maxLineSpan) }) {
                                Text(
                                    app.section,
                                    color = HubColors.Muted, fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
                                    modifier = Modifier.padding(top = 6.dp, start = 4.dp),
                                )
                            }
                        }
                        item(key = app.pkg) {
                            val badge = when {
                                app.pkg in hidden -> "非表示"
                                searching || filter == "all" ->
                                    registered[app.pkg]?.joinToString("・")
                                else -> null
                            }
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier.clip(RoundedCornerShape(10.dp))
                                    .combinedClickable(
                                        onClick = { launchApp(context, app.pkg) },
                                        onLongClick = { sheetApp = app },
                                    )
                                    .padding(vertical = 6.dp, horizontal = 2.dp),
                            ) {
                                HubIcon(app.pkg, app.label, 44)
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    app.label, color = HubColors.Text, fontSize = 10.sp,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                                    textAlign = TextAlign.Center,
                                )
                                if (badge != null) {
                                    Text(
                                        badge, color = HubColors.LedOrange, fontSize = 8.sp,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }
                // Jump bar (opaque, drag + tap)
                if (sectionsPresent.size > 1) {
                    JumpBar(
                        sections = sectionsPresent,
                        onJump = { jumpTo(it) },
                        modifier = Modifier.align(Alignment.CenterEnd)
                            .fillMaxHeight(0.92f).width(24.dp),
                    )
                }
            }
        }

        // --- Bottom dock: filter + search -----------------------------------
        Column(
            modifier = Modifier.fillMaxWidth()
                .background(HubColors.Surface)
                .border(1.dp, HubColors.Border)
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val chips = listOf("outside" to "タブ外", "all" to "すべて") +
                    tabs.map { it to it }
                chips.forEach { (key, label) ->
                    val selected = filter == key
                    Box(
                        modifier = Modifier.clip(RoundedCornerShape(999.dp))
                            .background(if (selected) HubColors.Text else HubColors.Surface2)
                            .border(
                                1.dp,
                                if (selected) HubColors.Text else HubColors.Border,
                                RoundedCornerShape(999.dp),
                            )
                            .clickable { filter = key }
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text(
                            label,
                            color = if (selected) HubColors.Bg else HubColors.Muted,
                            fontSize = 12.sp, fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("アプリ・PADを検索", color = HubColors.Muted, fontSize = 13.sp) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = {
                    visibleApps.firstOrNull()?.let { launchApp(context, it.pkg) }
                }),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = HubColors.LedOrange,
                    unfocusedBorderColor = HubColors.Border,
                    focusedContainerColor = HubColors.Bg,
                    unfocusedContainerColor = HubColors.Bg,
                    focusedTextColor = HubColors.Text,
                    unfocusedTextColor = HubColors.Text,
                    cursorColor = HubColors.LedOrange,
                ),
                modifier = Modifier.fillMaxWidth()
                    .focusRequester(searchFocus)
                    .onFocusChanged { searchFocused = it.isFocused },
            )
        }
    }

    // --- Sheets ---------------------------------------------------------------
    sheetApp?.let { app ->
        ModalBottomSheet(onDismissRequest = { sheetApp = null }, containerColor = HubColors.Surface) {
            Column(
                modifier = Modifier.fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    HubIcon(app.pkg, app.label, 40)
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(app.label, color = HubColors.Text, fontWeight = FontWeight.Bold)
                        Text(app.pkg, color = HubColors.Muted, fontSize = 11.sp)
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text("ウィジェットのタブ", color = HubColors.Muted, fontSize = 12.sp)
                tabs.forEach { tab ->
                    val included = registered[app.pkg]?.contains(tab) == true
                    Row(
                        modifier = Modifier.fillMaxWidth()
                            .clickable {
                                LauncherConfig.setInTab(context, tab, app.pkg, !included)
                                scope.launch { LauncherConfig.refreshWidgets(context) }
                                resumeTick++
                            }
                            .padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            modifier = Modifier.size(10.dp).clip(CircleShape)
                                .background(if (included) HubColors.LedGreen else HubColors.LedOff),
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            if (included) "$tab から外す" else "$tab に追加",
                            color = HubColors.Text, fontSize = 14.sp,
                        )
                    }
                }
                val pinned = app.pkg in pins
                TextButton(onClick = {
                    LauncherConfig.setHubPin(context, app.pkg, !pinned); resumeTick++
                }) { Text(if (pinned) "ハブのピン留めを解除" else "ハブにピン留め", color = HubColors.Text) }
                val isHidden = app.pkg in hidden
                TextButton(onClick = {
                    LauncherConfig.setHubHidden(context, app.pkg, !isHidden)
                    sheetApp = null; resumeTick++
                }) { Text(if (isHidden) "非表示を解除" else "非表示にする", color = HubColors.Text) }
                TextButton(onClick = {
                    val intent = Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:${app.pkg}"),
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    try { context.startActivity(intent) } catch (e: Exception) { }
                    sheetApp = null
                }) { Text("アプリ情報", color = HubColors.Text) }
                Spacer(Modifier.height(12.dp))
            }
        }
    }

    if (showScrobblerSheet) {
        ModalBottomSheet(onDismissRequest = { showScrobblerSheet = false }, containerColor = HubColors.Surface) {
            ScrobblerStatusSheet(context) {
                showScrobblerSheet = false
                openSettingsSection(context, MainActivity.SECTION_SCROBBLER)
            }
        }
    }
    assignSlot?.let { slot ->
        ModalBottomSheet(
            onDismissRequest = { assignSlot = null },
            containerColor = HubColors.Surface,
        ) {
            Column(
                modifier = Modifier.fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 8.dp),
            ) {
                Text(
                    if (slot.isEmpty) "空きパッドに割り当て" else "パッドの割り当て変更",
                    color = HubColors.Text, fontWeight = FontWeight.Bold,
                )
                Spacer(Modifier.height(8.dp))
                padPresets().forEach { preset ->
                    TextButton(onClick = {
                        PadSlots.save(
                            context,
                            pads.map { if (it.id == slot.id) preset.copy(id = slot.id) else it },
                        )
                        assignSlot = null
                        resumeTick++
                    }) {
                        Text(
                            "${preset.title}（↓ ${preset.secondary?.label ?: "-"}）",
                            color = HubColors.Text,
                        )
                    }
                }
                if (!slot.isEmpty) {
                    TextButton(onClick = {
                        PadSlots.save(
                            context,
                            pads.map {
                                if (it.id == slot.id) PadSlot(
                                    slot.id, "", "",
                                    PadAction(PadActionType.EMPTY, "", "未設定"), null,
                                ) else it
                            },
                        )
                        assignSlot = null
                        resumeTick++
                    }) { Text("未設定に戻す", color = HubColors.LedOrange) }
                }
                TextButton(onClick = {
                    assignSlot = null
                    openSettingsSection(context, MainActivity.SECTION_LAUNCHER)
                }) { Text("ランチャー設定を開く", color = HubColors.Muted) }
                Spacer(Modifier.height(12.dp))
            }
        }
    }
    if (showDiagSheet) {
        ModalBottomSheet(onDismissRequest = { showDiagSheet = false }, containerColor = HubColors.Surface) {
            Column(
                modifier = Modifier.fillMaxWidth()
                    .navigationBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 8.dp),
            ) {
                Text("診断", color = HubColors.Text, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                StepsDebugSection(context)
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun InstrumentRow(
    steps: NobiruStepsResult?,
    resumeTick: Int,
    onStepsClick: () -> Unit,
    onScrobblerClick: () -> Unit,
    onGearClick: () -> Unit,
    onLongPress: () -> Unit,
) {
    val context = LocalContext.current
    val stepCount = steps?.steps
    val reached = (stepCount ?: 0) >= LauncherConfig.STEP_GOAL
    val distanceKm = (stepCount ?: 0) * LauncherConfig.STEP_LENGTH_M / 1000.0
    // Re-read on resume and every 15s: the dot must turn green right
    // after notification access is granted, without reopening the hub.
    var lastAlive by remember { mutableStateOf(0L) }
    var dotNowMs by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(resumeTick) {
        while (true) {
            lastAlive = context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
                .getLong("last_alive", 0)
            dotNowMs = System.currentTimeMillis()
            delay(15_000)
        }
    }
    val scrobblerAlive = ScrobblerService.isConnected &&
        dotNowMs - lastAlive < 5 * 60_000

    Row(
        modifier = Modifier.fillMaxWidth()
            .combinedClickable(onClick = {}, onLongClick = onLongPress)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Steps pill with dot LEDs
        Row(
            modifier = Modifier.clip(RoundedCornerShape(999.dp))
                .background(HubColors.Surface)
                .border(1.dp, HubColors.Border, RoundedCornerShape(999.dp))
                .clickable { onStepsClick() }
                .padding(horizontal = 12.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val litDots = if (stepCount == null) 0
                else (stepCount * 10 / LauncherConfig.STEP_GOAL).coerceIn(0, 10)
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                repeat(10) { i ->
                    Box(
                        modifier = Modifier.size(5.dp).clip(CircleShape)
                            .background(
                                when {
                                    i >= litDots -> HubColors.LedOff
                                    reached -> HubColors.LedGreen
                                    else -> HubColors.LedOrange
                                }
                            ),
                    )
                }
            }
            Spacer(Modifier.width(8.dp))
            Text(
                if (stepCount == null) "歩数 —"
                else "%,d歩 · %.1fkm".format(stepCount, distanceKm),
                color = HubColors.Text, fontSize = 13.sp,
                fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
            )
            if (reached) {
                Spacer(Modifier.width(6.dp))
                val dogs = remember(stepCount) { nobiruDogsBitmapCached(stepCount ?: 0) }
                Image(
                    dogs.asImageBitmap(), contentDescription = "コロンボとココア",
                    modifier = Modifier.height(20.dp).width(44.dp).clip(RoundedCornerShape(4.dp)),
                )
            }
        }
        Spacer(Modifier.weight(1f))
        // Scrobbler indicator
        Box(
            modifier = Modifier.size(36.dp).clip(CircleShape)
                .background(HubColors.Surface)
                .border(1.dp, HubColors.Border, CircleShape)
                .clickable { onScrobblerClick() },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier.size(10.dp).clip(CircleShape)
                    .background(if (scrobblerAlive) HubColors.LedGreen else HubColors.LedOff),
            )
        }
        Spacer(Modifier.width(8.dp))
        Box(
            modifier = Modifier.size(36.dp).clip(CircleShape)
                .background(HubColors.Surface)
                .border(1.dp, HubColors.Border, CircleShape)
                .clickable { onGearClick() },
            contentAlignment = Alignment.Center,
        ) {
            Text("⚙", color = HubColors.Muted, fontSize = 17.sp)
        }
    }
}


private data class NowAlbumMeta(
    val albumId: String,
    val artistId: String,
    val imageUrl: String,
    val score: Double?,
    val totalTracks: Int = 0,
)

/** Score points per star, mirroring the web calculation. */
private fun starPoints(rating: Int?): Double = when (rating) {
    2 -> 10.0
    3 -> 60.0
    4 -> 80.0
    5 -> 100.0
    6 -> 120.0
    else -> 0.0
}

/** Album jacket, loaded once per URL; plain placeholder until it lands. */
@Composable
private fun AlbumJacket(imageUrl: String?, onClick: (() -> Unit)? = null) {
    val bitmap by produceState<Bitmap?>(null, imageUrl) {
        value = if (imageUrl.isNullOrBlank()) null else withContext(Dispatchers.IO) {
            var connection: HttpURLConnection? = null
            try {
                connection = (URL(imageUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 10_000
                    readTimeout = 15_000
                }
                if (connection.responseCode != 200) null
                else BitmapFactory.decodeStream(connection.inputStream)
            } catch (e: Exception) { null } finally { connection?.disconnect() }
        }
    }
    Box(
        modifier = Modifier.size(56.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(HubColors.Surface2)
            .border(1.dp, HubColors.Border, RoundedCornerShape(8.dp))
            .then(
                if (onClick != null) Modifier.clickable { onClick() }
                else Modifier
            ),
        contentAlignment = Alignment.Center,
    ) {
        val bmp = bitmap
        if (bmp != null) {
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Text("♪", color = HubColors.Muted, fontSize = 20.sp)
        }
        if (onClick != null) {
            // Small list badge: jacket tap opens the track sheet.
            Box(
                modifier = Modifier.align(Alignment.BottomEnd)
                    .padding(3.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(HubColors.Bg.copy(alpha = 0.75f))
                    .padding(horizontal = 3.dp, vertical = 1.dp),
            ) {
                Text("☰", color = HubColors.Text, fontSize = 9.sp)
            }
        }
    }
}

/** Album score ring, same idea as the web ScoreRing. */
@Composable
private fun ScoreRing(score: Double?, onClick: (() -> Unit)? = null) {
    val ringColor = when {
        score == null -> HubColors.LedOff
        score >= 80 -> HubColors.Gold
        score >= 60 -> HubColors.LedGreen
        else -> HubColors.Muted
    }
    Box(
        modifier = Modifier.size(52.dp)
            .clip(CircleShape)
            .then(
                if (onClick != null) Modifier.clickable { onClick() }
                else Modifier
            ),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val stroke = 4.dp.toPx()
            val inset = stroke / 2
            val arcSize = Size(size.width - stroke, size.height - stroke)
            drawArc(
                color = HubColors.Border,
                startAngle = 0f, sweepAngle = 360f, useCenter = false,
                topLeft = Offset(inset, inset), size = arcSize,
                style = Stroke(width = stroke),
            )
            if (score != null) {
                drawArc(
                    color = ringColor,
                    startAngle = -90f,
                    sweepAngle = (score.coerceIn(0.0, 100.0) / 100.0 * 360.0).toFloat(),
                    useCenter = false,
                    topLeft = Offset(inset, inset), size = arcSize,
                    style = Stroke(width = stroke, cap = StrokeCap.Round),
                )
            }
        }
        Text(
            if (score == null) "—" else String.format(Locale.US, "%.1f", score),
            color = HubColors.Text, fontSize = 12.sp,
            fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
        )
    }
}

private data class AlbumSheetTrack(
    val id: String,
    val name: String,
    val trackNumber: Int,
    val durationMs: Long,
    val rating: Int,
    val excluded: Boolean,
)

/** Small line icons for the sheet rows: queue / tank / interlude. */
@Composable
private fun SheetIcon(kind: String, color: Color) {
    Canvas(modifier = Modifier.size(17.dp)) {
        val w = size.width
        val h = size.height
        val stroke = Stroke(width = 1.8.dp.toPx(), cap = StrokeCap.Round)
        when (kind) {
            "queue" -> {
                listOf(0.28f, 0.5f, 0.72f).forEach { y ->
                    drawLine(color, Offset(w * 0.08f, h * y), Offset(w * 0.62f, h * y), stroke.width, StrokeCap.Round)
                }
                drawLine(color, Offset(w * 0.82f, h * 0.62f), Offset(w * 0.82f, h * 0.92f), stroke.width, StrokeCap.Round)
                drawLine(color, Offset(w * 0.67f, h * 0.77f), Offset(w * 0.97f, h * 0.77f), stroke.width, StrokeCap.Round)
            }
            "tank" -> {
                drawCircle(color, radius = w * 0.11f, center = Offset(w * 0.5f, h * 0.16f), style = stroke)
                drawLine(color, Offset(w * 0.5f, h * 0.27f), Offset(w * 0.5f, h * 0.92f), stroke.width, StrokeCap.Round)
                drawLine(color, Offset(w * 0.28f, h * 0.42f), Offset(w * 0.72f, h * 0.42f), stroke.width, StrokeCap.Round)
                drawArc(color, startAngle = 15f, sweepAngle = 150f, useCenter = false,
                    topLeft = Offset(w * 0.08f, h * 0.34f),
                    size = Size(w * 0.84f, h * 0.62f), style = stroke)
            }
            else -> { // interlude: circle with a slash
                drawCircle(color, radius = w * 0.4f, center = Offset(w * 0.5f, h * 0.5f), style = stroke)
                drawLine(color, Offset(w * 0.22f, h * 0.22f), Offset(w * 0.78f, h * 0.78f), stroke.width, StrokeCap.Round)
            }
        }
    }
}

private suspend fun hubPost(path: String, body: JSONObject): Boolean =
    withContext(Dispatchers.IO) {
        var connection: HttpURLConnection? = null
        try {
            connection = (URL("${LauncherConfig.DEEPDIVE_BASE}$path")
                .openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 30_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            connection.outputStream.use {
                it.write(body.toString().toByteArray(Charsets.UTF_8))
            }
            connection.responseCode in 200..299
        } catch (e: Exception) { false } finally { connection?.disconnect() }
    }

/**
 * Album track sheet: stars (1..5, retap 5 = TIMELESS), interlude
 * toggle, queue add and PickTank add per track. Ratings go through
 * the same offline queue as the NOW card, with the Spotify track id
 * attached so resolution is exact.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AlbumTracksSheet(
    track: HubTrack,
    meta: NowAlbumMeta?,
    onResolved: (NowAlbumMeta) -> Unit,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var albumName by remember { mutableStateOf(track.album) }
    var albumScore by remember { mutableStateOf(meta?.score) }
    var resolvedAlbumId by remember { mutableStateOf(meta?.albumId ?: "") }
    var jacketUrl by remember { mutableStateOf(meta?.imageUrl ?: "") }
    var sheetTracks by remember { mutableStateOf<List<AlbumSheetTrack>>(emptyList()) }
    var ratingById by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }
    var excludedById by remember { mutableStateOf<Map<String, Boolean>>(emptyMap()) }
    var queuedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var tankedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var busyIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var top3Done by remember { mutableStateOf(false) }
    var expandedId by remember { mutableStateOf<String?>(null) }
    val listState = rememberLazyListState()

    LaunchedEffect(track.key) {
        val fetched = withContext(Dispatchers.IO) {
            var connection: HttpURLConnection? = null
            try {
                val url = "${LauncherConfig.DEEPDIVE_BASE}/api/player/hub-album" +
                    if (meta != null && meta.albumId.isNotBlank()) {
                        "?album_id=${Uri.encode(meta.albumId)}" +
                            "&artist_id=${Uri.encode(meta.artistId)}" +
                            "&artist=${Uri.encode(track.artist)}"
                    } else {
                        // History track: resolve the album from metadata.
                        "?artist=${Uri.encode(track.artist)}" +
                            "&title=${Uri.encode(track.title)}" +
                            "&album=${Uri.encode(track.album)}" +
                            "&duration_ms=${track.durationMs}"
                    }
                connection = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 10_000
                    readTimeout = 30_000
                    setRequestProperty("X-Api-Key", BuildConfig.HUB_API_KEY)
                }
                val code = connection.responseCode
                if (code != 200) {
                    loadError = when (code) {
                        401 -> "APIキーが合っていないみたい"
                        404 -> "アルバムを特定できなかった"
                        503 -> "サーバー側のキー未設定"
                        else -> "取得できなかった（$code）"
                    }
                    null
                } else {
                    JSONObject(
                        connection.inputStream.bufferedReader(Charsets.UTF_8)
                            .use { it.readText() }
                    )
                }
            } catch (e: Exception) {
                loadError = "取得できなかった"
                null
            } finally { connection?.disconnect() }
        }
        loading = false
        if (fetched != null) {
            val album = fetched.optJSONObject("album")
            if (album != null) {
                albumName = album.optString("name", track.album)
                if (!album.isNull("score")) albumScore = album.optDouble("score")
                resolvedAlbumId = album.optString("id", resolvedAlbumId)
                jacketUrl = album.optString("image", jacketUrl)
                if (resolvedAlbumId.isNotBlank()) {
                    onResolved(
                        NowAlbumMeta(
                            albumId = resolvedAlbumId,
                            artistId = meta?.artistId ?: "",
                            imageUrl = jacketUrl,
                            score = albumScore,
                            totalTracks = album.optInt("total_tracks", 0),
                        )
                    )
                }
            }
            val arr = fetched.optJSONArray("tracks") ?: JSONArray()
            val list = (0 until arr.length()).map { i ->
                val t = arr.getJSONObject(i)
                AlbumSheetTrack(
                    id = t.optString("id"),
                    name = t.optString("name"),
                    trackNumber = t.optInt("track_number", i + 1),
                    durationMs = t.optLong("duration_ms"),
                    rating = t.optInt("rating", 0),
                    excluded = t.optBoolean("excluded", false),
                )
            }
            sheetTracks = list
            ratingById = list.associate { it.id to it.rating }
            excludedById = list.associate { it.id to it.excluded }
            val currentIndex = list.indexOfFirst {
                it.name.equals(track.title, ignoreCase = true)
            }
            if (currentIndex > 0) {
                // Keep one row of context above the selected track.
                listState.scrollToItem((currentIndex - 1).coerceAtLeast(0))
            }
        }
    }

    fun enqueueSheetRating(t: AlbumSheetTrack, rating: Int?, excluded: Boolean?) {
        RatingQueue.enqueue(
            context,
            RatingRequest(
                requestId = UUID.randomUUID().toString(),
                artist = track.artist,
                title = t.name,
                album = albumName,
                durationMs = t.durationMs,
                rating = rating,
                excluded = excluded,
                trackId = t.id,
            ),
        )
    }


    // Direct rating from the sheet: optimistic stars + score estimate,
    // sent through RatingQueue with the Spotify track id attached.
    fun applySheetRating(t: AlbumSheetTrack, next: Int) {
        val rating = ratingById[t.id] ?: 0
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        ratingById = ratingById + (t.id to next)
        val curScore = albumScore
        if (curScore != null && sheetTracks.isNotEmpty()) {
            val estimated = (curScore +
                (starPoints(next) - starPoints(rating)) / sheetTracks.size)
                .coerceAtLeast(0.0)
            albumScore = estimated
            if (resolvedAlbumId.isNotBlank()) {
                onResolved(
                    NowAlbumMeta(
                        albumId = resolvedAlbumId,
                        artistId = meta?.artistId ?: "",
                        imageUrl = jacketUrl,
                        score = estimated,
                        totalTracks = sheetTracks.size,
                    )
                )
            }
        }
        enqueueSheetRating(t, next, null)
    }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = HubColors.Surface) {
        Column(
            modifier = Modifier.fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                AlbumJacket(jacketUrl)
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        albumName, color = HubColors.Text, fontSize = 15.sp,
                        fontWeight = FontWeight.Bold, maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        track.artist +
                            if (sheetTracks.isNotEmpty()) " · ${sheetTracks.size}曲" else "",
                        color = HubColors.Muted, fontSize = 12.sp,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                ScoreRing(albumScore)
            }
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "人気3曲をTankへ", color = if (top3Done) HubColors.LedGreen
                        else HubColors.Muted,
                    fontSize = 12.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(HubColors.Surface2)
                        .border(
                            1.dp,
                            if (top3Done) HubColors.LedGreen else HubColors.Border,
                            RoundedCornerShape(999.dp),
                        )
                        .clickable(enabled = !top3Done && resolvedAlbumId.isNotBlank()) {
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            scope.launch {
                                val ok = hubPost(
                                    "/api/album-tank",
                                    JSONObject().put(
                                        "album_ids", JSONArray().put(resolvedAlbumId)
                                    ),
                                )
                                if (ok) top3Done = true
                            }
                        }
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                )
                Spacer(Modifier.weight(1f))
                Text(
                    "キュー / Tank / INT・行タップで評価キー", color = HubColors.Muted, fontSize = 10.sp,
                    fontFamily = FontFamily.Monospace,
                )
            }
            Spacer(Modifier.height(6.dp))
            when {
                loading -> Text(
                    "読み込み中…", color = HubColors.Muted, fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 16.dp),
                )
                loadError != null -> Text(
                    loadError ?: "", color = HubColors.LedOrange, fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 16.dp),
                )
                else -> LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxWidth().height(420.dp),
                ) {
                    items(sheetTracks, key = { it.id }) { t ->
                        val rating = ratingById[t.id] ?: 0
                        val excluded = excludedById[t.id] == true
                        val isCurrent = t.name.equals(track.title, ignoreCase = true)
                        Column {
                        Row(
                            modifier = Modifier.fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(
                                    if (isCurrent) HubColors.Surface2
                                    else Color.Transparent
                                )
                                .clickable {
                                    expandedId =
                                        if (expandedId == t.id) null else t.id
                                }
                                .padding(horizontal = 6.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                t.trackNumber.toString(), color = HubColors.Muted,
                                fontSize = 11.sp, fontFamily = FontFamily.Monospace,
                                textAlign = TextAlign.End,
                                modifier = Modifier.width(20.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    t.name + if (isCurrent) " ♪" else "",
                                    color = if (isCurrent) HubColors.LedGreen
                                        else HubColors.Text,
                                    fontSize = 13.sp,
                                    fontWeight = if (isCurrent) FontWeight.Bold
                                        else FontWeight.Normal,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                                )
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    (1..5).forEach { n ->
                                        val timeless = n == 5 && rating == 6
                                        Text(
                                            if (timeless) "TIMELESS" else "★",
                                            color = when {
                                                timeless -> HubColors.Gold
                                                rating >= n -> HubColors.Gold
                                                else -> HubColors.LedOff
                                            },
                                            fontSize = if (timeless) 9.sp else 14.sp,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier
                                                .clickable {
                                                    val next = when {
                                                        n == 5 && rating == 5 -> 6
                                                        n == 5 && rating == 6 -> 5
                                                        else -> n
                                                    }
                                                    applySheetRating(t, next)
                                                }
                                                .padding(horizontal = 2.dp, vertical = 2.dp),
                                        )
                                    }
                                    Spacer(Modifier.width(6.dp))
                                    Text(
                                        formatDuration(t.durationMs),
                                        color = HubColors.Muted, fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace,
                                    )
                                }
                            }
                            listOf("queue", "tank", "int").forEach { kind ->
                                val done = when (kind) {
                                    "queue" -> t.id in queuedIds
                                    "tank" -> t.id in tankedIds
                                    else -> excluded
                                }
                                val busy = "${t.id}:$kind" in busyIds
                                Box(
                                    modifier = Modifier.size(38.dp)
                                        .clip(RoundedCornerShape(9.dp))
                                        .background(HubColors.Surface2)
                                        .border(
                                            1.dp,
                                            when {
                                                done && kind == "int" ->
                                                    HubColors.LedOrange
                                                done -> HubColors.LedGreen
                                                else -> HubColors.Border
                                            },
                                            RoundedCornerShape(9.dp),
                                        )
                                        .clickable(enabled = !busy) {
                                            haptic.performHapticFeedback(
                                                HapticFeedbackType.LongPress
                                            )
                                            when (kind) {
                                                "int" -> {
                                                    val next = !excluded
                                                    excludedById = excludedById +
                                                        (t.id to next)
                                                    enqueueSheetRating(t, null, next)
                                                }
                                                "queue", "tank" -> {
                                                    if (!done) {
                                                        busyIds = busyIds +
                                                            "${t.id}:$kind"
                                                        scope.launch {
                                                            val ok = if (kind == "queue") {
                                                                hubPost(
                                                                    "/api/player/queue",
                                                                    JSONObject().put(
                                                                        "track_id", t.id
                                                                    ),
                                                                )
                                                            } else {
                                                                hubPost(
                                                                    "/api/album-tank",
                                                                    JSONObject().put(
                                                                        "track_ids",
                                                                        JSONArray().put(t.id),
                                                                    ),
                                                                )
                                                            }
                                                            busyIds = busyIds -
                                                                "${t.id}:$kind"
                                                            if (ok && kind == "queue") {
                                                                queuedIds = queuedIds + t.id
                                                            }
                                                            if (ok && kind == "tank") {
                                                                tankedIds = tankedIds + t.id
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    SheetIcon(
                                        kind,
                                        color = when {
                                            busy -> HubColors.Muted
                                            done && kind == "int" ->
                                                HubColors.LedOrange
                                            done -> HubColors.LedGreen
                                            else -> HubColors.Text
                                        },
                                    )
                                }
                                Spacer(Modifier.width(6.dp))
                            }
                        }
                        AnimatedVisibility(visible = expandedId == t.id) {
                            Row(
                                modifier = Modifier.fillMaxWidth()
                                    .padding(horizontal = 6.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                            ) {
                                (1..5).forEach { n ->
                                    val timeless = n == 5 && rating == 6
                                    val selected = rating == n || timeless
                                    Box(
                                        modifier = Modifier.weight(1f).height(40.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .background(
                                                if (selected) HubColors.Surface2
                                                else HubColors.Bg
                                            )
                                            .border(
                                                1.dp,
                                                when {
                                                    timeless -> HubColors.Gold
                                                    selected -> HubColors.LedGreen
                                                    else -> HubColors.Border
                                                },
                                                RoundedCornerShape(8.dp),
                                            )
                                            .clickable {
                                                val next = when {
                                                    n == 5 && rating == 5 -> 6
                                                    n == 5 && rating == 6 -> 5
                                                    else -> n
                                                }
                                                applySheetRating(t, next)
                                            },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(
                                            if (timeless) "TIMELESS"
                                            else n.toString(),
                                            color = if (timeless) HubColors.Gold
                                                else HubColors.Text,
                                            fontSize = if (timeless) 8.sp else 14.sp,
                                            fontWeight = FontWeight.Bold,
                                            fontFamily = FontFamily.Monospace,
                                        )
                                    }
                                }
                                Box(
                                    modifier = Modifier.weight(1.2f).height(40.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(
                                            if (excluded) HubColors.Surface2
                                            else HubColors.Bg
                                        )
                                        .border(
                                            1.dp,
                                            if (excluded) HubColors.LedOrange
                                            else HubColors.Border,
                                            RoundedCornerShape(8.dp),
                                        )
                                        .clickable {
                                            haptic.performHapticFeedback(
                                                HapticFeedbackType.LongPress
                                            )
                                            val next = !excluded
                                            excludedById = excludedById +
                                                (t.id to next)
                                            enqueueSheetRating(t, null, next)
                                        },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        "INT", color = HubColors.Text,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        fontFamily = FontFamily.Monospace,
                                    )
                                }
                                Box(
                                    modifier = Modifier.weight(1.2f).height(40.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(HubColors.Bg)
                                        .border(
                                            1.dp, HubColors.Border,
                                            RoundedCornerShape(8.dp),
                                        )
                                        .clickable(enabled = rating != 0) {
                                            applySheetRating(t, 0)
                                        },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        "クリア",
                                        color = if (rating != 0) HubColors.Text
                                            else HubColors.Muted,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                    )
                                }
                            }
                        }
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
        }
    }
}

private fun formatDuration(ms: Long): String {
    if (ms <= 0) return ""
    val totalSec = ms / 1000
    return String.format(Locale.US, "%d:%02d", totalSec / 60, totalSec % 60)
}

private data class HubTrack(
    val title: String,
    val artist: String,
    val album: String,
    val durationMs: Long,
    val isNow: Boolean,
    val isPlaying: Boolean = false,
) {
    val key: String get() = "$artist|$title"
}

private data class UndoInfo(
    val requestId: String,
    val track: HubTrack,
    val prevRating: Int?,
    val prevExcluded: Boolean?,
    val isExcludedUndo: Boolean,
    val label: String,
    val deadlineMs: Long,
    val prevScore: Double? = null,
)

/** Recent tracks from the scrobbler log, newest first, current excluded. */
private fun recentTracks(context: Context, currentKey: String?): List<HubTrack> {
    val raw = context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        .getString("log", null) ?: return emptyList()
    val arr = try { JSONArray(raw) } catch (e: Exception) { return emptyList() }
    val out = mutableListOf<HubTrack>()
    val seen = mutableSetOf<String>()
    for (i in arr.length() - 1 downTo 0) {
        val obj = arr.optJSONObject(i) ?: continue
        val title = obj.optString("title", "")
        val artist = obj.optString("artist", "")
        if (title.isBlank() || artist.isBlank()) continue
        val key = "$artist|$title"
        if (key == currentKey || key in seen) continue
        seen.add(key)
        out.add(
            HubTrack(
                title = title,
                artist = artist,
                album = obj.optString("album", ""),
                durationMs = obj.optLong("duration_ms", 0),
                isNow = false,
            )
        )
        if (out.size >= 3) break
    }
    return out
}

/**
 * NOW PLAYING card (phase 2b): NOW + last 3 tracks, swipe to switch,
 * hardware-style rating keys 1-6 + INT. Ratings go through RatingQueue
 * (offline-safe, FIFO). Visible while playing and for
 * NOW_PLAYING_PAUSE_VISIBLE_MS after pausing.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
private fun NowPlayingCard(resumeTick: Int) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val liveNow by ScrobblerService.nowPlaying.collectAsState()
    val queueItems by RatingQueue.items.collectAsState()

    var nowMs by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            nowMs = System.currentTimeMillis()
        }
    }
    LaunchedEffect(resumeTick) {
        RatingQueue.load(context)
        RatingQueue.schedule(context)
    }

    // Seed from persisted session until the service ticks in this process.
    val seed = remember(resumeTick) {
        val prefs = context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val title = prefs.getString("sess_title", "") ?: ""
        if (title.isBlank()) null else HubNowPlaying(
            title = title,
            artist = prefs.getString("sess_artist", "") ?: "",
            album = prefs.getString("sess_album", "") ?: "",
            durationMs = prefs.getLong("sess_duration", 0),
            isPlaying = prefs.getBoolean("sess_playing", false),
            pausedSinceMs = if (prefs.getBoolean("sess_playing", false)) 0
                else prefs.getLong("sess_saved_at", 0),
            updatedAtMs = prefs.getLong("sess_saved_at", 0),
        )
    }
    val effective = liveNow ?: seed
    val nowVisible = effective != null && if (effective.isPlaying) {
        nowMs - effective.updatedAtMs < LauncherConfig.NOW_PLAYING_PAUSE_VISIBLE_MS
    } else {
        effective.pausedSinceMs > 0 &&
            nowMs - effective.pausedSinceMs < LauncherConfig.NOW_PLAYING_PAUSE_VISIBLE_MS
    }
    val nowTrack = if (nowVisible && effective != null) HubTrack(
        title = effective.title,
        artist = effective.artist,
        album = effective.album,
        durationMs = effective.durationMs,
        isNow = true,
        isPlaying = effective.isPlaying,
    ) else null
    val history = remember(resumeTick, effective?.trackKey) {
        recentTracks(context, effective?.trackKey)
    }
    val tracks = listOfNotNull(nowTrack) + history

    // Display state: known rating per track (null = unknown), optimistic
    // after a tap, reverted if the server parks the request.
    var ratingByKey by remember { mutableStateOf<Map<String, Int?>>(emptyMap()) }
    var excludedByKey by remember { mutableStateOf<Map<String, Boolean>>(emptyMap()) }
    var optimisticByKey by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var revertByRequest by remember {
        mutableStateOf<Map<String, UndoInfo>>(emptyMap())
    }
    var undo by remember { mutableStateOf<UndoInfo?>(null) }
    var undoSecondsLeft by remember { mutableStateOf(0) }
    var flashKey by remember { mutableStateOf<String?>(null) }
    var nowTrackId by remember { mutableStateOf<Pair<String, String>?>(null) }
    var showQueueSheet by remember { mutableStateOf(false) }
    // Album meta per track: NOW from now-playing?minimal=true, history
    // tracks once their sheet resolves the album server-side.
    var metaByKey by remember {
        mutableStateOf<Map<String, NowAlbumMeta>>(emptyMap())
    }
    var sheetTrack by remember { mutableStateOf<HubTrack?>(null) }

    LaunchedEffect(flashKey) {
        if (flashKey != null) {
            delay(350)
            flashKey = null
        }
    }
    LaunchedEffect(undo?.requestId) {
        val info = undo ?: return@LaunchedEffect
        while (true) {
            val leftMs = info.deadlineMs - System.currentTimeMillis()
            if (leftMs <= 0) {
                if (undo?.requestId == info.requestId) undo = null
                break
            }
            undoSecondsLeft = ((leftMs + 999) / 1000).toInt()
            delay(200)
        }
    }
    // Parked requests (ambiguous / auth): the optimistic display was
    // wrong, put the previous value back.
    LaunchedEffect(queueItems) {
        queueItems
            .filter {
                it.state == RatingState.NEEDS_CONFIRM ||
                    it.state == RatingState.AUTH_ERROR
            }
            .forEach { item ->
                val info = revertByRequest[item.requestId] ?: return@forEach
                if (optimisticByKey[info.track.key] == item.requestId) {
                    ratingByKey = ratingByKey + (info.track.key to info.prevRating)
                    val parkedMeta = metaByKey[info.track.key]
                    if (parkedMeta != null && info.prevScore != null) {
                        metaByKey = metaByKey + (info.track.key to
                            parkedMeta.copy(score = info.prevScore))
                    }
                    if (info.isExcludedUndo) {
                        excludedByKey = excludedByKey +
                            (info.track.key to (info.prevExcluded ?: false))
                    }
                    optimisticByKey = optimisticByKey - info.track.key
                }
            }
    }
    // After a rating lands (queue drains), refetch the album score so
    // the ring follows star changes instead of freezing at fetch time.
    var queueWasBusy by remember { mutableStateOf(false) }
    LaunchedEffect(queueItems) {
        if (queueItems.isNotEmpty()) {
            queueWasBusy = true
            return@LaunchedEffect
        }
        if (!queueWasBusy) return@LaunchedEffect
        queueWasBusy = false
        val track = nowTrack ?: return@LaunchedEffect
        delay(600)
        val fetched = withContext(Dispatchers.IO) {
            var connection: HttpURLConnection? = null
            try {
                connection = (URL(
                    "${LauncherConfig.DEEPDIVE_BASE}/api/player/now-playing?minimal=true"
                ).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 10_000
                    readTimeout = 15_000
                }
                if (connection.responseCode != 200) null else {
                    JSONObject(
                        connection.inputStream.bufferedReader(Charsets.UTF_8)
                            .use { it.readText() }
                    )
                }
            } catch (e: Exception) { null } finally { connection?.disconnect() }
        } ?: return@LaunchedEffect
        if (!fetched.optString("name", "").equals(track.title, ignoreCase = true)) {
            return@LaunchedEffect
        }
        val meta = metaByKey[track.key]
        if (meta != null && !fetched.isNull("album_score")) {
            val authoritative = fetched.optDouble("album_score")
            metaByKey = metaByKey.mapValues { (_, m) ->
                if (m.albumId == meta.albumId) {
                    m.copy(score = authoritative)
                } else m
            }
        }
    }
    // NOW track: fetch Spotify id + current rating for display and for
    // the track_id fast path. Meta-only rating still works if this
    // has not landed yet when the user taps.
    LaunchedEffect(nowTrack?.key, resumeTick) {
        val track = nowTrack ?: return@LaunchedEffect
        // Right after a skip, Spotify's now-playing can still report
        // the previous track; retry until it catches up so the rating
        // display does not stay blank on an already-rated track.
        repeat(6) { attempt ->
            if (attempt > 0) delay(1_500)
            val fetched = withContext(Dispatchers.IO) {
                var connection: HttpURLConnection? = null
                try {
                    connection = (URL(
                        "${LauncherConfig.DEEPDIVE_BASE}/api/player/now-playing?minimal=true"
                    ).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 10_000
                        readTimeout = 15_000
                    }
                    if (connection.responseCode != 200) null else {
                        val text = connection.inputStream
                            .bufferedReader(Charsets.UTF_8).use { it.readText() }
                        JSONObject(text)
                    }
                } catch (e: Exception) { null } finally {
                    connection?.disconnect()
                }
            }
            if (fetched != null) {
                val fetchedTitle = fetched.optString("name", "")
                val fetchedArtist = fetched.optString("artist", "")
                val titleMatches =
                    fetchedTitle.equals(track.title, ignoreCase = true)
                val artistMatches =
                    fetchedArtist.equals(track.artist, ignoreCase = true) ||
                        track.artist.startsWith(fetchedArtist, ignoreCase = true)
                // MediaSession and the Spotify API can disagree on the
                // artist's display name (e.g. HANABIE. vs 花冷え。), so
                // also accept an exact album + duration match. Without
                // this the rating/score fetch retries and gives up,
                // leaving the star keys blank on a rated track.
                val fetchedAlbum = fetched.optString("album", "")
                val fetchedDuration = fetched.optLong("duration_ms", 0L)
                val albumMatches = fetchedAlbum.isNotBlank() &&
                    fetchedAlbum.equals(track.album, ignoreCase = true)
                val durationMatches = fetchedDuration > 0 && track.durationMs > 0 &&
                    kotlin.math.abs(fetchedDuration - track.durationMs) <= 2_000L
                if (titleMatches &&
                    (artistMatches || (albumMatches && durationMatches))) {
                    val id = fetched.optString("id", "")
                    if (id.isNotBlank()) nowTrackId = track.key to id
                    val meta = NowAlbumMeta(
                        albumId = fetched.optString("album_id", ""),
                        artistId = fetched.optString("artist_id", ""),
                        imageUrl = fetched.optString("image", ""),
                        score = if (fetched.isNull("album_score")) null
                            else fetched.optDouble("album_score"),
                        totalTracks = fetched.optInt("album_total_tracks", 0),
                    )
                    metaByKey = metaByKey.mapValues { (_, m) ->
                        if (m.albumId == meta.albumId && meta.score != null) {
                            m.copy(score = meta.score)
                        } else m
                    } + (track.key to meta)
                    if (optimisticByKey[track.key] == null) {
                        ratingByKey = ratingByKey +
                            (track.key to fetched.optInt("rating", 0))
                        excludedByKey = excludedByKey +
                            (track.key to fetched.optBoolean("excluded", false))
                    }
                    return@LaunchedEffect
                }
            }
        }
    }

    fun enqueueRating(track: HubTrack, rating: Int?, excluded: Boolean?, label: String) {
        val request = RatingRequest(
            requestId = UUID.randomUUID().toString(),
            artist = track.artist,
            title = track.title,
            album = track.album,
            durationMs = track.durationMs,
            rating = rating,
            excluded = excluded,
            trackId = if (track.isNow && nowTrackId?.first == track.key) {
                nowTrackId?.second
            } else null,
        )
        val info = UndoInfo(
            requestId = request.requestId,
            track = track,
            prevRating = ratingByKey[track.key],
            prevExcluded = excludedByKey[track.key],
            isExcludedUndo = excluded != null,
            label = label,
            deadlineMs = System.currentTimeMillis() +
                LauncherConfig.RATING_UNDO_WINDOW_MS,
            prevScore = metaByKey[track.key]?.score,
        )
        RatingQueue.enqueue(context, request)
        optimisticByKey = optimisticByKey + (track.key to request.requestId)
        revertByRequest = revertByRequest + (request.requestId to info)
        undo = info
    }

    fun tapRating(track: HubTrack, rating: Int) {
        // Keys are 1..5; tapping 5 again promotes to 6 (TIMELESS),
        // tapping it once more drops back to 5.
        val current = ratingByKey[track.key]
        val next = when {
            rating == 5 && current == 5 -> 6
            rating == 5 && current == 6 -> 5
            else -> rating
        }
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        flashKey = "${track.key}:$rating"
        enqueueRating(
            track, next, null,
            if (next == 6) "TIMELESS" else "★$next",
        )
        ratingByKey = ratingByKey + (track.key to next)
        // Optimistic score: estimate from the point delta right away;
        // the authoritative value replaces it when the queue drains
        // (and the estimate is reverted if the request parks).
        val meta = metaByKey[track.key]
        if (meta?.score != null && meta.totalTracks > 0 && current != null) {
            val delta = (starPoints(next) - starPoints(current)) /
                meta.totalTracks
            val estimated = (meta.score + delta).coerceAtLeast(0.0)
            metaByKey = metaByKey.mapValues { (_, m) ->
                if (m.albumId == meta.albumId) m.copy(score = estimated) else m
            }
        }
    }

    fun tapExcluded(track: HubTrack) {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        flashKey = "${track.key}:INT"
        val next = !(excludedByKey[track.key] ?: false)
        enqueueRating(track, null, next, if (next) "INT除外" else "INT解除")
        excludedByKey = excludedByKey + (track.key to next)
    }

    fun doUndo(info: UndoInfo) {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        if (!RatingQueue.cancelIfUnsent(context, info.requestId)) {
            // Already sent (or sending): queue an UNDO that resolves the
            // previous values from the server response, in FIFO order.
            RatingQueue.enqueue(
                context,
                RatingRequest(
                    requestId = UUID.randomUUID().toString(),
                    artist = info.track.artist,
                    title = info.track.title,
                    album = info.track.album,
                    durationMs = info.track.durationMs,
                    undoOf = info.requestId,
                ),
            )
        }
        ratingByKey = ratingByKey + (info.track.key to info.prevRating)
        val undoMeta = metaByKey[info.track.key]
        if (undoMeta != null && info.prevScore != null) {
            metaByKey = metaByKey + (info.track.key to
                undoMeta.copy(score = info.prevScore))
        }
        if (info.isExcludedUndo) {
            excludedByKey = excludedByKey +
                (info.track.key to (info.prevExcluded ?: false))
        }
        optimisticByKey = optimisticByKey - info.track.key
        undo = null
    }

    Column(modifier = Modifier.fillMaxWidth()) {
        if (tracks.isEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(HubColors.Surface)
                    .border(1.dp, HubColors.Border, RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier.size(8.dp).clip(CircleShape)
                        .background(HubColors.LedOff),
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    "再生中の曲はここに出るよ",
                    color = HubColors.Muted, fontSize = 13.sp,
                )
            }
        } else {
            val pagerState = rememberPagerState(pageCount = { tracks.size })
            LaunchedEffect(nowTrack?.key) {
                if (nowTrack != null && pagerState.currentPage != 0) {
                    pagerState.scrollToPage(0)
                }
            }
            val page = pagerState.currentPage.coerceIn(0, tracks.lastIndex)
            Column(
                modifier = Modifier.fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(HubColors.Surface)
                    .border(1.dp, HubColors.Border, RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 9.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier.size(8.dp).clip(CircleShape)
                            .background(
                                if (tracks[page].isNow && tracks[page].isPlaying) {
                                    HubColors.LedGreen
                                } else HubColors.LedOff
                            ),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        if (tracks[page].isNow) "NOW PLAYING"
                        else "直近 ${page - if (nowTrack != null) 0 else -1}",
                        color = HubColors.Muted, fontSize = 9.sp,
                        fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
                    )
                    Spacer(Modifier.weight(1f))
                    if (tracks.size > 1) {
                        Text(
                            "‹", color = HubColors.Muted, fontSize = 16.sp,
                            modifier = Modifier
                                .clickable {
                                    scope.launch {
                                        pagerState.animateScrollToPage(
                                            (page - 1).coerceAtLeast(0)
                                        )
                                    }
                                }
                                .padding(horizontal = 8.dp),
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            tracks.indices.forEach { i ->
                                Box(
                                    modifier = Modifier.size(5.dp).clip(CircleShape)
                                        .background(
                                            if (i == page) HubColors.Text
                                            else HubColors.LedOff
                                        ),
                                )
                            }
                        }
                        Text(
                            "›", color = HubColors.Muted, fontSize = 16.sp,
                            modifier = Modifier
                                .clickable {
                                    scope.launch {
                                        pagerState.animateScrollToPage(
                                            (page + 1).coerceAtMost(tracks.lastIndex)
                                        )
                                    }
                                }
                                .padding(horizontal = 8.dp),
                        )
                    }
                }
                Spacer(Modifier.height(4.dp))
                HorizontalPager(state = pagerState) { pageIndex ->
                    val track = tracks[pageIndex]
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            val meta = metaByKey[track.key]
                            AlbumJacket(meta?.imageUrl) {
                                sheetTrack = track
                            }
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    track.title, color = HubColors.Text,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.Bold, maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    listOf(track.artist, track.album)
                                        .filter { it.isNotBlank() }
                                        .joinToString(" — "),
                                    color = HubColors.Muted, fontSize = 12.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Spacer(Modifier.width(10.dp))
                            ScoreRing(meta?.score) { sheetTrack = track }
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            (1..5).forEach { rating ->
                                val timeless = rating == 5 &&
                                    ratingByKey[track.key] == 6
                                val selected = ratingByKey[track.key] == rating ||
                                    timeless
                                val flashing = flashKey == "${track.key}:$rating"
                                Box(
                                    modifier = Modifier.weight(1f).height(42.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(
                                            when {
                                                flashing -> HubColors.LedOrange
                                                selected -> HubColors.Surface2
                                                else -> HubColors.Bg
                                            }
                                        )
                                        .border(
                                            1.dp,
                                            when {
                                                timeless -> HubColors.Gold
                                                selected || flashing ->
                                                    HubColors.LedGreen
                                                else -> HubColors.Border
                                            },
                                            RoundedCornerShape(8.dp),
                                        )
                                        .clickable { tapRating(track, rating) },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        if (timeless) "TIMELESS"
                                        else rating.toString(),
                                        color = when {
                                            flashing -> HubColors.Bg
                                            timeless -> HubColors.Gold
                                            else -> HubColors.Text
                                        },
                                        fontSize = if (timeless) 9.sp else 15.sp,
                                        fontWeight = FontWeight.Bold,
                                        fontFamily = FontFamily.Monospace,
                                    )
                                }
                            }
                            val excludedSelected = excludedByKey[track.key] == true
                            val intFlashing = flashKey == "${track.key}:INT"
                            Box(
                                modifier = Modifier.weight(1.3f).height(42.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(
                                        when {
                                            intFlashing -> HubColors.LedOrange
                                            excludedSelected -> HubColors.Surface2
                                            else -> HubColors.Bg
                                        }
                                    )
                                    .border(
                                        1.dp,
                                        if (excludedSelected || intFlashing) {
                                            HubColors.LedOrange
                                        } else HubColors.Border,
                                        RoundedCornerShape(8.dp),
                                    )
                                    .clickable { tapExcluded(track) },
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    "INT",
                                    color = if (intFlashing) HubColors.Bg
                                        else HubColors.Text,
                                    fontSize = 12.sp, fontWeight = FontWeight.Bold,
                                    fontFamily = FontFamily.Monospace,
                                )
                            }
                        }
                    }
                }
                AnimatedVisibility(visible = undo != null) {
                    val info = undo
                    if (info != null) {
                        Row(
                            modifier = Modifier.fillMaxWidth()
                                .padding(top = 8.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(HubColors.Surface2)
                                .border(1.dp, HubColors.LedOrange, RoundedCornerShape(8.dp))
                                .clickable { doUndo(info) }
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                "${info.track.title} を ${info.label} にした",
                                color = HubColors.Text, fontSize = 12.sp,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                "UNDO ${undoSecondsLeft}s",
                                color = HubColors.LedOrange, fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                fontFamily = FontFamily.Monospace,
                            )
                        }
                    }
                }
            }
        }

        // Queue status: always visible while anything is parked/pending,
        // even after the card itself has folded away.
        if (queueItems.isNotEmpty()) {
            val pending = queueItems.count {
                it.state == RatingState.PENDING || it.state == RatingState.SENDING
            }
            val confirm = queueItems.count { it.state == RatingState.NEEDS_CONFIRM }
            val auth = queueItems.count { it.state == RatingState.AUTH_ERROR }
            val parts = listOfNotNull(
                if (pending > 0) "送信待ち $pending" else null,
                if (confirm > 0) "要確認 $confirm" else null,
                if (auth > 0) "認証エラー $auth" else null,
            )
            Row(
                modifier = Modifier.fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 2.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(HubColors.Surface)
                    .border(
                        1.dp,
                        if (confirm > 0 || auth > 0) HubColors.LedOrange
                        else HubColors.Border,
                        RoundedCornerShape(8.dp),
                    )
                    .clickable { showQueueSheet = true }
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier.size(8.dp).clip(CircleShape)
                        .background(
                            if (confirm > 0 || auth > 0) HubColors.LedOrange
                            else HubColors.LedOff
                        ),
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    "評価キュー: ${parts.joinToString(" · ")}（タップで確認）",
                    color = HubColors.Muted, fontSize = 12.sp,
                )
            }
        }
    }

    val openSheetTrack = sheetTrack
    if (openSheetTrack != null) {
        AlbumTracksSheet(
            track = openSheetTrack,
            meta = metaByKey[openSheetTrack.key],
            onResolved = { resolved ->
                // One score per album: share it across every track page
                // that resolved to the same album.
                metaByKey = metaByKey.mapValues { (_, m) ->
                    if (m.albumId == resolved.albumId && resolved.score != null) {
                        m.copy(score = resolved.score)
                    } else m
                } + (openSheetTrack.key to resolved)
            },
            onDismiss = { sheetTrack = null },
        )
    }

    if (showQueueSheet) {
        ModalBottomSheet(
            onDismissRequest = { showQueueSheet = false },
            containerColor = HubColors.Surface,
        ) {
            Column(
                modifier = Modifier.fillMaxWidth()
                    .navigationBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 8.dp),
            ) {
                Text("評価キュー", color = HubColors.Text, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(4.dp))
                Text(
                    "要確認は自動で保存できなかった曲。DeepDive側で手動評価して、ここでは破棄してね。",
                    color = HubColors.Muted, fontSize = 12.sp,
                )
                Spacer(Modifier.height(10.dp))
                if (queueItems.isEmpty()) {
                    Text("キューは空だよ", color = HubColors.Muted, fontSize = 13.sp)
                }
                queueItems.forEach { item ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                "${item.title} — ${item.artist}",
                                color = HubColors.Text, fontSize = 13.sp,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                            val action = when {
                                item.undoOf != null -> "UNDO"
                                item.rating != null -> "★${item.rating}"
                                item.excluded == true -> "INT除外"
                                item.excluded == false -> "INT解除"
                                else -> ""
                            }
                            val stateLabel = when (item.state) {
                                RatingState.PENDING -> "送信待ち"
                                RatingState.SENDING -> "送信中"
                                RatingState.NEEDS_CONFIRM -> "要確認"
                                RatingState.AUTH_ERROR -> "認証エラー"
                            }
                            Text(
                                listOf(action, stateLabel, item.detail)
                                    .filter { it.isNotBlank() }.joinToString(" · "),
                                color = HubColors.Muted, fontSize = 11.sp,
                                maxLines = 2, overflow = TextOverflow.Ellipsis,
                            )
                        }
                        if (item.state != RatingState.SENDING) {
                            TextButton(onClick = {
                                RatingQueue.discard(context, item.requestId)
                                val info = revertByRequest[item.requestId]
                                if (info != null &&
                                    optimisticByKey[info.track.key] == item.requestId
                                ) {
                                    ratingByKey = ratingByKey +
                                        (info.track.key to info.prevRating)
                                    if (info.isExcludedUndo) {
                                        excludedByKey = excludedByKey +
                                            (info.track.key to
                                                (info.prevExcluded ?: false))
                                    }
                                    optimisticByKey = optimisticByKey - info.track.key
                                }
                            }) {
                                Text("破棄", color = HubColors.LedOrange)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun PadsSection(
    pads: List<PadSlot>,
    collapsed: Boolean,
    onToggleCollapse: () -> Unit,
    onPadAction: (PadSlot, Boolean) -> Unit,
    onPadLongPress: (PadSlot) -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().clickable { onToggleCollapse() }
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "PADS", color = HubColors.Muted, fontSize = 9.sp,
                fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
            )
            Spacer(Modifier.weight(1f))
            Text(if (collapsed) "＋" else "−", color = HubColors.Muted, fontSize = 13.sp)
        }
        AnimatedVisibility(visible = !collapsed) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                pads.chunked(4).forEach { rowPads ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        rowPads.forEach { slot ->
                            PadButton(
                                slot = slot,
                                modifier = Modifier.weight(1f),
                                onAction = { secondary -> onPadAction(slot, secondary) },
                                onLongPress = { onPadLongPress(slot) },
                            )
                        }
                        repeat(4 - rowPads.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

/**
 * One pad (phase 3): tap = primary, pull down past
 * PAD_PULL_THRESHOLD_DP and release = secondary. Crossing the
 * threshold fires a haptic and highlights the secondary label; the
 * pad face follows the finger a little so the pull is visible.
 * Long-press (or tapping an empty pad) opens assignment.
 */
@Composable
private fun PadButton(
    slot: PadSlot,
    modifier: Modifier,
    onAction: (Boolean) -> Unit,
    onLongPress: () -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    var pullPx by remember(slot.id) { mutableStateOf(0f) }
    var armed by remember(slot.id) { mutableStateOf(false) }
    val hasSecondary = slot.secondary != null &&
        slot.secondary.type != PadActionType.EMPTY
    Box(
        modifier = modifier.height(52.dp)
            .offset { IntOffset(0, (pullPx * 0.35f).roundToInt()) }
            .clip(RoundedCornerShape(10.dp))
            .background(
                when {
                    armed -> HubColors.Surface2
                    slot.isEmpty -> HubColors.Bg
                    else -> HubColors.Surface2
                }
            )
            .border(
                if (armed) 2.dp else 1.dp,
                if (armed) HubColors.LedOrange else HubColors.Border,
                RoundedCornerShape(10.dp),
            )
            .pointerInput(slot) {
                val thresholdPx = LauncherConfig.PAD_PULL_THRESHOLD_DP.dp.toPx()
                awaitPointerEventScope {
                    while (true) {
                        val down = awaitPointerEvent().changes
                            .firstOrNull { it.pressed } ?: continue
                        val downPos = down.position
                        val downTime = down.uptimeMillis
                        var maxPull = 0f
                        var up = false
                        var upTime = downTime
                        while (!up) {
                            val event = awaitPointerEvent()
                            val change = event.changes
                                .firstOrNull { it.id == down.id } ?: break
                            if (!change.pressed) {
                                up = true
                                upTime = change.uptimeMillis
                            } else {
                                val dy = change.position.y - downPos.y
                                if (dy > maxPull) maxPull = dy
                                pullPx = dy.coerceIn(0f, thresholdPx * 1.6f)
                                val nowArmed = hasSecondary && dy >= thresholdPx
                                if (nowArmed && !armed) {
                                    haptic.performHapticFeedback(
                                        HapticFeedbackType.LongPress
                                    )
                                }
                                armed = nowArmed
                                change.consume()
                            }
                        }
                        val wasArmed = armed
                        val heldMs = upTime - downTime
                        pullPx = 0f
                        armed = false
                        when {
                            slot.isEmpty -> onLongPress()
                            wasArmed -> onAction(true)
                            heldMs >= 500 && maxPull < thresholdPx -> onLongPress()
                            maxPull < thresholdPx -> onAction(false)
                        }
                    }
                }
            }
            .padding(horizontal = 8.dp, vertical = 6.dp),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            Text(
                if (slot.isEmpty) "未設定" else slot.title,
                color = if (slot.isEmpty) HubColors.Muted else HubColors.Text,
                fontSize = 11.sp, fontWeight = FontWeight.Bold,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.weight(1f))
            if (slot.isEmpty) {
                Text(
                    "タップで割り当て",
                    color = HubColors.Muted, fontSize = 9.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            slot.secondary?.let { second ->
                Text(
                    "↓ ${second.label}",
                    color = if (armed) HubColors.LedOrange else HubColors.Muted,
                    fontSize = 9.sp,
                    fontWeight = if (armed) FontWeight.Bold else FontWeight.Normal,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun JumpBar(sections: List<String>, onJump: (String) -> Unit, modifier: Modifier) {
    BoxWithConstraints(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(HubColors.Surface.copy(alpha = 0.95f))
            .border(1.dp, HubColors.Border, RoundedCornerShape(12.dp)),
    ) {
        // Thin the alphabet so every label fits the bar height: kana and
        // "#" always show, A-Z collapses to evenly spaced anchors
        // (e.g. A F K P T Z) that still jump to a real section.
        val capacity = (maxHeight.value / 15f).toInt().coerceAtLeast(4)
        val kana = sections.filter { it.length == 1 && it[0] !in 'A'..'Z' && it != "#" }
        val alpha = sections.filter { it.length == 1 && it[0] in 'A'..'Z' }
        val hash = sections.filter { it == "#" }
        val alphaSlots = (capacity - kana.size - hash.size).coerceAtLeast(1)
        val shownAlpha = if (alpha.size <= alphaSlots) alpha else {
            (0 until alphaSlots).map { i ->
                alpha[(i * (alpha.size - 1).toFloat() / (alphaSlots - 1).coerceAtLeast(1))
                    .roundToInt()]
            }.distinct()
        }
        val shown = kana + shownAlpha + hash
        Box(
            modifier = Modifier.fillMaxSize()
                .pointerInput(shown) {
                    detectTapGestures { offset ->
                        val idx = (offset.y / size.height * shown.size).toInt()
                            .coerceIn(0, shown.size - 1)
                        onJump(shown[idx])
                    }
                }
                .pointerInput(shown) {
                    detectVerticalDragGestures { change, _ ->
                        val idx = (change.position.y / size.height * shown.size).toInt()
                            .coerceIn(0, shown.size - 1)
                        onJump(shown[idx])
                    }
                },
        ) {
            Column(
                modifier = Modifier.fillMaxSize().padding(vertical = 4.dp),
                verticalArrangement = Arrangement.SpaceEvenly,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                shown.forEach { section ->
                    Text(
                        section, color = HubColors.Muted, fontSize = 9.sp,
                        fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
                    )
                }
            }
        }
    }
}

@Composable
private fun ScrobblerStatusSheet(context: Context, onOpenSettings: () -> Unit) {
    val prefs = remember { context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE) }
    val fmt = remember { SimpleDateFormat("MM/dd HH:mm", Locale.JAPAN) }
    fun timeText(key: String): String {
        val at = prefs.getLong(key, 0)
        return if (at > 0) fmt.format(Date(at)) else "—"
    }
    Column(
        modifier = Modifier.fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier.size(10.dp).clip(CircleShape)
                    .background(
                        if (ScrobblerService.isConnected) HubColors.LedGreen else HubColors.LedOff
                    ),
            )
            Spacer(Modifier.width(10.dp))
            Text(
                "Scrobbler " + if (ScrobblerService.isConnected) "接続中" else "未接続",
                color = HubColors.Text, fontWeight = FontWeight.Bold,
            )
        }
        Spacer(Modifier.height(10.dp))
        Text("最終検知: ${timeText("last_alive")}", color = HubColors.Muted, fontSize = 13.sp)
        Text(
            "最終スキャン: ${timeText("last_scan_at")}（${prefs.getString("last_scan_result", "") ?: ""}）",
            color = HubColors.Muted, fontSize = 13.sp,
        )
        Text(
            "前面サービス: ${prefs.getString("fgs_state", "—") ?: "—"}",
            color = HubColors.Muted, fontSize = 13.sp,
        )
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onOpenSettings) {
            Text("スクロブラー設定・ログを開く", color = HubColors.Text)
        }
        Spacer(Modifier.height(12.dp))
    }
}
