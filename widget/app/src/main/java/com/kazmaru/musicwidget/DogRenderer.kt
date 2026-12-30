package com.kazmaru.musicwidget

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import kotlin.math.max

/**
 * 犬の描画の抽象化（将来のB案=3パーツPNG素材方式への差し替え口）。
 *
 * ウィジェット本体・歩数計算・シーン描画はこのインターフェースだけに依存し、
 * 犬の見た目の実装詳細を知らない。B案では [CanvasDogRenderer] を
 * SpriteDogRenderer（頭＋前脚／伸縮する胴／後ろ脚＋しっぽのPNG合成）に
 * 差し替えるだけで済む。
 */

/** 対象犬の識別子。 */
enum class DogId { COLOMBO, COCOA }

/** 機嫌モード。HAPPY は1万歩達成時（しっぽ上がり・ほっぺ等）。 */
enum class DogMood { NORMAL, HAPPY }

/**
 * 1匹分の描画入力。
 *
 * @param id 対象犬
 * @param stretch 伸び率。0=歩数0の最短、1=1万歩、最大1.2（12,000歩）。
 *   胴体長の実寸への変換はレンダラ側の責務（素材方式でも同じ入力で済む）。
 * @param bounds 描画領域。この矩形の左端をしっぽ側の基準、縦中心を胴の中心として描く。
 *   伸びた胴は bounds の右端を超えてよい（右端突き抜け演出）。
 * @param mood 機嫌モード
 * @param facingRight 向き。true=右向き（現行）。false は将来用（左右反転）。
 */
data class DogDrawSpec(
    val id: DogId,
    val stretch: Float,
    val bounds: RectF,
    val mood: DogMood = DogMood.NORMAL,
    val facingRight: Boolean = true,
)

interface DogRenderer {
    fun draw(canvas: Canvas, spec: DogDrawSpec)
}

/** 犬ごとの見た目パラメータ。Canvas実装専用（素材方式では不要になる）。 */
private data class DogPalette(
    val backColor: Int,      // 背中側（濃い）
    val bellyColor: Int,     // お腹側（明るい）
    val headColor: Int,
    val earColor: Int,
    val muzzleColor: Int,    // マズル／タンの差し色
    val legColor: Int,
    val baseLenRatio: Float, // stretch=0 のときの胴長（bounds幅比）
    val growRatio: Float,    // stretch=1 で増える胴長（bounds幅比）
    val bodyHeightRatio: Float, // 胴の高さ（bounds高さ比）
    val muzzleLenRatio: Float,  // マズルの長さ（頭半径比）
    val earLenRatio: Float,     // 耳の長さ（胴高比）
    val hasTanMarkings: Boolean, // 眉・口元のタン
)

private fun paletteFor(id: DogId): DogPalette = when (id) {
    // コロンボ: レッドのロングヘア・ミニチュアダックス。長めマズル・垂れ耳・落ち着いた体格。
    DogId.COLOMBO -> DogPalette(
        backColor = Color.rgb(150, 78, 40),
        bellyColor = Color.rgb(196, 120, 70),
        headColor = Color.rgb(172, 96, 52),
        earColor = Color.rgb(116, 57, 30),
        muzzleColor = Color.rgb(140, 74, 40),
        legColor = Color.rgb(124, 63, 34),
        baseLenRatio = 0.22f,
        growRatio = 0.48f,
        bodyHeightRatio = 0.30f,
        muzzleLenRatio = 1.15f,
        earLenRatio = 1.45f,
        hasTanMarkings = false,
    )
    // ココア: 黒茶のチワックス子犬。小柄で伸び率大きめ、眉・口元にタン。
    DogId.COCOA -> DogPalette(
        backColor = Color.rgb(48, 34, 29),
        bellyColor = Color.rgb(86, 63, 52),
        headColor = Color.rgb(62, 44, 37),
        earColor = Color.rgb(36, 25, 21),
        muzzleColor = Color.rgb(166, 112, 66),
        legColor = Color.rgb(52, 38, 32),
        baseLenRatio = 0.14f,
        growRatio = 0.55f,
        bodyHeightRatio = 0.25f,
        muzzleLenRatio = 0.95f,
        earLenRatio = 1.15f,
        hasTanMarkings = true,
    )
}

