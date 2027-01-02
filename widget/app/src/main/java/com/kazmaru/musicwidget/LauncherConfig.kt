package com.kazmaru.musicwidget

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

// ---------------------------------------------------------------------------
// LauncherConfig: single access point for the "launcher_config" preferences.
//
// Storage format is unchanged from the pre-HubScreen code (existing installs
// keep working as-is):
//   "tabs"          -> comma-separated tab names
//   "<tab name>"    -> comma-separated entries (package names, "url:..." or
//                      "shortcut:..." entries may be mixed in)
//   skin/grid keys  -> skin_alpha, skin_corner, icon_tint, icon_size,
//                      grid_columns, tablet_columns, tablet_side, preset_path
// Hub-only keys added by HubScreen live in the same file under "hub_*".
// ---------------------------------------------------------------------------

object LauncherConfig {
    const val PREFS_NAME = "launcher_config"

    // HubScreen constants (change here, not at call sites).
    const val STEP_LENGTH_M = 0.7
    const val STEP_GOAL = 10_000
    const val DEEPDIVE_BASE = "https://music-web-app-kappa.vercel.app"
    // Placeholder until the 2027 goals dashboard has a real URL.
    const val GOALS_2027_URL = "$DEEPDIVE_BASE/library"
    const val LASTFM_USER = "KazMaru"
    // NOW PLAYING card stays up this long after pausing (phase 2b).
    const val NOW_PLAYING_PAUSE_VISIBLE_MS = 15 * 60_000L
    // UNDO window after tapping a rating key.
    const val RATING_UNDO_WINDOW_MS = 6_000L
    // Pull-down distance that arms a pad's second action (phase 3).
    const val PAD_PULL_THRESHOLD_DP = 28

    fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    // --- Tabs ---------------------------------------------------------------

    fun tabs(context: Context): List<String> =
        prefs(context).getString("tabs", null)
            ?.split(",")?.filter { it.isNotBlank() }
            ?.takeIf { it.isNotEmpty() }
            ?: DEFAULT_CATEGORIES.keys.toList()

    fun saveTabs(context: Context, tabs: List<String>) {
        prefs(context).edit().putString("tabs", tabs.joinToString(",")).apply()
    }

    /** Raw entries of a tab (package names / "url:..." / "shortcut:..."). */
    fun tabEntries(context: Context, tab: String): List<String> {
        val saved = prefs(context).getString(tab, null)
        if (saved.isNullOrBlank()) {
            return DEFAULT_CATEGORIES[tab]?.map { it.pkg } ?: emptyList()
        }
        return saved.split(",").filter { it.isNotBlank() }
    }

    fun saveTabEntries(context: Context, tab: String, entries: List<String>) {
        prefs(context).edit().putString(tab, entries.joinToString(",")).apply()
    }

    /** Tab entries with display labels resolved (widget / dashboard use). */
    fun tabApps(context: Context, tab: String): List<AppEntry> =
        tabEntries(context, tab).map { entry -> AppEntry(entryLabel(context, entry), entry) }

    fun entryLabel(context: Context, entry: String): String = when {
        entry.startsWith("url:") -> entry.removePrefix("url:")
            .removePrefix("https://").removePrefix("http://").take(12)
        entry.startsWith("shortcut:") ->
            SHORTCUTS.firstOrNull { it.first == entry }?.second ?: entry
        else -> labelCache.getOrPut(entry) {
            try {
                context.packageManager.getApplicationLabel(
                    context.packageManager.getApplicationInfo(entry, 0)
                ).toString()
            } catch (e: Exception) { entry }
        }
    }

    /** package name -> tabs it is registered in (url:/shortcut: excluded). */
    fun registeredPackages(context: Context): Map<String, List<String>> {
        val map = mutableMapOf<String, MutableList<String>>()
        tabs(context).forEach { tab ->
            tabEntries(context, tab).forEach { entry ->
                if (!entry.startsWith("url:") && !entry.startsWith("shortcut:")) {
                    map.getOrPut(entry) { mutableListOf() }.add(tab)
                }
            }
        }
        return map
    }

    fun setInTab(context: Context, tab: String, pkg: String, included: Boolean) {
        val entries = tabEntries(context, tab).toMutableList()
        if (included) {
            if (pkg !in entries) entries.add(pkg)
        } else {
            entries.remove(pkg)
        }
        saveTabEntries(context, tab, entries)
    }

    // --- Appearance / grid ----------------------------------------------------

    fun gridColumns(context: Context): Int =
        prefs(context).getInt("grid_columns", 5).coerceIn(3, 7)

    fun tabletColumns(context: Context): Int =
        prefs(context).getInt("tablet_columns", 8).coerceIn(4, 12)

    fun tabletSide(context: Context): String =
        prefs(context).getString("tablet_side", "right") ?: "right"

    fun iconTint(context: Context): String =
        prefs(context).getString("icon_tint", "gray") ?: "gray"

    fun iconSize(context: Context): String =
        prefs(context).getString("icon_size", "medium") ?: "medium"

