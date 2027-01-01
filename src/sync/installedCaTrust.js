// "Trust certificates installed on this phone" (#2695), Android only.
//
// The shell trusts a certificate authority the user installed only for hosts on
// the LAN (LanHostPolicy.kt). A self-hosted server under a name of its own
// (vault.home.arpa, a private domain) is not recognisable as one, so the user
// says so here, per host. The shell keeps the answer (InstalledCaHosts.kt): sync,
// the live stream and the launcher's background refresh all read it there, and a
// backup never carries it to another phone. Nothing here turns a check off.
import { isNativeAndroid } from '../native.js';
import { isLocalOrLanHost } from './vaultUrlPolicy.js';

// iOS's bridge is a Proxy on which every method "exists", hence isNativeAndroid.
const bridgeWithTrust = () => {
  if (!isNativeAndroid()) return null;
  const bridge = window.DayGlanceNative;
  return typeof bridge?.setInstalledCaTrusted === 'function' ? bridge : null;
};

/**
 * The host the switch would be about, or null when there is nothing to switch:
 * another platform, an older shell, no https URL, or a LAN host, which trusts
 * installed certificates already.
 */
export function installedCaHost(rawUrl) {
  if (!bridgeWithTrust()) return null;
  let url;
  try { url = new URL((rawUrl || '').trim()); } catch { return null; }
  if (url.protocol !== 'https:' || isLocalOrLanHost(url.hostname)) return null;
  return url.hostname;
}

export function isInstalledCaTrusted(rawUrl) {
  try { return bridgeWithTrust()?.isInstalledCaTrusted((rawUrl || '').trim()) === true; } catch { return false; }
}

/** Takes effect at the next request. Returns what is stored afterwards. */
export function setInstalledCaTrusted(rawUrl, trusted) {
  try { bridgeWithTrust()?.setInstalledCaTrusted((rawUrl || '').trim(), !!trusted); } catch { /* read back below */ }
  return isInstalledCaTrusted(rawUrl);
}

/** Forgets every host but the saved sync servers', so a server no longer used keeps no trust. */
export function keepInstalledCaTrust(rawUrls) {
  try { bridgeWithTrust()?.keepInstalledCaTrust?.(JSON.stringify(rawUrls.filter(Boolean))); } catch { /* kept until next time */ }
}
