package com.dayglance.app.widget

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import com.dayglance.app.R
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Draws one month-grid cell into a bitmap: the iOS MonthGridCellView
 * (MonthGridWidget.swift), stroke for stroke, with Canvas instead of SwiftUI.
 *
 * WHY BITMAPS: a bar sits at a computed offset inside its cell, and
 * RemoteViews cannot place a child at a computed position below API 31
 * (setViewLayoutMargin and friends are 31+; minSdk is 26). The habit ring in
 * the agenda widget already draws itself for the same reason; this extends
 * that pattern to a whole cell. And WHY ONE PER CELL: a bitmap of the whole
 * grid at a 4 × 4 placement is past the 1 MB Binder transaction limit at
 * xxhdpi (docs/day-dial-widget-feasibility.md §7), so the cells go through a
 * GridView collection instead, each its own transaction of ~100–250 KB.
 *
 * Everything is in dp from [MonthGridMetrics] and multiplied by the display
 * density here, so the bitmap draws 1:1 in an ImageView whose width the
 * GridView sets to the same cell width (widget_month_cell.xml).
 *
 * The colours come from a [MonthCellPalette]: the month grid widget's own
 * (widget_month_colors.xml) or the other Android widgets' tokens for the
 * month + agenda widget, each in a light and a night version. The factory
 * draws every cell twice, once per theme. Same strokes either way.
 */
