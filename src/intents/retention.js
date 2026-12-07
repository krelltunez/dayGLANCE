/**
 * How long intents stay deliverable. @glance-apps/intents defines it once for
 * the family (INTENT_RETENTION_MS, 30 days), and protocol feature negotiation
 * (capabilities.js) relies on it: a sender counts only devices that announced
 * within half of it, which is safe only while every intent is kept at least
 * that long. So a configured retention (the settings' "event retention" days,
 * the vault config's ttlMs) may lengthen it, never shorten it.
 */
import { INTENT_RETENTION_MS } from '@glance-apps/intents';

export { INTENT_RETENTION_MS };

export const ONE_DAY_MS = 24 * 60 * 60 * 1000;
export const MIN_RETENTION_DAYS = INTENT_RETENTION_MS / ONE_DAY_MS;

/** A retention in ms, at least INTENT_RETENTION_MS. */
export function intentRetentionMs(ms) {
  return Number.isFinite(ms) && ms > INTENT_RETENTION_MS ? ms : INTENT_RETENTION_MS;
}

/** From a days setting (gcRetentionDays), at least INTENT_RETENTION_MS. */
export function intentRetentionMsFromDays(days) {
  const n = Number(days);
  return intentRetentionMs(Number.isFinite(n) ? n * ONE_DAY_MS : NaN);
}
