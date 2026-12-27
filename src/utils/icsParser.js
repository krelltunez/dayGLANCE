// ICS/CalDAV parsing and expansion utilities.
//
// Extracted from App.jsx (see "App.jsx — Ongoing Decomposition" in CLAUDE.md).
// Everything here is pure data transformation with no React or UI dependency:
// parseICS turns a raw ICS feed into a flat list of occurrence objects (with
// RRULE expansion, EXDATE handling, and VEVENT RECURRENCE-ID overrides),
// parseDatetime converts ICS date/datetime strings to local Date objects, and
// expandMultiDayEvent/filterByDateWindow shape occurrences into dayGLANCE
// task objects.

import { dateToString } from './taskUtils.js';
import { PRIMARY_FEED_ID } from './icsFeedSync.js';
import { DAY_INDEX, dayOfMonth, monthOccurrences } from './rruleDates.js';

// ── Time zone handling ────────────────────────────────────────────────────────
// Outlook (and other Exchange-backed feeds) export event times as local wall
// clock in a named zone: DTSTART;TZID=Eastern Standard Time:20260721T090000.
// The TZID is usually a WINDOWS zone name, not IANA, so we map the Windows
// names to IANA (CLDR windowsZones primary mappings) and convert the wall time
// to the viewer's local time via Intl. Unknown TZIDs fall back to the old
// behavior (treat as local time) rather than dropping the event.

