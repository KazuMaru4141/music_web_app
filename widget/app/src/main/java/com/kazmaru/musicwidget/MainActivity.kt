package com.kazmaru.musicwidget

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.StepsRecord
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.launch
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver

val LAUNCHER_TABS = listOf("決済", "金融", "エンタメ", "ツール")

class MainActivity : ComponentActivity() {
    companion object {
        const val EXTRA_SECTION = "section"
        const val SECTION_SCROBBLER = 0
        const val SECTION_LAUNCHER = 1
        const val SECTION_STEPS = 2
    }

    override fun onResume() {
        super.onResume()
        // If the process was killed (e.g. swiped from recents), the
        // notification listener may not rebind on its own. Ask the system
        // to rebind it whenever the settings app comes to the foreground.
        val enabled = android.provider.Settings.Secure.getString(
            contentResolver, "enabled_notification_listeners")
            ?.contains(packageName) == true
        // Also rebind when the listener claims to be connected but has
        // not ticked for a while (frozen with screen off): isConnected
        // alone misses that state, and reopening the app must revive it.
        val lastAlive = getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
            .getLong("last_alive", 0)
        val stale = System.currentTimeMillis() - lastAlive > 60_000
        if (enabled) {
            ScrobblerReviveWorker.schedule(this)
            // requestRebind() alone is a no-op when the listener is
            // already bound but idle (last_alive stuck at last night),
            // and onListenerConnected never fires again, so nothing
            // rescanned. If the service instance is alive in this
            // process, scan active sessions directly; otherwise ask
            // for a rebind and retry once shortly after, in case the
            // bind lands after this onResume.
            val revive = Runnable {
                val svc = ScrobblerService.instance
                if (svc != null && ScrobblerService.isConnected) {
                    svc.scanActiveSessions("resume")
                } else {
                    try {
                        NotificationListenerService.requestRebind(
                            ComponentName(this, ScrobblerService::class.java))
                        getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
                            .edit()
                            .putLong("last_rebind_at", System.currentTimeMillis())
                            .putString("last_rebind_reason",
                                if (stale) "resume-stale" else "resume")
                            .apply()
                    } catch (e: Exception) {
                        // Best effort only; state is persisted either way.
                    }
                }
            }
            revive.run()
            if (!ScrobblerService.isConnected || stale) {
                android.os.Handler(android.os.Looper.getMainLooper())
                    .postDelayed(revive, 3_000)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // FGS常駐通知用（Android 13+）。未許可でもサービス自体は動くが
        // 通知が見えないので、初回起動時に一度だけ許可を求める。
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 4711)
        }
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    LauncherSettings(
                        this,
                        initialSection = intent?.getIntExtra(EXTRA_SECTION, SECTION_SCROBBLER)
                            ?: SECTION_SCROBBLER,
                    )
                }
            }
        }
    }
}