internal class MonthGridCellPainter(
    private val context: Context,
    palette: MonthCellPalette = MonthCellPalette.monthWidget(context),
) {

    private val density: Float = context.resources.displayMetrics.density

    private val dateColor = palette.date
    private val emphasisColor = palette.emphasis
    private val mutedColor = palette.muted
    private val hairlineColor = palette.hairline
    private val todayFillColor = palette.todayFill
    private val selectedColor = palette.selected
    private val pipColor = palette.pip
    private val deadlinePipColor = palette.deadlinePip

    private val regular: Typeface = Typeface.DEFAULT
    /** iOS's `.medium` weight; bold where the API has no weights. */
    private val emphasis: Typeface =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) Typeface.create(Typeface.DEFAULT, 500, false)
        else Typeface.DEFAULT_BOLD

    private fun px(dp: Double): Float = (dp * density).toFloat()

    /** A transparent cell of the right size: the collection's loading view,
     *  so the grid keeps its row height while cells arrive. */
    fun blank(metrics: MonthGridMetrics): Bitmap = createBitmap(metrics)

    private fun createBitmap(metrics: MonthGridMetrics): Bitmap {
        val w = max(1, px(metrics.cellWidth).roundToInt())
        val h = max(1, px(metrics.cellHeight).roundToInt())
        return Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    }

    /** [selected]: the month + agenda widget's selected day, ringed (the iOS
     *  extra-large widget's 1pt ring, here never thinner than a pixel). */
    fun draw(cell: MonthGridCell, metrics: MonthGridMetrics, selected: Boolean = false): Bitmap {
        val bitmap = createBitmap(metrics)
        val canvas = Canvas(bitmap)
        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

        // The first of a month: a hairline box, the mockup's 0.5pt (never
        // thinner than a pixel here).
        if (cell.isFirstOfMonth) {
            val stroke = max(1f, px(0.5))
            val box = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE; strokeWidth = stroke; color = hairlineColor
            }
            val half = stroke / 2
            canvas.drawRoundRect(
                RectF(half, half, bitmap.width - half, bitmap.height - half),
                px(MonthGridMetrics.BOX_RADIUS), px(MonthGridMetrics.BOX_RADIUS), box,
            )
        }

        if (selected) {
            val stroke = max(1f, px(1.0))
            val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE; strokeWidth = stroke; color = selectedColor
            }
            val half = stroke / 2
            canvas.drawRoundRect(
                RectF(half, half, bitmap.width - half, bitmap.height - half),
                px(MonthGridMetrics.BOX_RADIUS), px(MonthGridMetrics.BOX_RADIUS), ring,
            )
        }

        // The track. Today's routines first, as thin rules behind the bars
        // (the app's month cell draws them so, in no lane); then the bars in
        // the lanes the payload placed them in (widgetMonthWindow.js).
        val trackLeft = px(MonthGridMetrics.CELL_INSET)
        val trackRight = trackLeft + px(metrics.trackWidth)
        val trackTop = px(metrics.trackTop)
        val radius = px(metrics.barRadius)
        if (cell.routines.isNotEmpty()) {
            val rule = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeCap = Paint.Cap.ROUND
                strokeWidth = max(1f, px(metrics.minBarHeight * 0.75))
            }
            for (routine in cell.routines) {
                rule.color = safeColor(routine.c)
                val y = trackTop + px(MonthGrid.ruleY(routine, metrics.trackHeight))
                canvas.drawLine(trackLeft, y, trackRight, y, rule)
            }
        }
        for (bar in cell.bars) {
            val f = MonthGrid.barFrame(bar, metrics.trackHeight, metrics.minBarHeight)
            if (f.height <= 0) continue
            val lane = MonthGrid.laneSpan(bar, metrics.trackWidth)
            if (lane.width <= 0) continue
            // A skipped event at half strength, as the app's month cell fades
            // it: a bar is too thin to hatch.
            fill.color = safeColor(bar.c).let { if (bar.isSkipped) (it and 0x00FFFFFF) or (0x80 shl 24) else it }
            val top = trackTop + px(f.y)
            val left = trackLeft + px(lane.x)
            val rect = RectF(left, top, min(trackRight, left + px(lane.width)), top + px(f.height))
            canvas.drawRoundRect(rect, radius, radius, fill)
            // Work recorded on a past day: striped as the app draws a Do
            // (white at 30 %, 45°), inside the bar's own rounded shape.
            if (bar.isRecorded) drawStripes(canvas, rect, radius, metrics.scale)
        }

        drawHeader(canvas, cell, metrics, fill)
        return bitmap
    }

    private fun drawStripes(canvas: Canvas, rect: RectF, radius: Float, scale: Double) {
        val period = MonthGrid.STRIPE_PERIOD * scale
        val half = px(period / 2)
        val h = rect.height()
        val stripes = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.argb((0.30 * 255).toInt(), 255, 255, 255)
        }
        val clip = Path().apply { addRoundRect(rect, radius, radius, Path.Direction.CW) }
        canvas.save()
        canvas.clipPath(clip)
        val heightDp = h / density
        val widthDp = rect.width() / density
        for (x in MonthGrid.stripeStarts(widthDp.toDouble(), heightDp.toDouble(), period)) {
            val x0 = rect.left + px(x)
            val p = Path().apply {
                moveTo(x0, rect.bottom)
                lineTo(x0 + half, rect.bottom)
                lineTo(x0 + half + h, rect.top)
                lineTo(x0 + h, rect.top)
                close()
            }
            canvas.drawPath(p, stripes)
        }
        canvas.restore()
    }

    /**
     * The header row: the date label (in today's fill when today), the pip or
     * pips after it, and a `+N` at the trailing edge. Every text sits on the
     * same baseline — today's fill is a background with a fixed height and
     * horizontal padding only, so the number does not move (the mockup's box
     * model: content at least 14pt wide, 3pt either side, pulled 2pt left).
     */
    private fun drawHeader(canvas: Canvas, cell: MonthGridCell, metrics: MonthGridMetrics, fill: Paint) {
        val headerHeight = px(metrics.headerHeight)
        val midY = headerHeight / 2
        val cellWidth = px(metrics.cellWidth)
        // iOS: .padding(.leading, 1).padding(.horizontal, cellInset).
        val leading = px(MonthGridMetrics.CELL_INSET + 1)
        val trailing = cellWidth - px(MonthGridMetrics.CELL_INSET + 1)

        // `+N` first, right-aligned, so the label knows what room is left.
        var labelLimit = trailing
        if (cell.overflow > 0) {
            val overflowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = mutedColor; textSize = px(metrics.overflowFontSize); typeface = regular
                textAlign = Paint.Align.RIGHT
            }
            val text = "+${cell.overflow}"
            canvas.drawText(text, trailing, baseline(overflowPaint, midY), overflowPaint)
            // 2pt at least between the pip and a `+N`.
            labelLimit = trailing - overflowPaint.measureText(text) - px(2.0)
        }

        // Which pips, and the room they take after the label.
        val pips = ArrayList<Int>(2)
        if (metrics.showsTwoPips) {
            if (cell.hasAllDay) pips += pipColor
            if (cell.hasDeadline) pips += deadlinePipColor
        } else if (cell.hasPip) {
            pips += pipColor
        }
        val pipSize = px(metrics.pipSize)
        val pipGap = px(metrics.pipGap)
        val pipsWidth = if (pips.isEmpty()) 0f else pips.size * pipSize + pips.size * pipGap

        // The label, shrunk (to 80% at most, like the iOS minimumScaleFactor)
        // when the header is too narrow for it.
        val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = px(metrics.dateFontSize); typeface = if (cell.isBold) emphasis else regular
        }
        val todayPadding = px(metrics.todayPadding)
        val todayMinWidth = px(metrics.todayMinWidth)
        val labelStart = if (cell.isToday) leading - px(2.0) else leading
        val room = labelLimit - labelStart - pipsWidth - (if (cell.isToday) 2 * todayPadding else 0f)
        var textWidth = labelPaint.measureText(cell.label)
        if (textWidth > room && room > 0) {
            val factor = max(0.8f, room / textWidth)
            labelPaint.textSize *= factor
            textWidth = labelPaint.measureText(cell.label)
        }

        val labelEnd: Float
        if (cell.isToday) {
            val content = max(todayMinWidth, textWidth)
            val fillHeight = px(metrics.todayFillHeight)
            val fillRadius = px(4.0 * metrics.scale)
            fill.color = todayFillColor
            canvas.drawRoundRect(
                RectF(labelStart, midY - fillHeight / 2, labelStart + content + 2 * todayPadding, midY + fillHeight / 2),
                fillRadius, fillRadius, fill,
            )
            labelPaint.color = Color.WHITE
            canvas.drawText(cell.label, labelStart + todayPadding + (content - textWidth) / 2, baseline(labelPaint, midY), labelPaint)
            labelEnd = labelStart + content + 2 * todayPadding
        } else {
            labelPaint.color = if (cell.isBold) emphasisColor else dateColor
            canvas.drawText(cell.label, labelStart, baseline(labelPaint, midY), labelPaint)
            labelEnd = labelStart + textWidth
        }

        var x = labelEnd + pipGap
        for (color in pips) {
            fill.color = color
            canvas.drawCircle(x + pipSize / 2, midY, pipSize / 2, fill)
            x += pipSize + pipGap
        }
    }

    /** The baseline that centres a line of [paint]'s text on [midY]. */
    private fun baseline(paint: Paint, midY: Float): Float {
        val fm = paint.fontMetrics
        return midY - (fm.ascent + fm.descent) / 2
    }

    private fun safeColor(hex: String): Int =
        try { Color.parseColor(hex) } catch (_: Throwable) { dateColor }
}

