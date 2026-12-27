import { describe, it, expect } from 'vitest';
import { parseICS, parseDatetime, filterByDateWindow, expandMultiDayEvent, parseIcsDuration } from './icsParser.js';
import { dateToString } from './taskUtils.js';

const wrap = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR`;

const vevent = (fields) => `BEGIN:VEVENT\r\n${fields.join('\r\n')}\r\nEND:VEVENT`;

describe('parseICS', () => {
  it('parses a basic timed VEVENT', () => {
    const events = parseICS(wrap(vevent([
      'UID:ev-1',
      'SUMMARY:Dentist',
      'DTSTART:20260721T090000',
      'DTEND:20260721T100000',
    ])));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ uid: 'ev-1', summary: 'Dentist', dtstart: '20260721T090000' });
    expect(events[0].isAllDay).toBeUndefined();
  });

  it('unfolds RFC 5545 line continuations and unescapes text', () => {
    const events = parseICS(wrap(vevent([
      'UID:ev-2',
      'SUMMARY:Part one\r\n  and part two\\, with comma\\; and semi\\nnewline',
      'DTSTART;VALUE=DATE:20260721',
    ])));
    expect(events[0].summary).toBe('Part one and part two, with comma; and semi\nnewline');
    expect(events[0].isAllDay).toBe(true);
  });

  it('uses DUE as dtstart for VTODOs without DTSTART', () => {
    const events = parseICS(wrap(
      'BEGIN:VTODO\r\nUID:todo-1\r\nSUMMARY:Pay rent\r\nDUE;VALUE=DATE:20260801\r\nEND:VTODO'
    ));
    expect(events).toHaveLength(1);
    expect(events[0].dtstart).toBe('20260801');
    expect(events[0].isAllDay).toBe(true);
  });

  it('drops cancelled events', () => {
    const events = parseICS(wrap(vevent([
      'UID:ev-3',
      'SUMMARY:Cancelled thing',
      'DTSTART:20260721T090000',
      'STATUS:CANCELLED',
    ])));
    expect(events).toHaveLength(0);
  });

  it('expands a weekly RRULE and honors EXDATE', () => {
    // Weekly on Mondays starting a recent Monday, excluding one occurrence.
    const events = parseICS(wrap(vevent([
      'UID:weekly-1',
      'SUMMARY:Standup',
      'DTSTART:20260706T093000', // a Monday
      'DTEND:20260706T100000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4',
      'EXDATE:20260713T093000',
    ])));
    const starts = events.map(e => e.dtstart);
    expect(starts).toContain('20260706T093000');
    expect(starts).toContain('20260720T093000');
    expect(starts).not.toContain('20260713T093000');
    // RFC 5545: COUNT counts generated occurrences before EXDATE removes
    // any, so COUNT=4 with one excluded is three, as the server shows.
    expect(events).toHaveLength(3);
    expect(starts).not.toContain('20260803T093000');
    expect(events.every(e => e.isRecurringSeries)).toBe(true);
  });

  it('suppresses the master slot for a RECURRENCE-ID override and re-emits it at the new time', () => {
    const events = parseICS(wrap([
      vevent([
        'UID:series-1',
        'SUMMARY:Weekly sync',
        'DTSTART:20260706T140000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3',
      ]),
      vevent([
        'UID:series-1',
        'SUMMARY:Weekly sync (moved)',
        'RECURRENCE-ID:20260713T140000',
        'DTSTART:20260714T150000', // moved to Tuesday
      ]),
    ].join('\r\n')));
    const starts = events.map(e => e.dtstart);
    expect(starts).not.toContain('20260713T140000'); // original slot suppressed
    expect(starts).toContain('20260714T150000');     // override re-emitted
    expect(starts).toContain('20260706T140000');
    expect(starts).toContain('20260720T140000');
    // The moved slot still counts toward COUNT=3: no fourth Monday.
    expect(starts).not.toContain('20260727T140000');
    expect(events).toHaveLength(3);
  });

  it('drops a cancelled RECURRENCE-ID override without re-emitting it', () => {
    const events = parseICS(wrap([
      vevent([
        'UID:series-2',
        'SUMMARY:Weekly sync',
        'DTSTART:20260706T140000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3',
      ]),
      vevent([
        'UID:series-2',
        'SUMMARY:Weekly sync',
        'RECURRENCE-ID:20260713T140000',
        'DTSTART:20260713T140000',
        'STATUS:CANCELLED',
      ]),
    ].join('\r\n')));
    const starts = events.map(e => e.dtstart);
    expect(starts).not.toContain('20260713T140000');
    // The cancelled slot still counts toward COUNT=3 (RFC 5545), so the
    // master emits 0706 and 0720 only, and the cancelled override adds nothing.
    expect(starts).toEqual(['20260706T140000', '20260720T140000']);
  });

  it('exposes masterUids including series that expand to zero occurrences', () => {
    const events = parseICS(wrap([
      vevent([
        'UID:old-series',
        'SUMMARY:Long past',
        'DTSTART:20200101T090000',
        'RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20200301T000000', // entirely outside the window
      ]),
      vevent(['UID:plain', 'SUMMARY:Plain', 'DTSTART:20260722T090000']),
    ].join('\r\n')));
    expect(events.masterUids.has('old-series')).toBe(true);
    expect(events.masterUids.has('plain')).toBe(true);
    // masterUids must not appear during iteration/serialization
    expect(Object.keys(events)).not.toContain('masterUids');
  });
});

describe('VALUE=DATE-TIME is not all-day (issue #1747)', () => {
  it('keeps an explicitly-timed event timed, with its real duration', () => {
    const events = parseICS(wrap(vevent([
      'UID:usos-1',
      'SUMMARY:Algebra',
      'DTSTART;VALUE=DATE-TIME:20261002T141500',
      'DTEND;VALUE=DATE-TIME:20261002T160000',
    ])));
    expect(events[0].isAllDay).toBeUndefined();
    const task = expandMultiDayEvent(events[0])[0];
    expect(task.isAllDay).toBe(false);
    expect(task.startTime).toBe('14:15');
    // The all-day branch hardcodes duration to 60; the real span is 105.
    expect(task.duration).toBe(105);
  });

  it('still treats VALUE=DATE as all-day', () => {
    const events = parseICS(wrap(vevent([
      'UID:allday-1',
      'SUMMARY:Public holiday',
      'DTSTART;VALUE=DATE:20261002',
    ])));
    expect(events[0].isAllDay).toBe(true);
  });

  it('matches the VALUE parameter case-insensitively, per RFC 5545', () => {
    // Belt and braces: a lowercase VALUE=DATE is independently rescued by the
    // 8-character-value fallback, so this direction locks in tolerance rather
    // than fixing an observable bug. The date-time direction below is the one
    // that would otherwise depend on the parameter comparison alone.
    const lower = parseICS(wrap(vevent(['UID:lc', 'SUMMARY:Holiday', 'DTSTART;value=date:20261002'])));
    expect(lower[0].isAllDay).toBe(true);
    const lowerTimed = parseICS(wrap(vevent([
      'UID:lc2', 'SUMMARY:Class', 'DTSTART;value=date-time:20261002T141500',
    ])));
    expect(lowerTimed[0].isAllDay).toBeUndefined();
  });

  it('is not fooled by VALUE=DATE-TIME alongside other parameters', () => {
    const events = parseICS(wrap(vevent([
      'UID:tz-1',
      'SUMMARY:Lecture',
      'DTSTART;VALUE=DATE-TIME;TZID=Europe/Warsaw:20261002T141500',
      'DTEND;VALUE=DATE-TIME;TZID=Europe/Warsaw:20261002T160000',
    ])));
    expect(events[0].isAllDay).toBeUndefined();
    expect(events[0].dtstartTzid).toBe('Europe/Warsaw');
  });

  it('keeps every occurrence of an explicitly-timed series timed', () => {
    // The misclassification compounded here: the all-day branch of the
    // recurrence expansion writes a bare 8-character date per occurrence,
    // which then re-trips the 8-character check on re-parse.
    const events = parseICS(wrap(vevent([
      'UID:usos-weekly',
      'SUMMARY:Seminar',
      'DTSTART;VALUE=DATE-TIME:20261005T141500',
      'DTEND;VALUE=DATE-TIME:20261005T160000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3',
    ])));
    expect(events).toHaveLength(3);
    const tasks = events.map(e => expandMultiDayEvent(e)[0]);
    expect(tasks.map(t => t.startTime)).toEqual(['14:15', '14:15', '14:15']);
    expect(tasks.map(t => t.duration)).toEqual([105, 105, 105]);
    expect(tasks.every(t => t.isAllDay === false)).toBe(true);
  });

  it('treats a VTODO DUE of VALUE=DATE-TIME as timed', () => {
    const events = parseICS(wrap(
      'BEGIN:VTODO\r\nUID:todo-dt\r\nSUMMARY:Submit report\r\nDUE;VALUE=DATE-TIME:20261002T141500\r\nEND:VTODO'
    ));
    expect(events[0].dueIsAllDay).toBeUndefined();
    expect(events[0].isAllDay).toBeUndefined();
    expect(events[0].dtstart).toBe('20261002T141500');
  });
});

describe('recurring event duration (field report, 2026-09-08)', () => {
  const durations = (ics) => parseICS(ics).map(e => expandMultiDayEvent(e)[0]).map(t => ({ date: t.date, startTime: t.startTime, duration: t.duration }));

  it('every occurrence of a timed series keeps the series duration, not just the first', () => {
    const out = durations(wrap(vevent([
      'UID:weekly-30',
      'SUMMARY:Check-in',
      'DTSTART:20260706T093000',
      'DTEND:20260706T100000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3',
    ])));
    expect(out.map(o => o.duration)).toEqual([30, 30, 30]);
    expect(out.map(o => o.startTime)).toEqual(['09:30', '09:30', '09:30']);
  });

  it('a series that crosses midnight ends on the next day for every occurrence', () => {
    const events = parseICS(wrap(vevent([
      'UID:overnight',
      'SUMMARY:Night shift',
      'DTSTART:20260706T220000',
      'DTEND:20260707T010000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2',
    ])));
    expect(events.map(e => e.dtend)).toEqual(['20260707T010000', '20260714T010000']);
    expect(events.map(e => expandMultiDayEvent(e)[0].duration)).toEqual([180, 180]);
  });

  it('a UTC-stamped series keeps the Z on each occurrence end', () => {
    const events = parseICS(wrap(vevent([
      'UID:utc-weekly',
      'SUMMARY:Sync',
      'DTSTART:20260706T140000Z',
      'DTEND:20260706T141500Z',
      'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2',
    ])));
    expect(events[1].dtend).toBe('20260713T141500Z');
    expect(events.map(e => expandMultiDayEvent(e)[0].duration)).toEqual([15, 15]);
  });

  it('DURATION stands in for a missing DTEND, on a single event and on every occurrence of a series', () => {
    const single = durations(wrap(vevent(['UID:d1', 'SUMMARY:Quick', 'DTSTART:20260706T093000', 'DURATION:PT45M'])));
    expect(single[0].duration).toBe(45);
    const series = durations(wrap(vevent([
      'UID:d2', 'SUMMARY:Series', 'DTSTART:20260706T093000', 'DURATION:PT1H30M', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3',
    ])));
    expect(series.map(o => o.duration)).toEqual([90, 90, 90]);
  });

  it('parseIcsDuration reads the RFC 5545 forms and rejects the rest', () => {
    expect(parseIcsDuration('PT30M')).toBe(30);
    expect(parseIcsDuration('PT1H30M')).toBe(90);
    expect(parseIcsDuration('P1DT2H')).toBe(1560);
    expect(parseIcsDuration('P2W')).toBe(20160);
    expect(parseIcsDuration('PT90S')).toBe(2);
    expect(parseIcsDuration('-PT15M')).toBeNull();
    expect(parseIcsDuration('PT0M')).toBeNull();
    expect(parseIcsDuration('soon')).toBeNull();
  });
});

describe('parseDatetime', () => {
  it('parses date-only strings as local midnight', () => {
    const d = parseDatetime('20260721');
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 6, 21, 0]);
  });

  it('parses local datetime strings as local time', () => {
    const d = parseDatetime('20260721T093000');
    expect([d.getHours(), d.getMinutes()]).toEqual([9, 30]);
  });

  it('converts Z-suffixed (UTC) datetimes to local time', () => {
    const d = parseDatetime('20260721T120000Z');
    expect(d.getTime()).toBe(Date.UTC(2026, 6, 21, 12, 0));
  });
});

describe('filterByDateWindow', () => {
  const mkTask = (daysAgo) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return { date: dateToString(d) };
  };

  it('keeps everything when retentionDays is 0 or unset', () => {
    const tasks = [mkTask(400), mkTask(0)];
    expect(filterByDateWindow(tasks, 0)).toHaveLength(2);
    expect(filterByDateWindow(tasks, undefined)).toHaveLength(2);
  });

  it('drops tasks older than the retention window', () => {
    const tasks = [mkTask(30), mkTask(5), mkTask(0)];
    const kept = filterByDateWindow(tasks, 7);
    expect(kept).toHaveLength(2);
  });
});

describe('expandMultiDayEvent', () => {
  it('produces a single task for a timed event with real duration', () => {
    const tasks = expandMultiDayEvent({
      uid: 'ev-1', summary: 'Meeting',
      dtstart: '20260721T090000', dtend: '20260721T103000',
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      title: 'Meeting', startTime: '09:00', duration: 90,
      date: '2026-07-21', imported: true, isAllDay: false,
    });
  });

  it('splits an all-day multi-day event into one task per day with exclusive DTEND', () => {
    const tasks = expandMultiDayEvent({
      uid: 'trip', summary: 'Trip',
      dtstart: '20260721', dtend: '20260724', isAllDay: true,
    });
    expect(tasks).toHaveLength(3);
    expect(tasks.map(t => t.date)).toEqual(['2026-07-21', '2026-07-22', '2026-07-23']);
    expect(tasks[0].title).toBe('Trip (Day 1/3)');
    expect(tasks[2].id).toBe('trip-2026-07-23-day3');
  });

  it('marks task-calendar items complete from freshCompletedUids', () => {
    const tasks = expandMultiDayEvent(
      { uid: 'todo-1', summary: 'Chore', dtstart: '20260721' },
      { asTaskCalendar: true, freshCompletedUids: new Set(['todo-1::2026-07-21']) }
    );
    expect(tasks[0]).toMatchObject({ completed: true, isTaskCalendar: true, color: 'task-calendar', duration: 15 });
  });

  // #2661: a task ticked in another app stayed open here.
  it.each([
    ['STATUS:COMPLETED', ['STATUS:COMPLETED', 'COMPLETED:20260720T101500Z', 'PERCENT-COMPLETE:100'], true],
    ['a COMPLETED date and no STATUS', ['COMPLETED:20260720T101500Z'], true],
    ['reopened, an old COMPLETED date left behind', ['COMPLETED:20260720T101500Z', 'STATUS:NEEDS-ACTION'], false],
    ['STATUS:IN-PROCESS', ['STATUS:IN-PROCESS'], false],
    ['neither', [], false],
  ])('a to-do with %s', (_, props, completed) => {
    const ics = ['BEGIN:VCALENDAR', 'BEGIN:VTODO', 'UID:todo-1', 'SUMMARY:Chore', 'DUE:20260721T090000', ...props, 'END:VTODO', 'END:VCALENDAR'].join('\r\n');
    const [event] = parseICS(ics);
    expect(expandMultiDayEvent(event, { asTaskCalendar: true })[0].completed).toBe(completed);
    expect(expandMultiDayEvent(event, { asTaskCalendar: true, freshCompletedUids: new Set(['todo-1::2026-07-21']) })[0].completed).toBe(true);
    expect(expandMultiDayEvent(event)[0].completed).toBe(false);
  });

  it('keeps the open to-dos with no date apart from the occurrences', () => {
    const todo = (...props) => ['BEGIN:VTODO', ...props, 'END:VTODO'];
    const events = parseICS(['BEGIN:VCALENDAR',
      ...todo('UID:open', 'SUMMARY:Fix the shed\\, soon', 'DESCRIPTION:Hinges\\nPaint'),
      ...todo('UID:done', 'SUMMARY:Done', 'STATUS:COMPLETED'),
      ...todo('UID:off', 'SUMMARY:Called off', 'STATUS:CANCELLED'),
      ...todo('UID:dated', 'SUMMARY:Dated', 'DUE:20260721'),
      ...todo('SUMMARY:No uid'),
      'END:VCALENDAR'].join('\r\n'));
    expect(events.map((e) => e.uid)).toEqual(['dated']);
    expect(events.undatedTodos).toEqual([{ uid: 'open', title: 'Fix the shed, soon', notes: 'Hinges\nPaint' }]);
    // A task whose date was taken off is gone from the timeline's feed.
    expect(events.masterUids.has('open')).toBe(false);
  });

  it('stamps feedId and keeps legacy unprefixed ids for the primary feed', () => {
    const tasks = expandMultiDayEvent(
      { uid: 'ev-1', summary: 'Meeting', dtstart: '20260721T090000', dtend: '20260721T100000' },
      { feedId: 'primary' }
    );
    expect(tasks[0].feedId).toBe('primary');
    expect(tasks[0].id).toBe('ev-1-2026-07-21');
  });

  it('prefixes ids with the feed id for non-primary feeds so cross-feed UIDs cannot collide', () => {
    const tasks = expandMultiDayEvent(
      { uid: 'ev-1', summary: 'Meeting', dtstart: '20260721T090000', dtend: '20260721T100000' },
      { feedId: 'feed-abc' }
    );
    expect(tasks[0].feedId).toBe('feed-abc');
    expect(tasks[0].id).toBe('feed-abc:ev-1-2026-07-21');
  });

  it('omits feedId entirely when none is given', () => {
    const tasks = expandMultiDayEvent({ uid: 'ev-1', summary: 'M', dtstart: '20260721T090000' });
    expect('feedId' in tasks[0]).toBe(false);
  });
});

describe('TZID time zone handling', () => {
  it('converts IANA TZID wall times to the correct instant (DST-aware)', () => {
    // July: America/New_York is UTC-4 → 09:00 EDT = 13:00 UTC
    expect(parseDatetime('20260721T090000', 'America/New_York').getTime())
      .toBe(Date.UTC(2026, 6, 21, 13, 0));
    // January: UTC-5 → 09:00 EST = 14:00 UTC
    expect(parseDatetime('20260121T090000', 'America/New_York').getTime())
      .toBe(Date.UTC(2026, 0, 21, 14, 0));
  });

  it('maps Windows time zone names (the Outlook case)', () => {
    expect(parseDatetime('20260721T090000', 'Eastern Standard Time').getTime())
      .toBe(Date.UTC(2026, 6, 21, 13, 0));
    expect(parseDatetime('20260721T090000', 'W. Europe Standard Time').getTime())
      .toBe(Date.UTC(2026, 6, 21, 7, 0)); // Berlin CEST = UTC+2
  });

  it('falls back to local parsing for unknown TZIDs', () => {
    const withBadTz = parseDatetime('20260721T090000', 'Customized Time Zone 1');
    const local = parseDatetime('20260721T090000');
    expect(withBadTz.getTime()).toBe(local.getTime());
  });

  it('parseICS captures TZID params, including quoted values', () => {
    const events = parseICS(wrap([
      vevent([
        'UID:tz-1',
        'SUMMARY:Outlook meeting',
        'DTSTART;TZID=Eastern Standard Time:20260721T090000',
        'DTEND;TZID=Eastern Standard Time:20260721T100000',
      ]),
      vevent([
        'UID:tz-2',
        'SUMMARY:Quoted zone',
        'DTSTART;TZID="America/Denver":20260721T090000',
      ]),
    ].join('\r\n')));
    expect(events[0].dtstartTzid).toBe('Eastern Standard Time');
    expect(events[0].dtendTzid).toBe('Eastern Standard Time');
    expect(events[1].dtstartTzid).toBe('America/Denver');
  });

  it('expandMultiDayEvent converts TZID events into correct local start times', () => {
    // 09:00 New York = 13:00 UTC; the produced task's startTime must be the
    // viewer-local rendering of that instant, whatever zone the test runs in.
    const [task] = expandMultiDayEvent({
      uid: 'tz-3', summary: 'Cross-zone',
      dtstart: '20260721T090000', dtend: '20260721T100000',
      dtstartTzid: 'Eastern Standard Time', dtendTzid: 'Eastern Standard Time',
    });
    const instant = new Date(Date.UTC(2026, 6, 21, 13, 0));
    const hh = String(instant.getHours()).padStart(2, '0');
    const mm = String(instant.getMinutes()).padStart(2, '0');
    expect(task.startTime).toBe(`${hh}:${mm}`);
    expect(task.duration).toBe(60);
    expect(task.date).toBe(dateToString(instant));
  });

  it('carries TZIDs through RRULE expansion', () => {
    const events = parseICS(wrap(vevent([
      'UID:tz-weekly',
      'SUMMARY:Weekly cross-zone',
      'DTSTART;TZID=Eastern Standard Time:20260706T140000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3',
    ])));
    expect(events.length).toBe(3);
    expect(events.every(e => e.dtstartTzid === 'Eastern Standard Time')).toBe(true);
  });
});
