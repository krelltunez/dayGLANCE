// Recognises a calendar address that can only hold events, so Settings can
// warn when one is pasted into the Task Calendar field (#2607). That field
// turns every item into a 15-minute task to check off; an event feed there
// shows a work schedule as a column of 15-minute blocks with no end times.
//
// Only providers whose published iCal feeds carry events and never tasks are
// named here. A CalDAV collection (Nextcloud, Baikal, Fastmail) can hold
// VTODOs, so it is never flagged.

const PROVIDERS = [
  // Settings → [calendar] → "Secret address in iCal format" / "Public address".
  { name: 'Google Calendar', test: (host, path) => host === 'calendar.google.com' && path.startsWith('/calendar/ical/') },
  // Outlook "Publish calendar" ICS links.
  { name: 'Outlook', test: (host, path) => /^outlook\.(office365|office|live)\.com$/.test(host) && path.includes('/owa/calendar/') },
  // iCloud "Public Calendar" links (p01-caldav.icloud.com/published/...).
  { name: 'iCloud', test: (host, path) => /(^|\.)icloud\.com$/.test(host) && path.includes('/published/') },
];

/**
 * The provider's name when `url` is an event-only calendar feed, else null.
 * Accepts webcal:// as the field does (it rewrites it to https://).
 *
 * @param {string} url
 * @returns {string|null}
 */
export function eventCalendarProvider(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  let parsed;
  try {
    parsed = new URL(url.trim().replace(/^webcal:\/\//i, 'https://'));
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname;
  return PROVIDERS.find((p) => p.test(host, path))?.name ?? null;
}