const WINDOWS_TZ_MAP = {
  'Dateline Standard Time': 'Etc/GMT+12', 'UTC-11': 'Etc/GMT+11',
  'Aleutian Standard Time': 'America/Adak', 'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Marquesas Standard Time': 'Pacific/Marquesas', 'Alaskan Standard Time': 'America/Anchorage',
  'UTC-09': 'Etc/GMT+9', 'Pacific Standard Time (Mexico)': 'America/Tijuana',
  'UTC-08': 'Etc/GMT+8', 'Pacific Standard Time': 'America/Los_Angeles',
  'US Mountain Standard Time': 'America/Phoenix',
  'Mountain Standard Time (Mexico)': 'America/Mazatlan',
  'Mountain Standard Time': 'America/Denver', 'Yukon Standard Time': 'America/Whitehorse',
  'Central America Standard Time': 'America/Guatemala', 'Central Standard Time': 'America/Chicago',
  'Easter Island Standard Time': 'Pacific/Easter',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Canada Central Standard Time': 'America/Regina', 'SA Pacific Standard Time': 'America/Bogota',
  'Eastern Standard Time (Mexico)': 'America/Cancun', 'Eastern Standard Time': 'America/New_York',
  'Haiti Standard Time': 'America/Port-au-Prince', 'Cuba Standard Time': 'America/Havana',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Turks And Caicos Standard Time': 'America/Grand_Turk',
  'Paraguay Standard Time': 'America/Asuncion', 'Atlantic Standard Time': 'America/Halifax',
  'Venezuela Standard Time': 'America/Caracas',
  'Central Brazilian Standard Time': 'America/Cuiaba', 'SA Western Standard Time': 'America/La_Paz',
  'Pacific SA Standard Time': 'America/Santiago', 'Newfoundland Standard Time': 'America/St_Johns',
  'Tocantins Standard Time': 'America/Araguaina', 'E. South America Standard Time': 'America/Sao_Paulo',
  'SA Eastern Standard Time': 'America/Cayenne', 'Argentina Standard Time': 'America/Buenos_Aires',
  'Greenland Standard Time': 'America/Godthab', 'Montevideo Standard Time': 'America/Montevideo',
  'Magallanes Standard Time': 'America/Punta_Arenas', 'Saint Pierre Standard Time': 'America/Miquelon',
  'Bahia Standard Time': 'America/Bahia', 'UTC-02': 'Etc/GMT+2',
  'Azores Standard Time': 'Atlantic/Azores', 'Cape Verde Standard Time': 'Atlantic/Cape_Verde',
  'UTC': 'Etc/UTC', 'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik', 'Sao Tome Standard Time': 'Africa/Sao_Tome',
  'Morocco Standard Time': 'Africa/Casablanca', 'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest', 'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'W. Central Africa Standard Time': 'Africa/Lagos', 'Jordan Standard Time': 'Asia/Amman',
  'GTB Standard Time': 'Europe/Bucharest', 'Middle East Standard Time': 'Asia/Beirut',
  'Egypt Standard Time': 'Africa/Cairo', 'E. Europe Standard Time': 'Europe/Chisinau',
  'Syria Standard Time': 'Asia/Damascus', 'West Bank Standard Time': 'Asia/Hebron',
  'South Africa Standard Time': 'Africa/Johannesburg', 'FLE Standard Time': 'Europe/Kiev',
  'Israel Standard Time': 'Asia/Jerusalem', 'South Sudan Standard Time': 'Africa/Juba',
  'Kaliningrad Standard Time': 'Europe/Kaliningrad', 'Sudan Standard Time': 'Africa/Khartoum',
  'Libya Standard Time': 'Africa/Tripoli', 'Namibia Standard Time': 'Africa/Windhoek',
  'Arabic Standard Time': 'Asia/Baghdad', 'Turkey Standard Time': 'Europe/Istanbul',
  'Arab Standard Time': 'Asia/Riyadh', 'Belarus Standard Time': 'Europe/Minsk',
  'Russian Standard Time': 'Europe/Moscow', 'E. Africa Standard Time': 'Africa/Nairobi',
  'Iran Standard Time': 'Asia/Tehran', 'Arabian Standard Time': 'Asia/Dubai',
  'Astrakhan Standard Time': 'Europe/Astrakhan', 'Azerbaijan Standard Time': 'Asia/Baku',
  'Russia Time Zone 3': 'Europe/Samara', 'Mauritius Standard Time': 'Indian/Mauritius',
  'Saratov Standard Time': 'Europe/Saratov', 'Georgian Standard Time': 'Asia/Tbilisi',
  'Volgograd Standard Time': 'Europe/Volgograd', 'Caucasus Standard Time': 'Asia/Yerevan',
  'Afghanistan Standard Time': 'Asia/Kabul', 'West Asia Standard Time': 'Asia/Tashkent',
  'Ekaterinburg Standard Time': 'Asia/Yekaterinburg', 'Pakistan Standard Time': 'Asia/Karachi',
  'Qyzylorda Standard Time': 'Asia/Qyzylorda', 'India Standard Time': 'Asia/Calcutta',
  'Sri Lanka Standard Time': 'Asia/Colombo', 'Nepal Standard Time': 'Asia/Katmandu',
  'Central Asia Standard Time': 'Asia/Almaty', 'Bangladesh Standard Time': 'Asia/Dhaka',
  'Omsk Standard Time': 'Asia/Omsk', 'Myanmar Standard Time': 'Asia/Rangoon',
  'SE Asia Standard Time': 'Asia/Bangkok', 'Altai Standard Time': 'Asia/Barnaul',
  'W. Mongolia Standard Time': 'Asia/Hovd', 'North Asia Standard Time': 'Asia/Krasnoyarsk',
  'N. Central Asia Standard Time': 'Asia/Novosibirsk', 'Tomsk Standard Time': 'Asia/Tomsk',
  'China Standard Time': 'Asia/Shanghai', 'North Asia East Standard Time': 'Asia/Irkutsk',
  'Singapore Standard Time': 'Asia/Singapore', 'W. Australia Standard Time': 'Australia/Perth',
  'Taipei Standard Time': 'Asia/Taipei', 'Ulaanbaatar Standard Time': 'Asia/Ulaanbaatar',
  'Aus Central W. Standard Time': 'Australia/Eucla', 'Transbaikal Standard Time': 'Asia/Chita',
  'Tokyo Standard Time': 'Asia/Tokyo', 'North Korea Standard Time': 'Asia/Pyongyang',
  'Korea Standard Time': 'Asia/Seoul', 'Yakutsk Standard Time': 'Asia/Yakutsk',
  'Cen. Australia Standard Time': 'Australia/Adelaide',
  'AUS Central Standard Time': 'Australia/Darwin',
  'E. Australia Standard Time': 'Australia/Brisbane', 'AUS Eastern Standard Time': 'Australia/Sydney',
  'West Pacific Standard Time': 'Pacific/Port_Moresby', 'Tasmania Standard Time': 'Australia/Hobart',
  'Vladivostok Standard Time': 'Asia/Vladivostok', 'Lord Howe Standard Time': 'Australia/Lord_Howe',
  'Bougainville Standard Time': 'Pacific/Bougainville',
  'Russia Time Zone 10': 'Asia/Srednekolymsk', 'Magadan Standard Time': 'Asia/Magadan',
  'Norfolk Standard Time': 'Pacific/Norfolk', 'Sakhalin Standard Time': 'Asia/Sakhalin',
  'Central Pacific Standard Time': 'Pacific/Guadalcanal', 'Russia Time Zone 11': 'Asia/Kamchatka',
  'New Zealand Standard Time': 'Pacific/Auckland', 'UTC+12': 'Etc/GMT-12',
  'Fiji Standard Time': 'Pacific/Fiji', 'Chatham Islands Standard Time': 'Pacific/Chatham',
  'UTC+13': 'Etc/GMT-13', 'Tonga Standard Time': 'Pacific/Tongatapu',
  'Samoa Standard Time': 'Pacific/Apia', 'Line Islands Standard Time': 'Pacific/Kiritimati',
};

