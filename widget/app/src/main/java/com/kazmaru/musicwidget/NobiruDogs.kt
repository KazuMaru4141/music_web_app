package com.kazmaru.musicwidget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import kotlin.math.min

/**
 * 「のびるコロンボ＆ココア」シーン描画。
 *
 * 犬そのものの描画は [DogRenderer] に分離してある（現在は [CanvasDogRenderer]）。
 * ここは背景（雪の広場）と2匹の配置・ごきげんエフェクトだけを担当するので、
 * B案（3パーツPNG素材）へ差し替えるときは renderer を替えるだけでよい。
 * 文字は描かず、表示側（Glance / Compose）に任せる。
 *
 * - コロンボ先輩: 上のレーン。最初から長めで安定感。
 * - ココア: 下のレーン。小さめだが伸び率が大きく、追いつこうとする。
 * - 10,000歩以上でごきげんエフェクトが出て、胴は右端を突き抜けていく。
 */
fun drawNobiruDogsBitmap(
    steps: Int,
    width: Int = 800,
    height: Int = 420,
    renderer: DogRenderer = CanvasDogRenderer,
): Bitmap {
    val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)
    val w = width.toFloat()
    val h = height.toFloat()
    // 10,000歩で 1.0。12,000歩まで描くので上限は 1.2。
    val stretch = min(steps.coerceAtLeast(0), 12_000) / 10_000f
    val mood = if (steps >= 10_000) DogMood.HAPPY else DogMood.NORMAL

    drawPlaza(canvas, w, h)

    // bounds: 左端=しっぽ側の基準、縦中心=胴の中心。高さは胴高の換算基準。
    renderer.draw(
        canvas,
        DogDrawSpec(
            id = DogId.COLOMBO,
            stretch = stretch,
            bounds = RectF(w * 0.13f, h * 0.58f - h * 0.175f, w * 0.13f + w, h * 0.58f + h * 0.175f),
            mood = mood,
        ),
    )
    renderer.draw(
        canvas,
        DogDrawSpec(
            id = DogId.COCOA,
            stretch = stretch,
            bounds = RectF(w * 0.13f, h * 0.82f - h * 0.175f, w * 0.13f + w, h * 0.82f + h * 0.175f),
            mood = mood,
        ),
    )

    if (mood == DogMood.HAPPY) drawHappyEffects(canvas, w, h)
    return bmp
}

// 100歩バケット単位のBitmapキャッシュ（ウィジェット再描画のたびに描き直さない）。
private val nobiruBitmapCache = java.util.concurrent.ConcurrentHashMap<Int, Bitmap>()

fun nobiruDogsBitmapCached(steps: Int): Bitmap {
    val bucket = (steps.coerceAtLeast(0) / 100) * 100
    return nobiruBitmapCache.getOrPut(bucket) { drawNobiruDogsBitmap(bucket) }
}

private fun paint(color: Int): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    this.color = color
    style = Paint.Style.FILL
}

private fun drawPlaza(canvas: Canvas, w: Float, h: Float) {
    // 空（淡い水色のグラデーション）
    val sky = Paint().apply {
        shader = LinearGradient(
            0f, 0f, 0f, h * 0.68f,
            Color.rgb(168, 205, 226), Color.rgb(216, 236, 243),
            Shader.TileMode.CLAMP,
        )
    }
    canvas.drawRect(0f, 0f, w, h * 0.68f, sky)
    // 雪の地面
    canvas.drawRect(0f, h * 0.68f, w, h, paint(Color.rgb(238, 246, 242)))
    // 太陽
    canvas.drawCircle(w * 0.88f, h * 0.16f, h * 0.075f, paint(Color.rgb(255, 240, 176)))
    // 雲
    val cloud = paint(Color.argb(220, 255, 255, 255))
    canvas.drawOval(RectF(w * 0.06f, h * 0.08f, w * 0.30f, h * 0.20f), cloud)
    canvas.drawOval(RectF(w * 0.16f, h * 0.05f, w * 0.38f, h * 0.18f), cloud)
    canvas.drawOval(RectF(w * 0.52f, h * 0.12f, w * 0.72f, h * 0.22f), cloud)
    // 木（雪をかぶった三角）
    drawTree(canvas, w * 0.05f, h * 0.68f, h * 0.34f)
    drawTree(canvas, w * 0.94f, h * 0.68f, h * 0.40f)
    drawTree(canvas, w * 0.82f, h * 0.68f, h * 0.26f)
    // フェンス
    val fence = paint(Color.rgb(176, 141, 107))
    val fenceY = h * 0.60f
    canvas.drawRect(0f, fenceY, w, fenceY + h * 0.018f, fence)
    canvas.drawRect(0f, fenceY + h * 0.055f, w, fenceY + h * 0.073f, fence)
    var fx = w * 0.02f
    while (fx < w) {
        canvas.drawRect(fx, fenceY - h * 0.02f, fx + w * 0.012f, fenceY + h * 0.09f, fence)
        fx += w * 0.075f
    }
    // 地面の足あと（うっすら）
    val print = paint(Color.argb(70, 160, 185, 195))
    var px = w * 0.08f
    var flip = false
    while (px < w * 0.95f) {
        val py = h * (if (flip) 0.93f else 0.965f)
        canvas.drawOval(RectF(px, py, px + w * 0.02f, py + h * 0.02f), print)
        px += w * 0.055f
        flip = !flip
    }
}