@Composable
fun LauncherSettings(context: Context, initialSection: Int = MainActivity.SECTION_SCROBBLER) {
    val prefs = remember { LauncherConfig.prefs(context) }
    val scope = rememberCoroutineScope()

    fun refreshWidget() {
        scope.launch { LauncherConfig.refreshWidgets(context) }
    }
    var tabs: List<String> by remember { mutableStateOf(LauncherConfig.tabs(context)) }
    var tab by remember { mutableStateOf(tabs.first()) }
    var newTabName by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var version by remember { mutableStateOf(0) }
    var presetText by remember { mutableStateOf("") }
    var presetPath by remember {
        mutableStateOf(prefs.getString("preset_path", "/storage/emulated/0/Download/launcher_preset.txt") ?: "")
    }
    var presetMsg by remember { mutableStateOf("") }
    var gridColumns by remember { mutableStateOf(prefs.getInt("grid_columns", 5)) }
    var tabletColumns by remember { mutableStateOf(prefs.getInt("tablet_columns", 8)) }
    var tabletSide by remember { mutableStateOf(prefs.getString("tablet_side", "right") ?: "right") }
    var iconSize by remember { mutableStateOf(prefs.getString("icon_size", "medium") ?: "medium") }
    var urlInput by remember { mutableStateOf("") }
    var section by remember { mutableStateOf(initialSection.coerceIn(0, 2)) } // 0=スクロブル 1=ランチャー 2=歩数
    var backupExpanded by remember { mutableStateOf(false) }
    var debugExpanded by remember { mutableStateOf(false) }
    var stepsResult by remember { mutableStateOf<NobiruStepsResult?>(null) }
    var headerRefresh by remember { mutableStateOf(0) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) headerRefresh++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(headerRefresh) {
        stepsResult = try { fetchPhoneSteps(context) } catch (e: Exception) { null }
    }
    val stepsPermissionLauncher = rememberLauncherForActivityResult(
        remember { PermissionController.createRequestPermissionResultContract() }
    ) { headerRefresh++ }

    fun buildPreset(): String {
        val sb = StringBuilder()
        sb.append("tabs=").append(tabs.joinToString(",")).append("\n")
        tabs.forEach { t -> sb.append(t).append("=").append(prefs.getString(t, "") ?: "").append("\n") }
        return sb.toString()
    }
    fun applyPreset(text: String) {
        var newTabs: List<String>? = null
        text.lines().forEach { line ->
            val idx = line.indexOf('=')
            if (idx > 0) {
                val k = line.substring(0, idx).trim(); val v = line.substring(idx + 1).trim()
                if (k == "tabs") newTabs = v.split(",").filter { it.isNotBlank() }
                else prefs.edit().putString(k, v).apply()
            }
        }
        newTabs?.let { list ->
            tabs = list
            prefs.edit().putString("tabs", list.joinToString(",")).apply()
            if (tab !in list) tab = list.firstOrNull() ?: ""
            refreshWidget()
        }
        version++
    }

    val createDoc = rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("text/plain")
    ) { uri ->
        if (uri != null) presetMsg = try {
            context.contentResolver.openOutputStream(uri)?.use {
                it.write(buildPreset().toByteArray())
            }
            "書き出したよ"
        } catch (e: Exception) { "書き出し失敗: ${e.message}" }
    }
    val openDoc = rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) presetMsg = try {
            val text = context.contentResolver.openInputStream(uri)
                ?.bufferedReader()?.readText() ?: ""
            applyPreset(text)
            "読み込んだよ"
        } catch (e: Exception) { "読み込み失敗: ${e.message}" }
    }
    var skinAlpha by remember { mutableStateOf(prefs.getFloat("skin_alpha", 0.8f)) }
    var skinCorner by remember { mutableStateOf(prefs.getFloat("skin_corner", 24f)) }
    var iconTint by remember { mutableStateOf(prefs.getString("icon_tint", "gray") ?: "gray") }
    fun saveTabs(list: List<String>) {
        tabs = list
        LauncherConfig.saveTabs(context, list)
        if (tab !in list) tab = list.firstOrNull() ?: ""
        refreshWidget()
    }

    fun current(): MutableList<String> {
        // First edit of a default tab materializes its defaults, as before.
        if (prefs.getString(tab, null) == null) {
            val defaults = DEFAULT_CATEGORIES[tab]?.map { it.pkg } ?: emptyList()
            if (defaults.isNotEmpty()) LauncherConfig.saveTabEntries(context, tab, defaults)
            return ArrayList(defaults)
        }
        return ArrayList(LauncherConfig.tabEntries(context, tab))
    }

    fun save(list: List<String>) {
        LauncherConfig.saveTabEntries(context, tab, list)
        version++
        refreshWidget()
    }

    val installed = remember {
        val pm = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        pm.queryIntentActivities(intent, 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinctBy { it.first }
            .sortedBy { it.second }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp)) {
            Text("設定", style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(8.dp))
            val notifEnabled = key(headerRefresh) {
                android.provider.Settings.Secure.getString(
                    context.contentResolver, "enabled_notification_listeners")
                    ?.contains(context.packageName) == true
            }
            val lastAlive = key(headerRefresh) {
                context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE)
                    .getLong("last_alive", 0)
            }
            val headerDateFmt = remember {
                java.text.SimpleDateFormat("MM/dd HH:mm", java.util.Locale.JAPAN)
            }
            val lastAliveText = if (lastAlive > 0) {
                "・最終検知 " + headerDateFmt.format(java.util.Date(lastAlive))
            } else ""
            Text(
                "🎧 通知アクセス " + (if (notifEnabled) "ON" else "OFF") + lastAliveText,
                color = if (notifEnabled) MaterialTheme.colorScheme.onSurface
                    else MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
            )
            val steps = stepsResult
            val stepsMissing = steps?.steps == null &&
                (steps?.message?.contains("権限") == true)
            Text(
                when {
                    steps?.steps != null -> "🐾 ${steps.steps}歩（${steps.message}）"
                    steps != null -> "🐾 ${steps.message}"
                    else -> "🐾 歩数を確認中…"
                },
                color = if (stepsMissing) MaterialTheme.colorScheme.error
                    else MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyMedium,
            )
            Text(
                "🏠 タブ ${tabs.size}件",
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(8.dp))
            TabRow(selectedTabIndex = section) {
                Tab(selected = section == 0, onClick = { section = 0 },
                    text = { Text("🎧 スクロブル") })
                Tab(selected = section == 1, onClick = { section = 1 },
                    text = { Text("🏠 ランチャー") })
                Tab(selected = section == 2, onClick = { section = 2 },
                    text = { Text("🐾 歩数") })
            }
        }
        Column(
            modifier = Modifier.weight(1f).padding(horizontal = 16.dp)
                .verticalScroll(rememberScrollState())
        ) {
            Spacer(Modifier.height(16.dp))
            when (section) {
                0 -> {
                    ScrobblerLog(context)
                }
                1 -> {
        Row(modifier = Modifier.horizontalScroll(rememberScrollState())) {
            tabs.forEach { name ->
                FilterChip(
                    selected = tab == name,
                    onClick = { tab = name },
                    label = { Text(name) },
                    modifier = Modifier.padding(end = 8.dp),
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = newTabName,
                onValueChange = { newTabName = it },
                label = { Text("新しいタブ名") },
                modifier = Modifier.weight(1f),
                singleLine = true,
            )
            Spacer(Modifier.width(8.dp))
            Button(onClick = {
                val name = newTabName.trim()
                if (name.isNotEmpty() && name !in tabs) { saveTabs(tabs + name); newTabName = "" }
            }) { Text("追加") }
        }
        Row {
            TextButton(onClick = {
                val name = newTabName.trim()
                if (name.isNotEmpty() && name !in tabs) {
                    val apps = prefs.getString(tab, null)
                    prefs.edit().putString(name, apps).remove(tab).apply()
                    saveTabs(tabs.map { if (it == tab) name else it })
                    tab = name; newTabName = ""
                }
            }) { Text("選択中タブを入力名に変更") }
            TextButton(onClick = {
                if (tabs.size > 1) saveTabs(tabs - tab)
            }) { Text("選択中タブを削除") }
        }
        Row {
            TextButton(onClick = {
                val i = tabs.indexOf(tab)
                if (i > 0) {
                    val l = ArrayList(tabs); val t = l[i-1]; l[i-1] = l[i]; l[i] = t
                    saveTabs(l)
                }
            }) { Text("選択中タブを左へ") }
            TextButton(onClick = {
                val i = tabs.indexOf(tab)
                if (i in 0 until tabs.size - 1) {
                    val l = ArrayList(tabs); val t = l[i+1]; l[i+1] = l[i]; l[i] = t
                    saveTabs(l)
                }
            }) { Text("選択中タブを右へ") }
        }
        Spacer(Modifier.height(12.dp))
        key(tab, version) {
            val list = current()
            Text("登録中（${list.size}件）", style = MaterialTheme.typography.titleMedium)
            list.forEachIndexed { i, pkg ->
                val label = installed.firstOrNull { it.first == pkg }?.second ?: pkg
                Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Text(label, modifier = Modifier.weight(1f))
                    TextButton(onClick = {
                        if (i > 0) { val l = current(); val t = l[i-1]; l[i-1] = l[i]; l[i] = t; save(l) }
                    }) { Text("↑") }
                    TextButton(onClick = {
                        val l = current(); if (i < l.size - 1) { val t = l[i+1]; l[i+1] = l[i]; l[i] = t; save(l) }
                    }) { Text("↓") }
                    TextButton(onClick = { val l = current(); l.removeAt(i); save(l) }) { Text("削除") }
                }
            }
        }
        Spacer(Modifier.height(16.dp))
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            label = { Text("アプリ検索") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        Spacer(Modifier.height(8.dp))
        Text("インストール済みアプリ（タップで追加／解除）", style = MaterialTheme.typography.titleMedium)
        LazyColumn(modifier = Modifier.fillMaxWidth().height(420.dp)) {
            items(installed.filter {
                query.isBlank() || it.second.contains(query, ignoreCase = true) ||
                    it.first.contains(query, ignoreCase = true)
            }) { (pkg, label) ->
                val registered = key(tab, version) { pkg in current() }
                Row(
                    modifier = Modifier.fillMaxWidth()
                        .clickable {
                            val l = current()
                            if (pkg in l) l.remove(pkg) else l.add(pkg)
                            save(l)
                        }
                        .padding(vertical = 10.dp),
                ) {
                    Text(if (registered) "✓ " else "　 ", style = MaterialTheme.typography.bodyLarge)
                    Text(label, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
        Spacer(Modifier.height(24.dp))
        Text("ショートカット／URLを登録中タブへ追加", style = MaterialTheme.typography.titleMedium)
        Row(modifier = Modifier.horizontalScroll(rememberScrollState())) {
            SHORTCUTS.forEach { (key, label) ->
                FilterChip(
                    selected = false,
                    onClick = {
                        val l = current()
                        if (key !in l) { l.add(key); save(l) }
                    },
                    label = { Text(label) },
                    modifier = Modifier.padding(end = 8.dp),
                )
            }
        }
        Row(modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = urlInput,
                onValueChange = { urlInput = it },
                label = { Text("URL（https://…）") },
                modifier = Modifier.weight(1f),
                singleLine = true,
            )
            Spacer(Modifier.width(8.dp))
            Button(onClick = {
                val u = urlInput.trim()
                if (u.isNotEmpty()) {
                    val full = if (u.startsWith("http")) u else "https://$u"
                    val l = current(); l.add("url:$full"); save(l); urlInput = ""
                }
            }) { Text("URL追加") }
        }
        Spacer(Modifier.height(16.dp))
        Text("見た目", style = MaterialTheme.typography.titleMedium)
        Text("背景の濃さ: ${(skinAlpha * 100).toInt()}%")
        Slider(
            value = skinAlpha,
            onValueChange = { skinAlpha = it },
            onValueChangeFinished = {
                prefs.edit().putFloat("skin_alpha", skinAlpha).apply()
                refreshWidget()
            },
            valueRange = 0f..1f,
        )
        Text("角の丸み: ${skinCorner.toInt()}dp")
        Slider(
            value = skinCorner,
            onValueChange = { skinCorner = it },
            onValueChangeFinished = {
                prefs.edit().putFloat("skin_corner", skinCorner).apply()
                refreshWidget()
            },
            valueRange = 0f..48f,
        )
        Text("アイコンの色味")
        Row(modifier = Modifier.horizontalScroll(rememberScrollState())) {
            listOf(
                "gray" to "グレー", "warm" to "暖色", "cool" to "寒色",
                "sepia" to "セピア", "bright" to "明るめ", "dark" to "暗め",
            ).forEach { (key, label) ->
                FilterChip(
                    selected = iconTint == key,
                    onClick = {
                        iconTint = key
                        prefs.edit().putString("icon_tint", key).apply()
                        refreshWidget()
                    },
                    label = { Text(label) },
                    modifier = Modifier.padding(end = 8.dp),
                )
            }
        }
        Text("グリッド列数")
        Row {
            listOf(4, 5, 6).forEach { n ->
                FilterChip(
                    selected = gridColumns == n,
                    onClick = {
                        gridColumns = n
                        prefs.edit().putInt("grid_columns", n).apply()
                        refreshWidget()
                    },
                    label = { Text("${n}列") },
                    modifier = Modifier.padding(end = 8.dp),
                )
            }
        }
        Text("タブレット列数")
        Row {
            listOf(6, 8, 10).forEach { n ->
                FilterChip(
                    selected = tabletColumns == n,
                    onClick = {
                        tabletColumns = n
                        prefs.edit().putInt("tablet_columns", n).apply()
                        refreshWidget()
                    },
                    label = { Text("${n}列") },
                    modifier = Modifier.padding(end = 8.dp),
                )
            }
        }
        Text("タブレット持ち手側")
        Row {
            listOf("left" to "左手", "right" to "右手").forEach { (key, label) ->
                FilterChip(
                    selected = tabletSide == key,
                    onClick = {
                        tabletSide = key
                        prefs.edit().putString("tablet_side", key).apply()
                        refreshWidget()
                    },
                    label = { Text(label) },
                    modifier = Modifier.padding(end = 8.dp),
                )
            }
        }
        Text("アイコンサイズ")
        Row {
            listOf("small" to "小", "medium" to "中", "large" to "大").forEach { (key, label) ->
                FilterChip(
                    selected = iconSize == key,
                    onClick = {
                        iconSize = key
                        prefs.edit().putString("icon_size", key).apply()
                        refreshWidget()
                    },
                    label = { Text(label) },
                    modifier = Modifier.padding(end = 8.dp),
                )
            }
        }
        Spacer(Modifier.height(16.dp))
        TextButton(onClick = { backupExpanded = !backupExpanded }) {
            Text(if (backupExpanded) "バックアップを閉じる" else "バックアップ（プリセット）を開く")
        }
        if (backupExpanded) {
        Row {
            Button(onClick = {
                val sb = StringBuilder()
                sb.append("tabs=").append(tabs.joinToString(",")).append("\n")
                tabs.forEach { t ->
                    sb.append(t).append("=").append(prefs.getString(t, "") ?: "").append("\n")
                }
                presetText = sb.toString()
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                cm.setPrimaryClip(android.content.ClipData.newPlainText("launcher preset", presetText))
            }) { Text("書き出してコピー") }
            Spacer(Modifier.width(8.dp))
            Button(onClick = {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                val text = cm.primaryClip?.getItemAt(0)?.text?.toString() ?: presetText
                var newTabs: List<String>? = null
                text.lines().forEach { line ->
                    val idx = line.indexOf('=')
                    if (idx > 0) {
                        val k = line.substring(0, idx).trim()
                        val v = line.substring(idx + 1).trim()
                        if (k == "tabs") newTabs = v.split(",").filter { it.isNotBlank() }
                        else prefs.edit().putString(k, v).apply()
                    }
                }
                newTabs?.let { saveTabs(it) }
                version++
            }) { Text("貼り付けて読み込み") }
        }
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = presetPath,
            onValueChange = { presetPath = it; prefs.edit().putString("preset_path", it).apply() },
            label = { Text("プリセットファイルのパス") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        Row {
            Button(onClick = {
                createDoc.launch(presetPath.substringAfterLast('/').ifBlank { "launcher_preset.txt" })
            }) { Text("ファイルへ書き出し") }
            Spacer(Modifier.width(8.dp))
            Button(onClick = {
                openDoc.launch(arrayOf("text/plain", "*/*"))
            }) { Text("ファイルから読み込み") }
        }
        if (presetMsg.isNotEmpty()) Text(presetMsg)
        Spacer(Modifier.height(16.dp))
        }
                }
                else -> {
                    val steps = stepsResult
                    Text(
                        when {
                            steps?.steps != null ->
                                "今日 ${steps.steps}歩（${steps.message}）" +
                                    if (steps.steps >= 10_000) "・1万歩達成！"
                                    else "・あと${10_000 - steps.steps}歩で1万歩"
                            steps != null -> steps.message
                            else -> "歩数を確認中…"
                        },
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Spacer(Modifier.height(8.dp))
                    Button(onClick = {
                        when (HealthConnectClient.getSdkStatus(context)) {
                            HealthConnectClient.SDK_AVAILABLE -> {
                                scope.launch {
                                    val permission =
                                        HealthPermission.getReadPermission(StepsRecord::class)
                                    val granted = try {
                                        HealthConnectClient.getOrCreate(context)
                                            .permissionController.getGrantedPermissions()
                                    } catch (e: Exception) { emptySet() }
                                    if (permission in granted) headerRefresh++
                                    else stepsPermissionLauncher.launch(setOf(permission))
                                }
                            }
                            else -> headerRefresh++
                        }
                    }) { Text("歩数ソースを確認") }
                    Spacer(Modifier.height(24.dp))
                    NobiruDogsPreviewSection()
                    Spacer(Modifier.height(16.dp))
                    TextButton(onClick = { debugExpanded = !debugExpanded }) {
                        Text(if (debugExpanded) "詳細（デバッグ）を閉じる" else "詳細（デバッグ）を開く")
                    }
                    if (debugExpanded) {
                        StepsDebugSection(context)
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}


@Composable
fun ScrobblerLog(context: Context) {
    var refresh by remember { mutableStateOf(0) }
    var expanded by remember { mutableStateOf(false) }
    val prefs = remember { context.getSharedPreferences("scrobbler", Context.MODE_PRIVATE) }
    val dateFmt = remember { java.text.SimpleDateFormat("MM/dd HH:mm", java.util.Locale.JAPAN) }
    val timeFmt = remember { java.text.SimpleDateFormat("MM/dd HH:mm:ss", java.util.Locale.JAPAN) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) refresh++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    val playStats by PlayEventQueue.stats.collectAsState()
    LaunchedEffect(refresh) { PlayEventQueue.load(context) }
    Column {
        Text("スクロブル", style = MaterialTheme.typography.titleMedium)
        val enabled = key(refresh) {
            android.provider.Settings.Secure.getString(
                context.contentResolver, "enabled_notification_listeners")
                ?.contains(context.packageName) == true
        }
        val lastAlive = key(refresh) { prefs.getLong("last_alive", 0) }
        Text(if (enabled) "通知アクセス: ON" else "通知アクセス: OFF（許可してね）")
        if (lastAlive > 0) Text("最終検知: " + timeFmt.format(java.util.Date(lastAlive)))
        val fgsState = key(refresh) { prefs.getString("fgs_state", null) }
        if (fgsState != null) Text("常駐サービス: $fgsState")
        val connectedAt = key(refresh) { prefs.getLong("listener_connected_at", 0) }
        if (connectedAt > 0) Text("リスナー接続: " +
            timeFmt.format(java.util.Date(connectedAt)))
        val scanAt = key(refresh) { prefs.getLong("last_scan_at", 0) }
        if (scanAt > 0) Text("最終スキャン: " +
            timeFmt.format(java.util.Date(scanAt)) + " (" +
            (prefs.getString("last_scan_reason", "") ?: "") + " / " +
            (prefs.getString("last_scan_result", "") ?: "") + ")")
        val rebindAt = key(refresh) { prefs.getLong("last_rebind_at", 0) }
        if (rebindAt > 0) Text("最終再接続要求: " +
            timeFmt.format(java.util.Date(rebindAt)) + " (" +
            (prefs.getString("last_rebind_reason", "") ?: "") + ")")
        Row {
            Button(onClick = {
                context.startActivity(
                    Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }) { Text("通知アクセス設定を開く") }
            Spacer(Modifier.width(8.dp))
            Button(onClick = { refresh++ }) { Text("ログ更新") }
        }
        Spacer(Modifier.height(12.dp))
        Text("再生イベント並行記録", style = MaterialTheme.typography.titleSmall)
        var shadowEnabled by remember(refresh) {
            mutableStateOf(PlayEventQueue.isEnabled(context))
        }
        Row(modifier = Modifier.fillMaxWidth()) {
            Text(
                "plays_shadowへ送信",
                modifier = Modifier.weight(1f).padding(top = 12.dp),
            )
            Switch(
                checked = shadowEnabled,
                onCheckedChange = { enabled ->
                    shadowEnabled = enabled
                    PlayEventQueue.setEnabled(context, enabled)
                    refresh++
                },
            )
        }
        Text(
            "初期OFF。ONにした後に検知した曲だけを送り、再生回数の集計には使わない比較用記録だよ。",
            style = MaterialTheme.typography.bodySmall,
        )
        Text(
            "未送信 ${playStats.pending}件" +
                if (playStats.dropped > 0 || playStats.rejected > 0) {
                    "（上限破棄 ${playStats.dropped}件・サーバー拒否 ${playStats.rejected}件）"
                } else "",
        )
        if (playStats.lastSentAt > 0) {
            Text("最終送信: " + timeFmt.format(java.util.Date(playStats.lastSentAt)))
        }
        if (playStats.lastError.isNotBlank()) {
            Text(
                playStats.lastError,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        if (playStats.pending > 0) {
            Button(
                onClick = {
                    PlayEventQueue.retryNow(context)
                    refresh++
                },
                enabled = shadowEnabled,
            ) { Text("今すぐ送信") }
        }
        Spacer(Modifier.height(12.dp))
        val log = key(refresh) {
            try {
                val arr = org.json.JSONArray(prefs.getString("log", "[]"))
                (0 until arr.length()).map { arr.getJSONObject(it) }.reversed()
            } catch (e: Exception) { emptyList() }
        }
        var confirmPercent by remember { mutableStateOf(prefs.getInt("confirm_percent", 50).toFloat()) }
        var confirmCap by remember { mutableStateOf(prefs.getInt("confirm_cap_min", 4).toFloat()) }
        var minSec by remember { mutableStateOf(prefs.getInt("min_duration_sec", 30).toFloat()) }
        var maxMin by remember { mutableStateOf(prefs.getInt("max_duration_min", 20).toFloat()) }
        Text("確定条件: 曲の${confirmPercent.toInt()}% or ${confirmCap.toInt()}分")
        Slider(value = confirmPercent, onValueChange = { confirmPercent = it },
            onValueChangeFinished = { prefs.edit().putInt("confirm_percent", confirmPercent.toInt()).apply() },
            valueRange = 10f..100f)
        Slider(value = confirmCap, onValueChange = { confirmCap = it },
            onValueChangeFinished = { prefs.edit().putInt("confirm_cap_min", confirmCap.toInt()).apply() },
            valueRange = 1f..10f)
        Text("対象の長さ: ${minSec.toInt()}秒〜${maxMin.toInt()}分")
        Slider(value = minSec, onValueChange = { minSec = it },
            onValueChangeFinished = { prefs.edit().putInt("min_duration_sec", minSec.toInt()).apply() },
            valueRange = 0f..120f)
        Slider(value = maxMin, onValueChange = { maxMin = it },
            onValueChangeFinished = { prefs.edit().putInt("max_duration_min", maxMin.toInt()).apply() },
            valueRange = 5f..60f)
        Text("記録 ${log.size}件（新しい順）")
        log.take(if (expanded) 30 else 5).forEach { item ->
            val mark = if (item.optString("status") == "completed") "✓" else "–"
            Text("$mark ${dateFmt.format(java.util.Date(item.optLong("start")))} " +
                "${item.optString("artist")} - ${item.optString("title")}" +
                " (${item.optLong("played_ms") / 1000}秒)")
        }
        if (log.size > 5) {
            TextButton(onClick = { expanded = !expanded }) {
                Text(if (expanded) "閉じる" else "もっと見る（30件まで）")
            }
        }
    }
}