/** Extracts the TZID parameter from an ICS property line, unquoted, or null. */
const extractTzid = (line) => {
  const m = line.match(/;TZID=("([^"]+)"|[^;:]+)/);
  if (!m) return null;
  return (m[2] ?? m[1]).trim();
};

/**
 * True when a property line carries the VALUE=DATE parameter, i.e. an all-day
 * marker. Parses the parameter list rather than substring-matching the raw
 * line: a plain `includes('VALUE=DATE')` also matches VALUE=DATE-TIME, which
 * means the exact OPPOSITE and turned every explicitly-timed event from such
 * feeds into an all-day one (2026-09-20). Parameter names and the VALUE enum
 * are case-insensitive per RFC 5545.
 */
const hasDateValueParam = (line) => {
  const colonIdx = line.indexOf(':');
  if (colonIdx === -1) return false;
  return line
    .substring(0, colonIdx)
    .split(';')
    .slice(1)
    .some((param) => param.trim().toUpperCase() === 'VALUE=DATE');
};

/**
 * Resolves an ICS TZID to a usable IANA zone: Windows names via the CLDR map,
 * IANA names pass through (validated against Intl). Returns null when the
 * zone can't be resolved — callers then fall back to local-time parsing.
 */
const resolveTzid = (tzid) => {
  if (!tzid) return null;
  const zone = WINDOWS_TZ_MAP[tzid] || tzid;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
};

/** Offset of `zone` from UTC in minutes at the given UTC instant. */
const tzOffsetMinutes = (zone, utcMs) => {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs)).forEach(p => { if (p.type !== 'literal') parts[p.type] = p.value; });
  const asUTC = Date.UTC(
    +parts.year, +parts.month - 1, +parts.day,
    parts.hour === '24' ? 0 : +parts.hour, +parts.minute, +parts.second,
  );
  return (asUTC - utcMs) / 60000;
};

/**
 * Converts wall-clock components in an IANA zone to a local Date. Two-pass
 * offset lookup so instants near DST transitions resolve correctly.
 */
const zonedWallTimeToDate = (year, month, day, hour, minute, zone) => {
  const utcGuess = Date.UTC(year, month, day, hour, minute);
  const offset1 = tzOffsetMinutes(zone, utcGuess);
  let utc = utcGuess - offset1 * 60000;
  const offset2 = tzOffsetMinutes(zone, utc);
  if (offset2 !== offset1) utc = utcGuess - offset2 * 60000;
  return new Date(utc);
};

