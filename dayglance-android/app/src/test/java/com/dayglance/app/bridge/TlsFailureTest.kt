package com.dayglance.app.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.IOException
import java.security.cert.CertPathValidatorException
import java.security.cert.CertificateException
import java.security.cert.CertificateExpiredException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException

class TlsFailureTest {

    private fun handshake(cause: Throwable) = SSLHandshakeException("handshake").apply { initCause(cause) }

    @Test
    fun `a chain with no trusted CA is untrusted`() {
        // As Android throws it: handshake, certificate, then the path validator.
        assertEquals(TlsFailure.UNTRUSTED, TlsFailure.codeOf(handshake(CertificateException(CertPathValidatorException("no anchor")))))
        assertEquals(TlsFailure.UNTRUSTED, TlsFailure.codeOf(handshake(CertPathValidatorException("no anchor"))))
    }

    @Test
    fun `a certificate for another name is its own case`() {
        assertEquals(TlsFailure.WRONG_HOST, TlsFailure.codeOf(SSLPeerUnverifiedException("Hostname not verified")))
    }

    @Test
    fun `an expired certificate is not one to install`() {
        assertNull(TlsFailure.codeOf(handshake(CertificateException(CertificateExpiredException("expired")))))
    }

    @Test
    fun `other failures are left alone`() {
        assertNull(TlsFailure.codeOf(IOException("timeout")))
        assertNull(TlsFailure.codeOf(SSLHandshakeException("protocol version")))
    }
}