/**
 * A案: Canvas描き込み実装。
 * 鳩胸・垂れ耳・マズルの立体感・飾り毛・縦グラデーション・落ち影で
 * フラットなシルエットから一歩進めた見た目にする。
 */
object CanvasDogRenderer : DogRenderer {

    override fun draw(canvas: Canvas, spec: DogDrawSpec) {
        val pal = paletteFor(spec.id)
        val b = spec.bounds
        val happy = spec.mood == DogMood.HAPPY
        val bodyH = b.height() * pal.bodyHeightRatio
        val centerY = b.centerY()
        val top = centerY - bodyH / 2f
        val bottom = centerY + bodyH / 2f
        val startX = b.left
        val bodyLen = b.width() * (pal.baseLenRatio + pal.growRatio * spec.stretch.coerceIn(0f, 1.2f))
        val headCx = startX + bodyLen
        val headR = bodyH * 0.72f
        val headCy = centerY - bodyH * 0.22f

        canvas.save()
        if (!spec.facingRight) {
            canvas.scale(-1f, 1f, b.centerX(), centerY)
        }

        drawGroundShadow(canvas, startX, headCx, bottom, bodyH)
        drawTail(canvas, startX, centerY, bodyH, pal, happy)
        drawLegs(canvas, startX, headCx, bottom, bodyH, pal)
        drawBody(canvas, startX, headCx, top, bottom, bodyH, pal)
        drawHead(canvas, headCx, headCy, headR, bodyH, pal, happy)

        canvas.restore()
    }

