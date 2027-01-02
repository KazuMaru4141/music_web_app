package com.kazmaru.musicwidget

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// ---------------------------------------------------------------------------
// HubScreen (phase 1): dark hardware-style hub replacing the dashboard icon.
// Three fixed layers, only the app list scrolls:
//   top    INSTRUMENT + NOW PLAYING (read-only until phase 2) + PADS
//          (tap = primary; pull-down second action arrives in phase 3)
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
            onStepsClick = { openSettingsSection(context, MainActivity.SECTION_STEPS) },
            onScrobblerClick = { showScrobblerSheet = true },
            onGearClick = { openSettingsSection(context, MainActivity.SECTION_LAUNCHER) },
            onLongPress = { showDiagSheet = true },
        )

        // --- ② NOW PLAYING + ③ PADS (collapse while searching) --------------
        AnimatedVisibility(visible = !searchFocused) {
            Column {
                NowPlayingSkeleton(resumeTick)
                PadsSection(
                    pads = pads,
                    collapsed = padsCollapsed,
                    onToggleCollapse = {
                        padsCollapsed = !padsCollapsed
                        LauncherConfig.setPadsCollapsed(context, padsCollapsed)
                    },
                    onPadClick = { slot -> PadSlots.execute(context, slot.primary) },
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
    onStepsClick: () -> Unit,
    onScrobblerClick: () -> Unit,
    onGearClick: () -> Unit,
    onLongPress: () -> Unit,
) {
    val context = LocalContext.current
    val stepCount = steps?.steps
    val reached = (stepCount ?: 0) >= LauncherConfig.STEP_GOAL
    val distanceKm = (stepCount ?: 0) * LauncherConfig.STEP_LENGTH_M / 1000.0
    val lastAlive = remember {
        context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE).getLong("last_alive", 0)
    }
    val scrobblerAlive = ScrobblerService.isConnected &&
        System.currentTimeMillis() - lastAlive < 5 * 60_000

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

@Composable
private fun NowPlayingSkeleton(resumeTick: Int) {
    val context = LocalContext.current
    val current = remember(resumeTick) {
        val prefs = context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
        val title = prefs.getString("sess_title", "") ?: ""
        val artist = prefs.getString("sess_artist", "") ?: ""
        val savedAt = prefs.getLong("sess_saved_at", 0)
        val playing = prefs.getBoolean("sess_playing", false)
        if (title.isNotBlank() && System.currentTimeMillis() - savedAt < 30 * 60_000) {
            Triple(title, artist, playing)
        } else null
    }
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
                .background(if (current?.third == true) HubColors.LedGreen else HubColors.LedOff),
        )
        Spacer(Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                "NOW PLAYING", color = HubColors.Muted, fontSize = 9.sp,
                fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
            )
            Text(
                if (current != null) "${current.first} — ${current.second}"
                else "再生中の曲はここに出るよ（星つけはフェーズ2）",
                color = HubColors.Text, fontSize = 13.sp, maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun PadsSection(
    pads: List<PadSlot>,
    collapsed: Boolean,
    onToggleCollapse: () -> Unit,
    onPadClick: (PadSlot) -> Unit,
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
                            Box(
                                modifier = Modifier.weight(1f).height(52.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(
                                        if (slot.isEmpty) HubColors.Bg else HubColors.Surface2
                                    )
                                    .border(
                                        1.dp,
                                        if (slot.isEmpty) HubColors.Border else HubColors.Border,
                                        RoundedCornerShape(10.dp),
                                    )
                                    .clickable(enabled = !slot.isEmpty) { onPadClick(slot) }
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
                                    slot.secondary?.let { second ->
                                        Text(
                                            "↓ ${second.label}",
                                            color = HubColors.Muted, fontSize = 9.sp,
                                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            }
                        }
                        repeat(4 - rowPads.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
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
            .border(1.dp, HubColors.Border, RoundedCornerShape(12.dp))
            .pointerInput(sections) {
                detectTapGestures { offset ->
                    val idx = (offset.y / size.height * sections.size).toInt()
                        .coerceIn(0, sections.size - 1)
                    onJump(sections[idx])
                }
            }
            .pointerInput(sections) {
                detectVerticalDragGestures { change, _ ->
                    val idx = (change.position.y / size.height * sections.size).toInt()
                        .coerceIn(0, sections.size - 1)
                    onJump(sections[idx])
                }
            },
    ) {
        Column(
            modifier = Modifier.fillMaxSize().padding(vertical = 6.dp),
            verticalArrangement = Arrangement.SpaceEvenly,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            sections.forEach { section ->
                Text(
                    section, color = HubColors.Muted, fontSize = 10.sp,
                    fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
                )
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