    fun skinAlpha(context: Context): Float =
        prefs(context).getFloat("skin_alpha", 0.8f).coerceIn(0f, 1f)

    fun skinCorner(context: Context): Float =
        prefs(context).getFloat("skin_corner", 24f).coerceIn(0f, 48f)

    // --- Hub-only state -------------------------------------------------------

    private fun stringSet(context: Context, key: String): Set<String> =
        prefs(context).getString(key, null)
            ?.split(",")?.filter { it.isNotBlank() }?.toSet() ?: emptySet()

    private fun saveStringSet(context: Context, key: String, values: Set<String>) {
        prefs(context).edit().putString(key, values.joinToString(",")).apply()
    }

    fun hubPins(context: Context): Set<String> = stringSet(context, "hub_pins")
    fun setHubPin(context: Context, pkg: String, pinned: Boolean) {
        val pins = hubPins(context).toMutableSet()
        if (pinned) pins.add(pkg) else pins.remove(pkg)
        saveStringSet(context, "hub_pins", pins)
    }

    fun hubHidden(context: Context): Set<String> = stringSet(context, "hub_hidden")
    fun setHubHidden(context: Context, pkg: String, hidden: Boolean) {
        val hiddenSet = hubHidden(context).toMutableSet()
        if (hidden) hiddenSet.add(pkg) else hiddenSet.remove(pkg)
        saveStringSet(context, "hub_hidden", hiddenSet)
    }

    /** Launch counts from the hub, for the "frequent" row. JSON object. */
    fun hubLaunchCounts(context: Context): Map<String, Int> {
        val raw = prefs(context).getString("hub_launch_counts", null) ?: return emptyMap()
        return try {
            val obj = JSONObject(raw)
            obj.keys().asSequence().associateWith { obj.optInt(it, 0) }
        } catch (e: Exception) { emptyMap() }
    }

    fun recordHubLaunch(context: Context, pkg: String) {
        val counts = hubLaunchCounts(context).toMutableMap()
        counts[pkg] = (counts[pkg] ?: 0) + 1
        // Keep only the top entries so the JSON stays small.
        val trimmed = counts.entries.sortedByDescending { it.value }.take(60)
        val obj = JSONObject()
        trimmed.forEach { obj.put(it.key, it.value) }
        prefs(context).edit().putString("hub_launch_counts", obj.toString()).apply()
    }

    fun padsCollapsed(context: Context): Boolean =
        prefs(context).getBoolean("hub_pads_collapsed", false)

    fun setPadsCollapsed(context: Context, collapsed: Boolean) {
        prefs(context).edit().putBoolean("hub_pads_collapsed", collapsed).apply()
    }

    // --- Widget sync ----------------------------------------------------------

    /** Push the current config to every launcher widget instance. */
    suspend fun refreshWidgets(context: Context) {
        val manager = androidx.glance.appwidget.GlanceAppWidgetManager(context)
        manager.getGlanceIds(LauncherWidget::class.java).forEach {
            LauncherWidget().update(context, it)
        }
        manager.getGlanceIds(TabletLauncherWidget::class.java).forEach {
            TabletLauncherWidget().update(context, it)
        }
    }
}

// ---------------------------------------------------------------------------
// PADS model. Slots are data, not hard-coded UI: the list is stored as JSON
// in "hub_pads" and can be replaced wholesale; an EMPTY slot renders as an
// unassigned pad. Tap = primary, pull-down past PAD_PULL_THRESHOLD_DP and
// release = secondary (phase 3).
// ---------------------------------------------------------------------------

enum class PadActionType { APP, URL, IN_APP, SHORTCUT, EMPTY }

data class PadAction(
    val type: PadActionType,
    /** package name / url / in-app route / shortcut id, by type. */
    val value: String = "",
    val label: String = "",
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("type", type.name); put("value", value); put("label", label)
    }

    companion object {
        fun fromJson(obj: JSONObject?): PadAction {
            if (obj == null) return PadAction(PadActionType.EMPTY)
            val type = try {
                PadActionType.valueOf(obj.optString("type", "EMPTY"))
            } catch (e: Exception) { PadActionType.EMPTY }
            return PadAction(type, obj.optString("value", ""), obj.optString("label", ""))
        }
    }
}

data class PadSlot(
    val id: String,
    val title: String,
    val keywords: String = "",
    val primary: PadAction,
    val secondary: PadAction? = null,
) {
    val isEmpty: Boolean get() = primary.type == PadActionType.EMPTY

    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id); put("title", title); put("keywords", keywords)
        put("primary", primary.toJson())
        secondary?.let { put("secondary", it.toJson()) }
    }

    companion object {
        fun fromJson(obj: JSONObject): PadSlot = PadSlot(
            id = obj.optString("id", ""),
            title = obj.optString("title", ""),
            keywords = obj.optString("keywords", ""),
            primary = PadAction.fromJson(obj.optJSONObject("primary")),
            secondary = obj.optJSONObject("secondary")?.let { PadAction.fromJson(it) },
        )
    }
}

