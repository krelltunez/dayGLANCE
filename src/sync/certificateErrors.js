// What to tell the user about a server certificate the Android shell refused
// (#2695). The shell names the failure by type (TlsFailure.kt); Java's own words
// for it, "Trust anchor for certification path not found.", say nothing about
// what to do. Every surface that shows a transport error (the two Test
// Connections, both tiers' sync errors) is handed the bridge result's `error`, so
// the text is put there, once, in native.js. The engines wrap it in their own
// words and give it the code for a network error; certificateTextIn finds it again.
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
  return { ...result, error: certificateText(key) };
}

const certificateText = (key) => i18n.t(key, { setting: i18n.t('sync.certificate.trustInstalled') });

/**
 * The certificate text inside an engine's message ("Download failed: 0 …"), by
 * itself, or null. Shown in place of "Check your connection", which is not wrong
 * with a certificate the phone refused, only no help.
 */
export function certificateTextIn(message) {
  if (!message || !i18n.isInitialized) return null;
  return ['wrongHost', 'notInstalled', 'untrusted']
    .map((k) => certificateText(`sync.certificate.${k}`))
    .find((text) => message.includes(text)) ?? null;
}
