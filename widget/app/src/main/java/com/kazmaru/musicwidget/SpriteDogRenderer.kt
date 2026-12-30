package com.kazmaru.musicwidget

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.util.Base64

/**
 * B案: 3パーツPNG（WebP）素材合成の描画実装。
 *
 * 後ろ（しっぽ＋後ろ脚）と前（胸＋前脚＋頭）は固定寸法で描き、
 * 胴パーツだけを横に伸縮させる。素材は [DogSprites] のBase64文字列から
 * 初回描画時にデコードしてキャッシュする。デコードに失敗した場合は
 * [CanvasDogRenderer] にフォールバックする。
 */
object SpriteDogRenderer : DogRenderer {

    private class Parts(val rear: Bitmap, val body: Bitmap, val front: Bitmap)

    private val cache = mutableMapOf<DogId, Parts?>()

    private fun decode(base64: String): Bitmap? {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }

    private fun partsFor(id: DogId): Parts? = synchronized(cache) {
        if (cache.containsKey(id)) return cache[id]
        val parts = try {
            when (id) {
                DogId.COLOMBO -> Parts(
                    decode(DogSprites.COLOMBO_REAR)!!,
                    decode(DogSprites.COLOMBO_BODY)!!,
                    decode(DogSprites.COLOMBO_FRONT)!!,
                )
                DogId.COCOA -> Parts(
                    decode(DogSprites.COCOA_REAR)!!,
                    decode(DogSprites.COCOA_BODY)!!,
                    decode(DogSprites.COCOA_FRONT)!!,
                )
            }
        } catch (e: Exception) {
            null
        }
        cache[id] = parts
        parts
    }

    override fun draw(canvas: Canvas, spec: DogDrawSpec) {
        val parts = partsFor(spec.id)
        if (parts == null) {
            CanvasDogRenderer.draw(canvas, spec)
            return
        }
        val b = spec.bounds
        val stretch = spec.stretch.coerceIn(0f, 1.2f)
        // 犬ごとの寸法。bounds幅比の全長はCanvas版の伸び方（胴長＋頭分）に合わせる。
        val (heightRatio, baseLenRatio, growRatio) = when (spec.id) {
            // コロンボ: 大きめ・最初から長め
            DogId.COLOMBO -> Triple(0.80f, 0.40f, 0.48f)
            // ココア: 小柄・伸び率大きめで追いつく
            DogId.COCOA -> Triple(0.68f, 0.29f, 0.55f)
        }
        val dogH = b.height() * heightRatio
        val totalLen = b.width() * (baseLenRatio + growRatio * stretch)
        val left = b.left - dogH * 0.10f
        val top = b.centerY() - dogH / 2f
        val bottom = top + dogH
        val scale = dogH / parts.rear.height.toFloat()
        val rearW = parts.rear.width * scale
        val frontW = parts.front.width * scale
        val bodyW = (totalLen - rearW - frontW).coerceAtLeast(dogH * 0.08f)
        val frontLeft = left + rearW + bodyW

        canvas.save()
        if (!spec.facingRight) {
            canvas.scale(-1f, 1f, b.centerX(), b.centerY())
        }

        // 足元の落ち影（胴の伸びに追従）
        val shadow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(52, 60, 90, 60)
            style = Paint.Style.FILL
        }
        canvas.drawOval(
            RectF(left + dogH * 0.08f, bottom - dogH * 0.07f, frontLeft + frontW - dogH * 0.05f, bottom + dogH * 0.05f),
            shadow,
        )

        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        fun drawPart(bmp: Bitmap, dstLeft: Float, dstWidth: Float) {
            canvas.drawBitmap(
                bmp,
                Rect(0, 0, bmp.width, bmp.height),
                RectF(dstLeft, top, dstLeft + dstWidth, bottom),
                paint,
            )
        }
        // 胴（伸縮）→ 後ろ → 前 の順で、継ぎ目を固定パーツ側で隠す
        drawPart(parts.body, left + rearW - 1f, bodyW + 2f)
        drawPart(parts.rear, left, rearW)
        drawPart(parts.front, frontLeft, frontW)

        // ごきげん時はほっぺ（頭の位置は前パーツ右寄り）
        if (spec.mood == DogMood.HAPPY) {
            val cheek = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(100, 240, 150, 140)
                style = Paint.Style.FILL
            }
            canvas.drawCircle(
                frontLeft + frontW * 0.62f, top + dogH * 0.42f, dogH * 0.07f, cheek,
            )
        }
        canvas.restore()
    }
}
