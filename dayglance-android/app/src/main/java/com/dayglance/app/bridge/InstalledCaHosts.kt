package com.dayglance.app.bridge

import android.content.Context
import java.net.URL

/**
 * The servers the user has allowed user-installed CAs for (#2695): the sync
 * settings' "Trust certificates installed on this phone", one answer per host.
 *
 * A self-hosted server under a name of its own (vault.home.arpa, or a private
 * domain that resolves to the LAN) is not a LAN host by LanHostPolicy's rule,
 * which cannot see where a name resolves, so its private CA was refused even
 * once installed. This is the user saying, for that one host, that it counts.
 * It never switches certificate checks off: the chain must still end in a CA
 * the phone has, and the certificate must still name the host.
 *
 * Kept natively, not in the page's storage, so that every path reads one
 * answer: HttpBridge in the app and in a headless refresh, and the SSE reader.
 * Nothing loaded means no host, which is the strict side.
 */
object InstalledCaHosts {

    private const val PREFS_NAME = "dayglance_installed_ca_hosts"
    private const val KEY_HOSTS = "hosts"

    @Volatile private var hosts: Set<String> = emptySet()

    /** Reads the stored hosts. Each bridge calls it when it is built. */
    fun load(context: Context) {
        hosts = prefs(context).getStringSet(KEY_HOSTS, emptySet())?.toSet() ?: emptySet()
    }

    fun contains(url: URL): Boolean = hostOf(url) in hosts

    /** The same for a URL as the user typed it. */
    fun isTrusted(rawUrl: String): Boolean = hostOfHttpsUrl(rawUrl)?.let { it in hosts } ?: false

    /** Turns the trust on or off for [rawUrl]'s host. False when it is no https URL. */
    @Synchronized
    fun set(context: Context, rawUrl: String, trusted: Boolean): Boolean {
        val host = hostOfHttpsUrl(rawUrl) ?: return false
        return save(context, if (trusted) hosts + host else hosts - host)
    }

    /** Forgets every host that none of [rawUrls] names: a server no longer synced with. */
    @Synchronized
    fun keepOnly(context: Context, rawUrls: List<String>) {
        val kept = kept(hosts, rawUrls)
        if (kept != hosts) save(context, kept)
    }

    internal fun kept(current: Set<String>, rawUrls: List<String>): Set<String> =
        current intersect rawUrls.mapNotNull { hostOfHttpsUrl(it) }.toSet()

    /** The host of an https URL, as [contains] compares it; null for anything else. */
    internal fun hostOfHttpsUrl(rawUrl: String): String? {
        val url = try { URL(rawUrl.trim()) } catch (_: Exception) { return null }
        if ((url.protocol ?: "").lowercase() != "https") return null
        return hostOf(url).ifEmpty { null }
    }

    private fun hostOf(url: URL): String = (url.host ?: "").trim().lowercase()

    private fun save(context: Context, next: Set<String>): Boolean {
        // commit, not apply: what the switch shows is what is stored.
        val stored = prefs(context).edit().putStringSet(KEY_HOSTS, next).commit()
        if (stored) hosts = next
        return stored
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
