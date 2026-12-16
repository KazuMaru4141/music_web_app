package com.kazmaru.musicwidget

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.launch

val LAUNCHER_TABS = listOf("決済", "金融", "エンタメ", "ツール")

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    LauncherSettings(this)
                }
            }
        }
    }
}

@Composable
fun LauncherSettings(context: Context) {
    val prefs = remember { context.getSharedPreferences("launcher_config", Context.MODE_PRIVATE) }
    val scope = rememberCoroutineScope()
    var tabs by remember {
        mutableStateOf(
            prefs.getString("tabs", null)?.split(",")?.filter { it.isNotBlank() } ?: LAUNCHER_TABS
        )
    }
    var tab by remember { mutableStateOf(tabs.first()) }
    var newTabName by remember { mutableStateOf("") }

    fun saveTabs(list: List<String>) {
        tabs = list
        prefs.edit().putString("tabs", list.joinToString(",")).apply()
        if (tab !in list) tab = list.firstOrNull() ?: ""
        scope.launch { LauncherWidget().updateAll(context) }
    }
    var version by remember { mutableStateOf(0) }

    fun current(): MutableList<String> =
        (prefs.getString(tab, null)?.split(",")?.filter { it.isNotBlank() } ?: emptyList()).toMutableList()

    fun save(list: List<String>) {
        prefs.edit().putString(tab, list.joinToString(",")).apply()
        version++
        scope.launch { LauncherWidget().updateAll(context) }
    }

    val installed = remember {
        val pm = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        pm.queryIntentActivities(intent, 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinctBy { it.first }
            .sortedBy { it.second }
    }

    Column(modifier = Modifier.padding(16.dp)) {
        Text("ランチャー設定", style = MaterialTheme.typography.headlineMedium)
        Spacer(Modifier.height(12.dp))
        Row {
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
        Text("インストール済みアプリ（タップで追加）", style = MaterialTheme.typography.titleMedium)
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            items(installed) { (pkg, label) ->
                Text(
                    label,
                    modifier = Modifier.fillMaxWidth()
                        .clickable {
                            val l = current()
                            if (pkg !in l) { l.add(pkg); save(l) }
                        }
                        .padding(vertical = 10.dp),
                )
            }
        }
    }
}