/**
 * The grid's colours. [monthWidget] is the month grid widget's palette
 * (widget_month_colors.xml, light and night); [systemWidget] is the Today
 * widget's tokens (widget_colors.xml, light and night), so the month + agenda
 * widget's grid sits on the same ground as its agenda. [forKind] reads either
 * theme regardless of the process's own.
 */
internal data class MonthCellPalette(
    val date: Int,
    val emphasis: Int,
    val muted: Int,
    val hairline: Int,
    val todayFill: Int,
    val selected: Int,
    val pip: Int,
    val deadlinePip: Int,
    /** The note line: the stale banner and the "Planned as of" caption. */
    val staleNote: Int,
    val plannedNote: Int,
) {
    companion object {
        /**
         * The palette for a widget [kind] (MonthGridCellService.KIND_GRID /
         * KIND_AGENDA) in the LIGHT or NIGHT theme, whatever theme this
         * process is in: the colours come from a configuration context with
         * the night bit forced, so both sides of each values/values-night
         * pair can be read. Each cell is drawn once per theme with these.
         */
        fun forKind(context: Context, kind: String, night: Boolean): MonthCellPalette {
            val themed = themedContext(context, night)
            return if (kind == MonthGridCellService.KIND_AGENDA) systemWidget(themed) else monthWidget(themed)
        }

        /** Whether this process currently resolves resources as night. */
        fun isNight(context: Context): Boolean =
            (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

        private fun themedContext(context: Context, night: Boolean): Context {
            val config = Configuration(context.resources.configuration)
            config.uiMode = (config.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
                (if (night) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO)
            return context.createConfigurationContext(config)
        }

        fun monthWidget(context: Context) = MonthCellPalette(
            date = context.getColor(R.color.month_widget_date),
            emphasis = context.getColor(R.color.month_widget_date_emphasis),
            muted = context.getColor(R.color.month_widget_muted),
            hairline = context.getColor(R.color.month_widget_hairline),
            todayFill = context.getColor(R.color.month_widget_today_fill),
            selected = context.getColor(R.color.month_widget_today_fill),
            pip = context.getColor(R.color.month_widget_pip),
            deadlinePip = context.getColor(R.color.month_widget_pip_deadline),
            staleNote = context.getColor(R.color.month_widget_stale),
            plannedNote = context.getColor(R.color.month_widget_muted),
        )

        fun systemWidget(context: Context) = MonthCellPalette(
            date = context.getColor(R.color.widget_text_secondary),
            emphasis = context.getColor(R.color.widget_text_primary),
            muted = context.getColor(R.color.widget_text_secondary),
            hairline = context.getColor(R.color.widget_divider),
            todayFill = context.getColor(R.color.month_widget_today_fill),
            selected = context.getColor(R.color.widget_brand),
            pip = context.getColor(R.color.month_widget_pip),
            deadlinePip = context.getColor(R.color.month_widget_pip_deadline),
            // The Today widget's own banner colours (DayGlanceWidget.kt).
            staleNote = context.getColor(R.color.widget_deadline_text),
            plannedNote = context.getColor(R.color.widget_text_secondary),
        )
    }
}
