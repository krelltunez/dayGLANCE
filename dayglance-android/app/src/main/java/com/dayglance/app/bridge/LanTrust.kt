package com.dayglance.app.bridge

import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory

/**
 * TLS trust for self-hosted sync servers (#2036, #2695).
 *
 * The network security config trusts system CAs only. A self-hosted server on
 * the LAN usually has a self-signed or private-CA certificate, which the user
 * can install on the device (Settings → Security → Install a certificate). The
 * platform cannot scope user-CA trust to IP ranges, so it is granted here, per
 * connection, and only when LanHostPolicy.usesInstalledCas says so: the host is
 * on the LAN, or the user switched it on for that host (InstalledCaHosts).
 * Every other host keeps the default, system-only trust.
 *
 * "AndroidCAStore" holds the enabled system CAs plus the user-installed ones.
 * Hostname verification is untouched: the connection's default verifier still
 * runs, so the certificate must still name the host.
 *
 * Callers must also respect LanHostPolicy.mayFollowRedirects: the socket factory
 * would otherwise follow a redirect to another host.
 */
object LanTrust {

    @Volatile private var cached: SSLSocketFactory? = null

    private fun socketFactory(): SSLSocketFactory = cached ?: synchronized(this) {
        cached ?: build().also { cached = it }
    }

    private fun build(): SSLSocketFactory {
        val store = KeyStore.getInstance("AndroidCAStore").apply { load(null) }
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(store) }
        return SSLContext.getInstance("TLS").apply { init(null, tmf.trustManagers, null) }.socketFactory
    }

    /**
     * Reads the phone's CAs again at the next request. The store is read once per
     * factory, so a CA installed while the app runs was refused until a restart.
     */
    fun forgetCas() { cached = null }

    /** Gives [connection] user-CA trust when LanHostPolicy allows it for [url]; otherwise leaves it alone. */
    fun applyTo(connection: HttpURLConnection, url: URL) {
        if (connection is HttpsURLConnection && LanHostPolicy.usesInstalledCas(url)) {
            connection.sslSocketFactory = socketFactory()
        }
    }
}
