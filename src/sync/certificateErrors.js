// What to tell the user about a server certificate the Android shell refused
// (#2695). The shell names the failure by type (TlsFailure.kt); Java's own words
// for it, "Trust anchor for certification path not found.", say nothing about
// what to do. Every surface that shows a transport error (the two Test
// Connections, both tiers' sync errors) shows the bridge result's `error`, so the
// text is put there, once, in native.js.
import i18n from 'i18next';

/** @returns {string|null} the i18n key for a certificate failure, or null. */
export function certificateErrorKey(result) {
  if (result?.errorCode === 'CERT_WRONG_HOST') return 'sync.certificate.wrongHost';
  if (result?.errorCode !== 'CERT_UNTRUSTED') return null;
  // `installedCas`: this request already accepted the phone's installed
  // certificates, so what is missing is the certificate, not the switch.
  return result.installedCas ? 'sync.certificate.notInstalled' : 'sync.certificate.untrusted';
}

/** The bridge result with a certificate failure said in the user's words. */
export function withCertificateError(result) {
  const key = certificateErrorKey(result);
  if (!key || !i18n.isInitialized) return result;
  return { ...result, error: i18n.t(key, { setting: i18n.t('sync.certificate.trustInstalled') }) };
}