private fun drawTree(canvas: Canvas, cx: Float, baseY: Float, treeH: Float) {
    val trunk = paint(Color.rgb(110, 79, 55))
    canvas.drawRect(cx - treeH * 0.03f, baseY - treeH * 0.12f, cx + treeH * 0.03f, baseY, trunk)
    val green = paint(Color.rgb(96, 138, 116))
    val snow = paint(Color.rgb(245, 250, 248))
    val path = Path().apply {
        moveTo(cx, baseY - treeH)
        lineTo(cx - treeH * 0.30f, baseY - treeH * 0.08f)
        lineTo(cx + treeH * 0.30f, baseY - treeH * 0.08f)
        close()
    }
    canvas.drawPath(path, green)
    // 雪の帽子
    val cap = Path().apply {
        moveTo(cx, baseY - treeH)
        lineTo(cx - treeH * 0.13f, baseY - treeH * 0.60f)
        lineTo(cx + treeH * 0.13f, baseY - treeH * 0.60f)
        close()
    }
    canvas.drawPath(cap, snow)
}

private fun drawHappyEffects(canvas: Canvas, w: Float, h: Float) {
    // キラキラ（4方向星）
    val sparkle = paint(Color.rgb(245, 197, 66))
    val spots = listOf(
        0.20f to 0.30f, 0.42f to 0.20f, 0.63f to 0.32f,
        0.78f to 0.18f, 0.33f to 0.44f, 0.88f to 0.42f,
    )
    for ((fx, fy) in spots) {
        val cx = w * fx
        val cy = h * fy
        val r = h * 0.035f
        val path = Path().apply {
            moveTo(cx, cy - r)
            lineTo(cx + r * 0.28f, cy - r * 0.28f)
            lineTo(cx + r, cy)
            lineTo(cx + r * 0.28f, cy + r * 0.28f)
            lineTo(cx, cy + r)
            lineTo(cx - r * 0.28f, cy + r * 0.28f)
            lineTo(cx - r, cy)
            lineTo(cx - r * 0.28f, cy - r * 0.28f)
            close()
        }
        canvas.drawPath(path, sparkle)
    }
    // 音符っぽい丸＋棒
    val note = paint(Color.rgb(90, 110, 140))
    val noteSpots = listOf(0.52f to 0.26f, 0.70f to 0.40f, 0.26f to 0.16f)
    for ((fx, fy) in noteSpots) {
        val cx = w * fx
        val cy = h * fy
        val r = h * 0.028f
        canvas.drawCircle(cx, cy, r, note)
        canvas.drawRect(cx + r * 0.8f, cy - r * 3.2f, cx + r * 1.15f, cy, note)
        canvas.drawRect(cx + r * 0.8f, cy - r * 3.2f, cx + r * 2.2f, cy - r * 2.5f, note)
    }
}

/**
 * 設定画面用のプレビュー欄。スライダーで歩数を動かして伸び具合を確認する。
 * Bitmap の再生成は100歩単位のバケットが変わったときだけ（キャッシュ挙動の予行）。
 */
@Composable
fun NobiruDogsPreviewSection() {
    var sliderSteps by remember { mutableStateOf(7_135f) }
    val bucket = (sliderSteps.toInt() / 100) * 100
    val bitmap = remember(bucket) { drawNobiruDogsBitmap(bucket) }

    Column {
        Text("のびるコロンボ＆ココア（プロトタイプ）", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(4.dp))
        Text(
            "上のレーンがコロンボ先輩、下がココア。歩数で胴が伸びて、1万歩でごきげん＆右端を突き抜けるよ。",
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(8.dp))
        Image(
            bitmap = bitmap.asImageBitmap(),
            contentDescription = "のびるコロンボとココアのプレビュー",
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(800f / 420f)
                .clip(RoundedCornerShape(16.dp)),
        )
        Spacer(Modifier.height(4.dp))
        Text(
            when {
                sliderSteps >= 10_000f -> "${sliderSteps.toInt()}歩：1万歩達成！2匹ともごきげん"
                else -> "${sliderSteps.toInt()}歩：あと${10_000 - sliderSteps.toInt()}歩で1万歩"
            },
            style = MaterialTheme.typography.bodyMedium,
        )
        Slider(
            value = sliderSteps,
            onValueChange = { sliderSteps = it },
            valueRange = 0f..12_000f,
            steps = 119,
        )
    }
}