export const parseICS = (icsContent) => {
  // Unfold iCal line continuations (RFC 5545: lines starting with space/tab are continuations)
  const rawLines = icsContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const lines = [];
  for (const raw of rawLines) {
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && lines.length > 0) {
      lines[lines.length - 1] += raw.substring(1);
    } else {
      lines.push(raw.trim());
    }
  }
  const events = [];
  const undatedTodos = []; // open VTODOs with neither DTSTART nor DUE
  const overrides = []; // VEVENT RECURRENCE-ID single-instance exceptions (moved/cancelled)
  let currentEvent = null;
  let currentType = null; // 'event' or 'todo'

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line === 'BEGIN:VEVENT') {
      currentEvent = {};
      currentType = 'event';
    } else if (line === 'BEGIN:VTODO') {
      currentEvent = {};
      currentType = 'todo';
    } else if ((line === 'END:VEVENT' || line === 'END:VTODO') && currentEvent) {
      // For VTODOs, use DUE as dtstart if no DTSTART present
      if (currentType === 'todo' && !currentEvent.dtstart && currentEvent.due) {
        currentEvent.dtstart = currentEvent.due;
        currentEvent.isAllDay = currentEvent.dueIsAllDay;
        if (currentEvent.dueTzid) currentEvent.dtstartTzid = currentEvent.dueTzid;
      }
      // RECURRENCE-ID overrides modify (move/cancel) a single occurrence of a
      // recurring series. For VTODOs we keep the long-standing behaviour of
      // dropping them — an occurrence ticked here is held in completedTaskUids.
      // For VEVENTs we must NOT drop them blindly: moving or cancelling one
      // instance does not add an EXDATE to the master, so ignoring the override
      // leaves a phantom occurrence at the original slot. Collect VEVENT overrides
      // so expansion can suppress the master occurrence and re-place (or cancel) it.
      const isCancelled = currentType === 'event' && currentEvent.status === 'CANCELLED';
      if (currentType === 'event' && currentEvent.isRecurrenceOverride && currentEvent.recurrenceId && currentEvent.uid) {
        overrides.push(currentEvent);
      } else if (currentEvent.summary && currentEvent.dtstart && !currentEvent.isRecurrenceOverride && !isCancelled) {
        events.push(currentEvent);
      } else if (currentType === 'todo' && !currentEvent.dtstart && currentEvent.uid && currentEvent.summary
        && !currentEvent.isRecurrenceOverride && currentEvent.status !== 'CANCELLED' && !isDoneOnServer(currentEvent)) {
        undatedTodos.push({
          uid: currentEvent.uid, title: currentEvent.summary,
          ...(currentEvent.description ? { notes: currentEvent.description } : {}),
        });
      }
      currentEvent = null;
      currentType = null;
    } else if (currentEvent) {
      if (line.startsWith('SUMMARY')) {
        // Extract value after colon, handling parameters like SUMMARY;LANGUAGE=en:Text
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          // Unescape ICS escape sequences: \, -> , and \; -> ; and \\ -> \ and \n -> newline
          currentEvent.summary = line.substring(colonIdx + 1)
            .replace(/\\,/g, ',')
            .replace(/\\;/g, ';')
            .replace(/\\n/gi, '\n')
            .replace(/\\\\/g, '\\');
        }
      } else if (line.startsWith('DTSTART')) {
        // Detect all-day events (VALUE=DATE or 8-character date)
        if (hasDateValueParam(line) || line.split(':')[1]?.length === 8) {
          currentEvent.isAllDay = true;
        }
        const dateStr = line.split(':')[1];
        currentEvent.dtstart = dateStr;
        const tzid = extractTzid(line);
        if (tzid) currentEvent.dtstartTzid = tzid;
      } else if (line.startsWith('DTEND')) {
        const dateStr = line.split(':')[1];
        currentEvent.dtend = dateStr;
        const tzid = extractTzid(line);
        if (tzid) currentEvent.dtendTzid = tzid;
      } else if (line.startsWith('DURATION:')) {
        // RFC 5545 allows DURATION in place of DTEND; some CalDAV servers
        // emit it for recurring events. Kept as minutes and used wherever
        // DTEND is absent (2026-09-08).
        const mins = parseIcsDuration(line.substring(9));
        if (mins !== null) currentEvent.durationMinutes = mins;
      } else if (line.startsWith('DUE')) {
        // Handle VTODO due dates
        if (hasDateValueParam(line) || line.split(':')[1]?.length === 8) {
          currentEvent.dueIsAllDay = true;
        }
        const dateStr = line.split(':')[1];
        currentEvent.due = dateStr;
        const tzid = extractTzid(line);
        if (tzid) currentEvent.dueTzid = tzid;
      } else if (line.startsWith('UID')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          currentEvent.uid = line.substring(colonIdx + 1);
        }
      } else if (line.startsWith('DESCRIPTION')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          currentEvent.description = line.substring(colonIdx + 1)
            .replace(/\\,/g, ',')
            .replace(/\\;/g, ';')
            .replace(/\\n/gi, '\n')
            .replace(/\\\\/g, '\\');
        }
      } else if (line.startsWith('RECURRENCE-ID')) {
        currentEvent.isRecurrenceOverride = true;
        // Capture the value (the original occurrence this override replaces),
        // handling parameters like RECURRENCE-ID;TZID=...:20260101T090000.
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) currentEvent.recurrenceId = line.substring(colonIdx + 1).trim();
      } else if (line.startsWith('STATUS')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) currentEvent.status = line.substring(colonIdx + 1).trim().toUpperCase();
      } else if (/^COMPLETED[:;]/.test(line)) {
        currentEvent.hasCompletedDate = true;
      } else if (line.startsWith('RRULE:')) {
        currentEvent.rrule = line.substring(6);
      } else if (line.startsWith('EXDATE')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          if (!currentEvent.exdates) currentEvent.exdates = [];
          const values = line.substring(colonIdx + 1).split(',');
          values.forEach(v => currentEvent.exdates.push(v.trim().substring(0, 8)));
        }
      }
    }
  }

  // Expand events with RRULE into individual occurrences
  const dayMap = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
  const fmt = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const curYear = new Date().getFullYear();
  const expandedEvents = [];

  // Index VEVENT RECURRENCE-ID overrides by their series UID. Each override
  // suppresses the master's generated occurrence at the original slot (an
  // implicit EXDATE) and — unless STATUS:CANCELLED — is re-emitted at its new
  // DTSTART. Matching is date-level to mirror the EXDATE handling below.
  const overrideDatesByUid = {};
  const overrideEventsByUid = {};
  for (const ov of overrides) {
    if (!overrideDatesByUid[ov.uid]) overrideDatesByUid[ov.uid] = [];
    overrideDatesByUid[ov.uid].push(ov.recurrenceId.substring(0, 8));
    if (ov.status !== 'CANCELLED' && ov.summary && ov.dtstart) {
      if (!overrideEventsByUid[ov.uid]) overrideEventsByUid[ov.uid] = [];
      overrideEventsByUid[ov.uid].push(ov);
    }
  }

  for (const event of events) {
    if (!event.rrule) {
      expandedEvents.push(event);
      continue;
    }

    // Fold this series' RECURRENCE-ID override dates into its EXDATE set so the
    // master never emits a phantom occurrence at a moved or cancelled slot.
    if (event.uid && overrideDatesByUid[event.uid]) {
      event.exdates = [...(event.exdates || []), ...overrideDatesByUid[event.uid]];
    }

    const rule = {};
    event.rrule.split(';').forEach(part => {
      const eq = part.indexOf('=');
      if (eq !== -1) rule[part.substring(0, eq).trim().toUpperCase()] = part.substring(eq + 1).trim().toUpperCase();
    });

    // Common setup for all frequencies
    const dtstr = event.dtstart;
    const sYear = parseInt(dtstr.substring(0, 4));
    const sMonth = parseInt(dtstr.substring(4, 6)) - 1;
    const sDay = parseInt(dtstr.substring(6, 8));
    const interval = parseInt(rule.INTERVAL || '1');
    const count = rule.COUNT ? parseInt(rule.COUNT) : null;
    const untilDate = rule.UNTIL ? new Date(
      parseInt(rule.UNTIL.substring(0, 4)),
      parseInt(rule.UNTIL.substring(4, 6)) - 1,
      parseInt(rule.UNTIL.substring(6, 8))
    ) : null;

    // Duration in days for all-day events
    let durDays = 1;
    if (!event.dtend && event.isAllDay && event.durationMinutes) {
      durDays = Math.max(1, Math.round(event.durationMinutes / 1440));
    }
    if (event.dtend && event.isAllDay) {
      const s = new Date(sYear, sMonth, sDay);
      const e = new Date(parseInt(event.dtend.substring(0, 4)), parseInt(event.dtend.substring(4, 6)) - 1, parseInt(event.dtend.substring(6, 8)));
      durDays = Math.max(1, Math.round((e - s) / 86400000));
    }

    // Timed series: each occurrence keeps the master's wall-clock END TIME
    // and shifts the end DATE by the master's own start-to-end day span (0
    // for a same-day event, 1 for one that crosses midnight). Copying the
    // master's DTEND verbatim put every later occurrence's end before its
    // start, so the negative duration fell back to 60 minutes (field report,
    // 2026-09-08: every recurring CalDAV event showed an hour).
    let endDayDelta = 0;
    if (event.dtend && !event.isAllDay && event.dtend.length >= 8) {
      const e = new Date(parseInt(event.dtend.substring(0, 4)), parseInt(event.dtend.substring(4, 6)) - 1, parseInt(event.dtend.substring(6, 8)));
      endDayDelta = Math.round((e - new Date(sYear, sMonth, sDay)) / 86400000);
    }

    const eventStart = new Date(sYear, sMonth, sDay);
    const now = new Date();
    // Expansion window for non-yearly: 1 year back to 1 year ahead
    const windowStart = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
    const windowEnd = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate());

    const isExcluded = (d) => {
      const s = fmt(d);
      return event.exdates && event.exdates.includes(s);
    };

    const pushOcc = (occDate) => {
      const occStr = fmt(occDate);
      const newDtstart = event.isAllDay ? occStr : occStr + 'T' + dtstr.substring(9);
      let newDtend = event.dtend;
      if (event.dtend && event.isAllDay) {
        const endD = new Date(occDate);
        endD.setDate(endD.getDate() + durDays);
        newDtend = fmt(endD);
      } else if (event.dtend) {
        const endD = new Date(occDate);
        endD.setDate(endD.getDate() + endDayDelta);
        newDtend = event.dtend.length > 8 ? fmt(endD) + event.dtend.substring(8) : fmt(endD);
      }
      expandedEvents.push({ ...event, dtstart: newDtstart, dtend: newDtend, rrule: undefined, isRecurringSeries: true });
    };

    // RFC 5545: COUNT counts the occurrences the rule generates, BEFORE
    // EXDATE (and the RECURRENCE-ID overrides folded into it) removes any, so
    // an excluded date still uses one up. A date the rule names but the
    // calendar does not have (the 31st of a 30-day month) is not generated
    // at all (rruleDates.js). `take` applies UNTIL, COUNT and the exclusions
    // in that order and says whether the series has ended.
    let generated = 0;
    const take = (occDate) => {
      if (untilDate && occDate > untilDate) return false;
      if (count && generated >= count) return false;
      generated++;
      if (!isExcluded(occDate) && occDate >= windowStart) pushOcc(occDate);
      return true;
    };

    if (rule.FREQ === 'YEARLY') {
      // In each year the interval reaches, the rule's dates in its months
      // (BYMONTH, else the series' own month): BYDAY or BYMONTHDAY within
      // that month, else the series' own day, so February 29 occurs only in
      // leap years.
      const months = rule.BYMONTH
        ? rule.BYMONTH.split(',').map(m => parseInt(m) - 1).filter(m => m >= 0 && m <= 11).sort((a, b) => a - b)
        : [sMonth];
      const maxYear = untilDate ? Math.min(untilDate.getFullYear(), curYear + 3) : curYear + 3;
      let ended = false;
      for (let year = sYear; !ended && year <= maxYear; year += interval) {
        for (const month of months) {
          const dates = rule.BYDAY || rule.BYMONTHDAY
            ? monthOccurrences(year, month, { byDay: rule.BYDAY, byMonthDay: rule.BYMONTHDAY, defaultDay: sDay })
            : [dayOfMonth(year, month, sDay)].filter(Boolean);
          for (const occDate of dates) {
            if (occDate < eventStart) continue;
            if (!take(occDate)) { ended = true; break; }
          }
          if (ended) break;
        }
      }
    } else if (rule.FREQ === 'MONTHLY') {
      // Every date the rule names in each month the interval reaches: nth
      // weekdays ('-1FR'), every listed weekday ('TU,TH'), or the listed days
      // of the month, else the series' own day.
      let ended = false;
      for (let month = new Date(sYear, sMonth, 1); !ended && month <= windowEnd;
        month = new Date(month.getFullYear(), month.getMonth() + interval, 1)) {
        const dates = monthOccurrences(month.getFullYear(), month.getMonth(),
          { byDay: rule.BYDAY, byMonthDay: rule.BYMONTHDAY, defaultDay: sDay });
        for (const occDate of dates) {
          if (occDate < eventStart) continue;
          if (occDate > windowEnd || !take(occDate)) { ended = true; break; }
        }
      }
    } else if (rule.FREQ === 'WEEKLY') {
      // Weeks start on WKST (RFC 5545's default is Monday), which decides
      // which weeks an INTERVAL above 1 keeps. Within a week, days in order.
      const wkst = DAY_INDEX[rule.WKST] ?? 1;
      const offsets = [...new Set((rule.BYDAY
        ? rule.BYDAY.split(',').map(d => dayMap[d.trim()]).filter(d => d !== undefined)
        : [eventStart.getDay()]).map(day => (day - wkst + 7) % 7))].sort((a, b) => a - b);
      const weekStart = new Date(eventStart);
      weekStart.setDate(weekStart.getDate() - ((eventStart.getDay() - wkst + 7) % 7));
      let ended = false;
      while (!ended && weekStart <= windowEnd) {
        for (const offset of offsets) {
          const d = new Date(weekStart);
          d.setDate(d.getDate() + offset);
          if (d < eventStart) continue;
          if (d > windowEnd || !take(d)) { ended = true; break; }
        }
        weekStart.setDate(weekStart.getDate() + 7 * interval);
      }
    } else if (rule.FREQ === 'DAILY') {
      let d = new Date(eventStart);
      // Skip ahead efficiently when no COUNT limit
      if (!count && d < windowStart) {
        const intervalsToSkip = Math.floor((windowStart - d) / (86400000 * interval));
        d.setDate(d.getDate() + intervalsToSkip * interval);
      }
      while (d <= windowEnd && take(d)) d.setDate(d.getDate() + interval);
    } else {
      // Unsupported frequency — keep the original event
      expandedEvents.push(event);
    }
  }

  // Append the moved/modified single instances at their new DTSTART. Cancelled
  // overrides were excluded above and intentionally produce no event.
  for (const uid of Object.keys(overrideEventsByUid)) {
    for (const ov of overrideEventsByUid[uid]) {
      expandedEvents.push({ ...ov, rrule: undefined });
    }
  }

  // Surface the set of master UIDs present in the raw feed (pre-expansion) so
  // callers can detect deleted recurring series. A live series can expand to zero
  // in-window occurrences, so its UID would be missing from expandedEvents — but
  // it is still here, in `events`, which is the authoritative "exists on server"
  // signal. Non-enumerable so it doesn't disturb callers that iterate the array.
  Object.defineProperty(expandedEvents, 'masterUids', {
    value: new Set(events.map(e => e.uid).filter(Boolean).map(String)),
    enumerable: false,
  });
  // The open to-dos with no date have no place among the occurrences: apart,
  // for the Inbox's own list of them (hooks/useUndatedTasks.js).
  Object.defineProperty(expandedEvents, 'undatedTodos', { value: undatedTodos, enumerable: false });
  return expandedEvents;
};

