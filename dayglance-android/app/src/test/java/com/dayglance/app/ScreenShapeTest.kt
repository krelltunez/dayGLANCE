package com.dayglance.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenShapeTest {

    @Test
    fun `near-square screens follow the device, either way up`() {
        assertTrue(ScreenShape.isNearSquare(1080, 1280)) // Clicks Communicator
        assertTrue(ScreenShape.isNearSquare(1048, 948))  // a flip cover, wider than tall
        assertTrue(ScreenShape.isNearSquare(948, 1048))
    }

    @Test
    fun `ordinary phones stay in portrait`() {
        assertFalse(ScreenShape.isNearSquare(1080, 2520))
        assertFalse(ScreenShape.isNearSquare(1080, 1920))
        assertFalse(ScreenShape.isNearSquare(0, 0))
    }
}
