package com.dayglance.app.bridge

import java.security.cert.CertPathValidatorException
import java.security.cert.CertificateException
import java.security.cert.CertificateExpiredException
import java.security.cert.CertificateNotYetValidException
import javax.net.ssl.SSLPeerUnverifiedException

/**
 * Names the certificate failures the user can act on, by exception type and
 * never by message. What to say about each is decided in
 * src/sync/certificateErrors.js. Null for everything else, whose own message is
 * passed on as before.
 */
object TlsFailure {

    /** The chain does not end in a CA this request trusts. */
    const val UNTRUSTED = "CERT_UNTRUSTED"

    /** The certificate is for another name. */
    const val WRONG_HOST = "CERT_WRONG_HOST"

    fun codeOf(error: Throwable): String? {
        val chain = generateSequence(error) { it.cause }.take(MAX_CAUSES).toList()
        return when {
            chain.any { it is SSLPeerUnverifiedException } -> WRONG_HOST
            // A certificate out of date is not one to install: its message says so.
            chain.any { it is CertificateExpiredException || it is CertificateNotYetValidException } -> null
            chain.any { it is CertPathValidatorException || it is CertificateException } -> UNTRUSTED
            else -> null
        }
    }

    private const val MAX_CAUSES = 10
}