/**
 * An RFC 5545 DURATION ("P1DT2H30M", "PT45M", "P2W") in minutes, or null when
 * unreadable or negative. Seconds round to the nearest minute.
 */
export const parseIcsDuration = (spec) => {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(spec || '').trim());
  if (!m) return null;
  const [, w, d, h, min, s] = m.map((x) => (x === undefined ? 0 : parseInt(x, 10)));
  const total = w * 7 * 1440 + d * 1440 + h * 60 + min + Math.round(s / 60);
  return total > 0 ? total : null;
};

export const parseDatetime = (dtstr, tzid = null) => {
  if (dtstr.length === 8) {
    return new Date(
      parseInt(dtstr.substr(0, 4)),
      parseInt(dtstr.substr(4, 2)) - 1,
      parseInt(dtstr.substr(6, 2))
    );
  } else if (dtstr.length >= 15) {
    // Z suffix means UTC — use Date.UTC so the browser converts to local time.
    // Without this, Google Calendar events (which are exported in UTC) display
    // at the UTC hour rather than the user's local hour.
    if (dtstr.endsWith('Z')) {
      return new Date(Date.UTC(
        parseInt(dtstr.substr(0, 4)),
        parseInt(dtstr.substr(4, 2)) - 1,
        parseInt(dtstr.substr(6, 2)),
        parseInt(dtstr.substr(9, 2)),
        parseInt(dtstr.substr(11, 2))
      ));
    }
    // TZID-qualified wall time (the Outlook case): convert from the named zone
    // to the viewer's local time. Unresolvable TZIDs fall through to the old
    // treat-as-local behavior.
    const zone = tzid ? resolveTzid(tzid) : null;
    if (zone) {
      try {
        return zonedWallTimeToDate(
          parseInt(dtstr.substr(0, 4)),
          parseInt(dtstr.substr(4, 2)) - 1,
          parseInt(dtstr.substr(6, 2)),
          parseInt(dtstr.substr(9, 2)),
          parseInt(dtstr.substr(11, 2)),
          zone,
        );
      } catch { /* fall through to local parsing */ }
    }
    return new Date(
      parseInt(dtstr.substr(0, 4)),
      parseInt(dtstr.substr(4, 2)) - 1,
      parseInt(dtstr.substr(6, 2)),
      parseInt(dtstr.substr(9, 2)),
      parseInt(dtstr.substr(11, 2))
    );
  }
  return new Date();
};

