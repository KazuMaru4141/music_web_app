package com.kazmaru.musicwidget

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Tablet launcher (trial): shares tabs/apps with the phone launcher.
// Portrait: tabs at bottom, grid bottom-packed toward the holding side.
// Landscape: vertical tab rail on the holding side.
// Orientation is judged from the widget aspect ratio (LocalSize).

private val TABLET_TAB_KEY = stringPreferencesKey("tablet_launcher_tab")
private val T_BG = Color(0xCC171310)
private val T_FG = Color(0xFFF5EFE6)
private val T_CHIP = Color(0x33F5EFE6)

class TabletLauncherWidget : GlanceAppWidget() {
    override val stateDefinition: GlanceStateDefinition<*> = PreferencesGlanceStateDefinition
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            val prefs = currentState<Preferences>()
            val sp = context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
            val tabs = sp.getString("tabs", null)?.split(",")?.filter { it.isNotBlank() }
                ?.takeIf { it.isNotEmpty() }
                ?: DEFAULT_CATEGORIES.keys.toList()
            val tab = prefs[TABLET_TAB_KEY]?.takeIf { it in tabs } ?: tabs.first()
            TabletBody(context, tab, tabs)
        }
    }
}

class TabletLauncherWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = TabletLauncherWidget()
}

class SetTabletTabAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val tab = parameters[ActionParameters.Key<String>("tab")] ?: return
        updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
            prefs.toMutablePreferences().apply { this[TABLET_TAB_KEY] = tab }
        }
        TabletLauncherWidget().update(context, glanceId)
    }
}

private fun tabletApps(context: Context, tab: String): List<AppEntry> {
    val saved = context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
        .getString(tab, null)
    if (saved.isNullOrBlank()) return DEFAULT_CATEGORIES[tab] ?: emptyList()
    return saved.split(",").filter { it.isNotBlank() }.map { pkg ->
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
}

@Composable
private fun TabletGrid(context: Context, tab: String, columns: Int, sideRight: Boolean) {
    val apps = tabletApps(context, tab)
    // Frequent apps start from the bottom corner on the holding side:
    // rows bottom-packed, each row anchored to the holding side.
    val rows = apps.chunked(columns).reversed()
    Column {
        rows.forEach { rowApps ->
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                val ordered = if (sideRight) rowApps.reversed() else rowApps
                if (sideRight) repeat(columns - rowApps.size) { Spacer(GlanceModifier.defaultWeight()) }
                ordered.forEach { app -> AppCell(context, app, GlanceModifier.defaultWeight()) }
                if (!sideRight) repeat(columns - rowApps.size) { Spacer(GlanceModifier.defaultWeight()) }
            }
            Spacer(GlanceModifier.height(8.dp))
        }
    }
}

@Composable
private fun TabletTabChip(name: String, selected: Boolean, modifier: GlanceModifier) {
    Box(
        modifier = modifier
            .background(ColorProvider(if (selected) T_FG else T_CHIP))
            .cornerRadius(16.dp)
            .clickable(
                if (selected) actionRunCallback<OpenSettingsAction>()
                else actionRunCallback<SetTabletTabAction>(
                    actionParametersOf(ActionParameters.Key<String>("tab") to name)
                )
            )
            .padding(horizontal = 14.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(name, style = TextStyle(
            color = ColorProvider(if (selected) Color(0xFF26221E) else T_FG),
            fontSize = 14.sp, fontWeight = FontWeight.Bold))
    }
}

@Composable
private fun TabletBody(context: Context, tab: String, tabs: List<String>) {
    val sp = context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE)
    val alpha = sp.getFloat("skin_alpha", 0.8f).coerceIn(0f, 1f)
    val corner = sp.getFloat("skin_corner", 24f).coerceIn(0f, 48f)
    val columns = sp.getInt("tablet_columns", 8).coerceIn(4, 12)
    val sideRight = sp.getString("tablet_side", "right") != "left"
    val size = LocalSize.current
    val landscape = size.width > size.height
    val clock = SimpleDateFormat("HH:mm", Locale.JAPAN).format(Date())
    val date = SimpleDateFormat("M月d日(E)", Locale.JAPAN).format(Date())

    Box(
        modifier = GlanceModifier.fillMaxSize()
            .background(ColorProvider(T_BG.copy(alpha = alpha)))
            .cornerRadius(corner.dp)
            .padding(16.dp)
    ) {
        if (landscape) {
            Row(modifier = GlanceModifier.fillMaxSize()) {
                if (!sideRight) {
                    Column {
                        tabs.forEach { name ->
                            TabletTabChip(name, name == tab, GlanceModifier)
                            Spacer(GlanceModifier.height(8.dp))
                        }
                    }
                    Spacer(GlanceModifier.width(16.dp))
                }
                Column(modifier = GlanceModifier.defaultWeight()) {
                    Text("$clock  $date", style = TextStyle(color = ColorProvider(T_FG), fontSize = 20.sp, fontWeight = FontWeight.Bold))
                    Spacer(GlanceModifier.defaultWeight())
                    TabletGrid(context, tab, columns, sideRight)
                }
                if (sideRight) {
                    Spacer(GlanceModifier.width(16.dp))
                    Column {
                        tabs.forEach { name ->
                            TabletTabChip(name, name == tab, GlanceModifier)
                            Spacer(GlanceModifier.height(8.dp))
                        }
                    }
                }
            }
        } else {
            Column(modifier = GlanceModifier.fillMaxSize()) {
                Text(clock, style = TextStyle(color = ColorProvider(T_FG), fontSize = 40.sp, fontWeight = FontWeight.Bold))
                Text(date, style = TextStyle(color = ColorProvider(T_FG), fontSize = 15.sp))
                Spacer(GlanceModifier.defaultWeight())
                TabletGrid(context, tab, columns, sideRight)
                Spacer(GlanceModifier.height(8.dp))
                Row(modifier = GlanceModifier.fillMaxWidth()) {
                    tabs.forEach { name ->
                        TabletTabChip(name, name == tab, GlanceModifier.defaultWeight())
                        Spacer(GlanceModifier.width(6.dp))
                    }
                }
            }
        }
    }
}