object PadSlots {
    private fun url(value: String, label: String) = PadAction(PadActionType.URL, value, label)
    private fun app(pkg: String, label: String) = PadAction(PadActionType.APP, pkg, label)
    private fun inApp(route: String, label: String) = PadAction(PadActionType.IN_APP, route, label)

    /** Music / records focused defaults (agreed 2027-01-02). */
    fun defaults(): List<PadSlot> = listOf(
        PadSlot(
            "nowplaying", "DEEPDIVE", "deepdive now playing いま",
            url("${LauncherConfig.DEEPDIVE_BASE}/", "DeepDive"),
            url("${LauncherConfig.DEEPDIVE_BASE}/ipod", "iPod"),
        ),
        PadSlot(
            "inbox", "DIVE INBOX", "dive inbox check 発掘",
            url("${LauncherConfig.DEEPDIVE_BASE}/discover", "Inbox"),
            url("${LauncherConfig.DEEPDIVE_BASE}/checklist", "Check"),
        ),
        PadSlot(
            "aoty", "AOTY", "aoty goat best 年間ベスト",
            url("${LauncherConfig.DEEPDIVE_BASE}/best", "AOTY"),
            url("${LauncherConfig.DEEPDIVE_BASE}/awards", "GOAT"),
        ),
        PadSlot(
            "spotify", "SPOTIFY", "spotify search 検索",
            PadAction(PadActionType.SHORTCUT, "spotify_search", "検索"),
            app("com.spotify.music", "Spotify起動"),
        ),
        PadSlot(
            "goals2027", "2027 GOALS", "2027 goals 目標 stats",
            url(LauncherConfig.GOALS_2027_URL, "目標"),
            url("${LauncherConfig.DEEPDIVE_BASE}/library", "STATS"),
        ),
        PadSlot(
            "keep", "KEEP", "keep memo メモ 新規",
            app("com.google.android.keep", "Keep起動"),
            PadAction(PadActionType.SHORTCUT, "keep_new_note", "新規メモ"),
        ),
        PadSlot(
            "lastfm", "LAST.FM", "lastfm scrobbler スクロブル",
            url("https://www.last.fm/user/${LauncherConfig.LASTFM_USER}", "Last.fm"),
            inApp("scrobbler_log", "Scrobblerログ"),
        ),
        PadSlot(
            "empty", "", "",
            PadAction(PadActionType.EMPTY, "", "未設定"),
            null,
        ),
    )

    fun load(context: Context): List<PadSlot> {
        val raw = LauncherConfig.prefs(context).getString("hub_pads", null)
            ?: return defaults()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { PadSlot.fromJson(arr.getJSONObject(it)) }
                .map { migrate(it) }
                .takeIf { it.isNotEmpty() } ?: defaults()
        } catch (e: Exception) { defaults() }
    }

    /** Phase 3 label/action adjustments for slots saved by older builds.
     *  Only the exact old defaults are rewritten; user edits stay. */
    private fun migrate(slot: PadSlot): PadSlot = when {
        slot.id == "nowplaying" && slot.title == "NOW PLAYING" ->
            slot.copy(title = "DEEPDIVE")
        slot.id == "keep" && slot.secondary?.label == "Keep起動" -> slot.copy(
            primary = app("com.google.android.keep", "Keep起動"),
            secondary = PadAction(PadActionType.SHORTCUT, "keep_new_note", "新規メモ"),
        )
        else -> slot
    }

    fun save(context: Context, slots: List<PadSlot>) {
        val arr = JSONArray()
        slots.forEach { arr.put(it.toJson()) }
        LauncherConfig.prefs(context).edit().putString("hub_pads", arr.toString()).apply()
    }

    /** Execute a pad action. URLs open in a Custom Tab with the hub's
     *  dark toolbar; falls back to a plain VIEW intent (phase 3). */
    fun execute(context: Context, action: PadAction) {
        if (action.type == PadActionType.URL) {
            val uri = Uri.parse(action.value)
            try {
                val tab = androidx.browser.customtabs.CustomTabsIntent.Builder()
                    .setToolbarColor(0xFF17171A.toInt())
                    .setShowTitle(true)
                    .build()
                tab.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                tab.launchUrl(context, uri)
                return
            } catch (e: Exception) {
                // No Custom Tabs provider: fall through to VIEW below.
            }
        }
        val intent: Intent = when (action.type) {
            PadActionType.APP -> context.packageManager.getLaunchIntentForPackage(action.value)
            PadActionType.URL -> Intent(Intent.ACTION_VIEW, Uri.parse(action.value))
            PadActionType.SHORTCUT -> shortcutIntent(context, action.value)
            PadActionType.IN_APP -> when (action.value) {
                "scrobbler_log" -> Intent(context, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_SECTION, MainActivity.SECTION_SCROBBLER)
                "launcher_settings" -> Intent(context, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_SECTION, MainActivity.SECTION_LAUNCHER)
                "steps" -> Intent(context, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_SECTION, MainActivity.SECTION_STEPS)
                else -> null
            }
            PadActionType.EMPTY -> null
        } ?: return
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(intent) } catch (e: Exception) { }
    }
}