// Filter imported tasks to a date window: keep events from (today - retentionDays) onward.
// retentionDays=0 means keep all events (no filtering).
export const filterByDateWindow = (importedTasks, retentionDays) => {
  if (!retentionDays || retentionDays <= 0) return importedTasks;
  const today = new Date();
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - retentionDays);
  const cutoffStr = dateToString(cutoff);
  return importedTasks.filter(t => t.date >= cutoffStr);
};

// Whether the server says a to-do is done (#2661): completed in another app.
// STATUS decides; a to-do without one is done if it carries a COMPLETED date,
// since a client may write either alone.
const isDoneOnServer = (event) => event.status === 'COMPLETED' || (!event.status && !!event.hasCompletedDate);

// Helper to expand multi-day events into separate tasks for each day
export const expandMultiDayEvent = (event, options = {}) => {
  const { asTaskCalendar = false, freshCompletedUids = new Set(), color: customColor, importSource = 'sync', feedId } = options;
  const startDate = parseDatetime(event.dtstart, event.dtstartTzid);
  const endDate = event.dtend
    ? parseDatetime(event.dtend, event.dtendTzid || event.dtstartTzid)
    : new Date(startDate.getTime() + (event.durationMinutes || 60) * 60 * 1000);
  const duration = Math.round((endDate - startDate) / (1000 * 60));

  const isAllDay = event.isAllDay ||
    (startDate.getHours() === 0 && startDate.getMinutes() === 0 && duration >= 1440);

  // Calculate number of days this event spans
  const startDateOnly = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const endDateOnly = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  // For all-day events, DTEND is exclusive (event on Jan 1-3 has DTEND of Jan 4)
  const dayCount = isAllDay
    ? Math.max(1, Math.round((endDateOnly - startDateOnly) / (1000 * 60 * 60 * 24)))
    : 1;

  const tasks = [];
  for (let i = 0; i < dayCount; i++) {
    const taskDate = new Date(startDateOnly);
    taskDate.setDate(taskDate.getDate() + i);

    const baseId = event.uid || `imported-${Date.now()}-${Math.random()}`;
    const dateStr = dateToString(taskDate);
    // Non-primary feeds prefix the task id with the feed id so the same event
    // UID appearing in two subscribed calendars can't collide. The primary feed
    // keeps the legacy unprefixed format.
    const idPrefix = feedId && feedId !== PRIMARY_FEED_ID ? `${feedId}:` : '';
    const taskId = dayCount > 1 ? `${idPrefix}${baseId}-${dateStr}-day${i + 1}` : `${idPrefix}${baseId}-${dateStr}`;

    // Add day indicator for multi-day events
    const titleSuffix = dayCount > 1 ? ` (Day ${i + 1}/${dayCount})` : '';

    tasks.push({
      id: taskId,
      icalUid: event.uid,
      title: event.summary + titleSuffix,
      startTime: `${startDate.getHours().toString().padStart(2, '0')}:${startDate.getMinutes().toString().padStart(2, '0')}`,
      duration: isAllDay ? 60 : (asTaskCalendar ? 15 : (duration > 0 ? duration : 60)),
      date: dateToString(taskDate),
      color: asTaskCalendar ? 'task-calendar' : (customColor || 'bg-gray-600'),
      // Done on the server, or ticked here: without a CalDAV Base URL a tick
      // never reaches the server, so it cannot be the only source.
      completed: asTaskCalendar ? isDoneOnServer(event) || freshCompletedUids.has(event.uid + '::' + dateToString(taskDate)) : false,
      imported: true,
      isTaskCalendar: asTaskCalendar,
      isAllDay: isAllDay,
      isRecurringSeries: !!event.isRecurringSeries,
      importSource: importSource,
      ...(feedId ? { feedId } : {}),
      ...(event.description ? { notes: event.description } : {})
    });
  }

  return tasks;
};
