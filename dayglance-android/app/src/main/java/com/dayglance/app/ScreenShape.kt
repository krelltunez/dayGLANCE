package com.dayglance.app

import kotlin.math.max
import kotlin.math.min

/** The shape of a screen, whichever way up it is held. The same rule as lifeGLANCE's. */
object ScreenShape {

    /**
     * SIDEWAYS_RATIO in src/utils/viewport.js, where the "rotate your device"
     * cover starts: a screen let turn here must never meet that cover.
     */
    private const val PHONE_MIN_RATIO = 1.6

    /** True for a screen that gains nothing by turning: long side under 1.6 times the short. */
    fun isNearSquare(width: Int, height: Int): Boolean {
        val shortSide = min(width, height)
        return shortSide > 0 && max(width, height) < shortSide * PHONE_MIN_RATIO
    }
}
