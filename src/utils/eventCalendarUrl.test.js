import { describe, expect, it } from 'vitest';
import { eventCalendarProvider } from './eventCalendarUrl.js';

describe('eventCalendarProvider', () => {
  it('names a Google Calendar secret or public iCal address (#2607)', () => {
    expect(eventCalendarProvider('https://calendar.google.com/calendar/ical/me%40example.com/private-abc123/basic.ics')).toBe('Google Calendar');
    expect(eventCalendarProvider('https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics')).toBe('Google Calendar');
    expect(eventCalendarProvider('webcal://calendar.google.com/calendar/ical/x/private-y/basic.ics')).toBe('Google Calendar');
    expect(eventCalendarProvider('  https://CALENDAR.GOOGLE.COM/calendar/ical/x/basic.ics  ')).toBe('Google Calendar');
  });

  it('names Outlook and iCloud published calendars', () => {
    expect(eventCalendarProvider('https://outlook.office365.com/owa/calendar/abc@example.com/def/calendar.ics')).toBe('Outlook');
    expect(eventCalendarProvider('https://outlook.live.com/owa/calendar/00000000-0000/abc/cid-1/calendar.ics')).toBe('Outlook');
    expect(eventCalendarProvider('webcal://p52-caldav.icloud.com/published/2/MTIzNDU2Nzg5')).toBe('iCloud');
  });

  it('leaves a CalDAV task list alone, since it can hold tasks', () => {
    expect(eventCalendarProvider('https://nextcloud.example.com/remote.php/dav/calendars/user/tasks/?export')).toBeNull();
    expect(eventCalendarProvider('https://caldav.fastmail.com/dav/calendars/user/me@example.com/tasks/')).toBeNull();
    expect(eventCalendarProvider('https://calendar.google.com/calendar/u/0/r')).toBeNull();
    expect(eventCalendarProvider('https://p52-caldav.icloud.com/123/calendars/home/')).toBeNull();
  });

  it('is null for an empty or unparseable value', () => {
    expect(eventCalendarProvider('')).toBeNull();
    expect(eventCalendarProvider('   ')).toBeNull();
    expect(eventCalendarProvider(undefined)).toBeNull();
    expect(eventCalendarProvider('calendar.google.com/calendar/ical/x')).toBeNull();
  });
});