    private fun fill(color: Int): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = color
        style = Paint.Style.FILL
    }

    /** 足元の落ち影。胴の伸びに追従して横に伸びる半透明の楕円。 */
    private fun drawGroundShadow(canvas: Canvas, startX: Float, headCx: Float, bottom: Float, bodyH: Float) {
        val shadow = fill(Color.argb(52, 70, 95, 110))
        canvas.drawOval(
            RectF(
                startX - bodyH * 0.25f, bottom + bodyH * 0.42f,
                headCx + bodyH * 0.55f, bottom + bodyH * 0.78f,
            ),
            shadow,
        )
    }

    private fun drawTail(
        canvas: Canvas, startX: Float, centerY: Float, bodyH: Float,
        pal: DogPalette, happy: Boolean,
    ) {
        val lift = if (happy) bodyH * 1.2f else bodyH * 0.8f
        val tail = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = pal.earColor
            style = Paint.Style.STROKE
            strokeWidth = bodyH * 0.20f
            strokeCap = Paint.Cap.ROUND
        }
        // しっぽ本体（少しカーブ）
        val path = Path().apply {
            moveTo(startX + bodyH * 0.15f, centerY - bodyH * 0.1f)
            quadTo(
                startX - bodyH * 0.45f, centerY - lift * 0.55f,
                startX - bodyH * 0.8f, centerY - lift,
            )
        }
        canvas.drawPath(path, tail)
        // しっぽ裏の飾り毛（細い線を数本）
        val feather = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = pal.bellyColor
            style = Paint.Style.STROKE
            strokeWidth = bodyH * 0.055f
            strokeCap = Paint.Cap.ROUND
        }
        for (i in 0..2) {
            val t = 0.35f + i * 0.22f
            val x = startX - bodyH * 0.8f * t
            val y = centerY - lift * t + bodyH * 0.08f
            canvas.drawLine(x, y, x - bodyH * 0.16f, y + bodyH * 0.30f, feather)
        }
    }

    private fun drawLegs(
        canvas: Canvas, startX: Float, headCx: Float, bottom: Float, bodyH: Float,
        pal: DogPalette,
    ) {
        val legW = bodyH * 0.30f
        val legH = bodyH * 0.58f
        val legPaint = fill(pal.legColor)
        val pawPaint = fill(pal.muzzleColor)
        fun leg(x: Float) {
            canvas.drawRoundRect(
                RectF(x, bottom - legH * 0.35f, x + legW, bottom + legH),
                legW / 2f, legW / 2f, legPaint,
            )
            // 肉球っぽい足先（前に少し張り出す）
            canvas.drawOval(
                RectF(x - legW * 0.1f, bottom + legH * 0.72f, x + legW * 1.35f, bottom + legH * 1.12f),
                pawPaint,
            )
        }
        // 後ろ脚（左端寄り）と前脚（胸の下）
        leg(startX + bodyH * 0.35f)
        leg(headCx - bodyH * 0.62f)
    }

    private fun drawBody(
        canvas: Canvas, startX: Float, headCx: Float,
        top: Float, bottom: Float, bodyH: Float, pal: DogPalette,
    ) {
        // 胴体: 背中濃く・お腹明るい縦グラデーション（伸びても立体感が残る）
        val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            shader = LinearGradient(
                0f, top, 0f, bottom,
                pal.backColor, pal.bellyColor,
                Shader.TileMode.CLAMP,
            )
        }
        // 胴の輪郭: お尻は丸く、背中はまっすぐ、お腹は少し垂れる
        val r = bodyH / 2f
        val bodyPath = Path().apply {
            moveTo(startX + r, top)
            lineTo(headCx, top)
            // 胸側は頭の下へなだらかに
            quadTo(headCx + bodyH * 0.30f, top + bodyH * 0.35f, headCx + bodyH * 0.18f, bottom - bodyH * 0.18f)
            // お腹（中央が少し垂れる）
            quadTo((startX + headCx) / 2f, bottom + bodyH * 0.10f, startX + r, bottom)
            // お尻の丸み
            arcTo(RectF(startX, top, startX + bodyH, bottom), 90f, 180f, false)
            close()
        }
        canvas.drawPath(bodyPath, bodyPaint)

        // 鳩胸: 前脚の付け根より前に張り出す胸の膨らみ
        val chestPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            shader = LinearGradient(
                0f, top, 0f, bottom,
                pal.headColor, pal.bellyColor,
                Shader.TileMode.CLAMP,
            )
        }
        canvas.drawOval(
            RectF(
                headCx - bodyH * 0.28f, top + bodyH * 0.12f,
                headCx + bodyH * 0.62f, bottom + bodyH * 0.16f,
            ),
            chestPaint,
        )
        // 胸の飾り毛（下向きの細い線）
        val feather = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = pal.bellyColor
            style = Paint.Style.STROKE
            strokeWidth = bodyH * 0.05f
            strokeCap = Paint.Cap.ROUND
        }
        for (i in 0..3) {
            val x = headCx - bodyH * 0.05f + i * bodyH * 0.16f
            canvas.drawLine(x, bottom - bodyH * 0.05f, x - bodyH * 0.05f, bottom + bodyH * 0.30f, feather)
        }
        // 背中のハイライト（毛の艶）
        val shine = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(56, 255, 255, 255)
            style = Paint.Style.STROKE
            strokeWidth = bodyH * 0.10f
            strokeCap = Paint.Cap.ROUND
        }
        val shineLen = max(bodyH, (headCx - startX) * 0.55f)
        canvas.drawLine(startX + bodyH * 0.7f, top + bodyH * 0.20f, startX + shineLen, top + bodyH * 0.20f, shine)
    }

    private fun drawHead(
        canvas: Canvas, headCx: Float, headCy: Float, headR: Float, bodyH: Float,
        pal: DogPalette, happy: Boolean,
    ) {
        // 頭（やや縦長の楕円で立体感）
        canvas.drawOval(
            RectF(headCx - headR * 0.92f, headCy - headR, headCx + headR * 0.98f, headCy + headR * 0.96f),
            fill(pal.headColor),
        )
        // 垂れ耳（丸みのあるしずく形＋耳先の飾り毛）
        val earTop = headCy - headR * 0.78f
        val earBottom = earTop + bodyH * pal.earLenRatio
        val earPath = Path().apply {
            moveTo(headCx - headR * 0.55f, earTop)
            quadTo(headCx - headR * 1.05f, earTop + bodyH * 0.45f, headCx - headR * 0.72f, earBottom)
            quadTo(headCx - headR * 0.30f, earBottom + bodyH * 0.10f, headCx - headR * 0.12f, earTop + bodyH * 0.55f)
            quadTo(headCx - headR * 0.10f, earTop + bodyH * 0.10f, headCx - headR * 0.55f, earTop)
            close()
        }
        canvas.drawPath(earPath, fill(pal.earColor))
        val earFeather = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = pal.earColor
            style = Paint.Style.STROKE
            strokeWidth = bodyH * 0.05f
            strokeCap = Paint.Cap.ROUND
        }
        for (i in 0..2) {
            val x = headCx - headR * (0.62f - i * 0.16f)
            canvas.drawLine(x, earBottom - bodyH * 0.04f, x - bodyH * 0.04f, earBottom + bodyH * 0.24f, earFeather)
        }

        // マズル（前に伸びる立体的な楕円＋下顎の影）
        val muzzleCx = headCx + headR * 0.72f
        val muzzleCy = headCy + headR * 0.30f
        val muzzleRx = headR * pal.muzzleLenRatio * 0.72f
        val muzzleRy = headR * 0.46f
        canvas.drawOval(
            RectF(muzzleCx - muzzleRx, muzzleCy - muzzleRy * 0.72f, muzzleCx + muzzleRx, muzzleCy + muzzleRy),
            fill(pal.muzzleColor),
        )
        // 口元（小さな曲線）
        val mouth = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(140, 40, 26, 20)
            style = Paint.Style.STROKE
            strokeWidth = bodyH * 0.035f
            strokeCap = Paint.Cap.ROUND
        }
        canvas.drawArc(
            RectF(muzzleCx + muzzleRx * 0.15f, muzzleCy - muzzleRy * 0.15f, muzzleCx + muzzleRx * 0.95f, muzzleCy + muzzleRy * 0.95f),
            15f, 80f, false, mouth,
        )
        // 鼻（艶ハイライト付き）
        val noseCx = muzzleCx + muzzleRx * 0.88f
        val noseCy = muzzleCy - muzzleRy * 0.28f
        canvas.drawOval(
            RectF(noseCx - bodyH * 0.13f, noseCy - bodyH * 0.11f, noseCx + bodyH * 0.13f, noseCy + bodyH * 0.11f),
            fill(Color.rgb(34, 23, 18)),
        )
        canvas.drawCircle(noseCx - bodyH * 0.045f, noseCy - bodyH * 0.045f, bodyH * 0.035f, fill(Color.argb(200, 255, 255, 255)))

        // 眉のタン（ココア）
        if (pal.hasTanMarkings) {
            canvas.drawOval(
                RectF(
                    headCx + headR * 0.10f, headCy - headR * 0.52f,
                    headCx + headR * 0.58f, headCy - headR * 0.28f,
                ),
                fill(pal.muzzleColor),
            )
        }
        // 目（ハイライト2点）
        val eyeCx = headCx + headR * 0.34f
        val eyeCy = headCy - headR * 0.18f
        canvas.drawCircle(eyeCx, eyeCy, bodyH * 0.115f, fill(Color.rgb(30, 20, 16)))
        canvas.drawCircle(eyeCx + bodyH * 0.04f, eyeCy - bodyH * 0.045f, bodyH * 0.04f, fill(Color.WHITE))
        canvas.drawCircle(eyeCx - bodyH * 0.035f, eyeCy + bodyH * 0.04f, bodyH * 0.022f, fill(Color.argb(180, 255, 255, 255)))

        // ほっぺ（ごきげん時だけ）
        if (happy) {
            canvas.drawCircle(
                headCx + headR * 0.05f, headCy + headR * 0.42f, bodyH * 0.20f,
                fill(Color.argb(110, 240, 150, 140)),
            )
        }
    }
}
