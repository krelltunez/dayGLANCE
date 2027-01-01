package com.dayglance.app.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.net.URL

/** Which host the user's answer is stored for (#2695). */
class InstalledCaHostsTest {

    @Test
    fun `nothing loaded trusts no host`() {
        assertFalse(InstalledCaHosts.contains(URL("https://vault.home.arpa/")))
    }

    @Test
    fun `the host is taken from an https URL, without port, path or case`() {
        assertEquals("vault.home.arpa", InstalledCaHosts.hostOfHttpsUrl(" https://Vault.Home.Arpa:8443/v1?a=b "))
        assertEquals("vault.home.arpa", InstalledCaHosts.hostOfHttpsUrl("HTTPS://user:pw@vault.home.arpa/"))
    }

    @Test
    fun `anything but an https URL names no host`() {
        for (u in listOf("http://vault.home.arpa/", "vault.home.arpa", "", "https:///path", "ftp://vault.home.arpa/")) {
            assertNull(u, InstalledCaHosts.hostOfHttpsUrl(u))
        }
    }

    @Test
    fun `a host no saved server names is forgotten`() {
        val current = setOf("vault.home.arpa", "old.home.arpa")
        assertEquals(
            setOf("vault.home.arpa"),
            InstalledCaHosts.kept(current, listOf("https://vault.home.arpa:8443/", "https://dav.example.com/", "nonsense")),
        )
        assertEquals(emptySet<String>(), InstalledCaHosts.kept(current, emptyList()))
    }
}
