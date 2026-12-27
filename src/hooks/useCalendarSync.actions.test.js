import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/cloudSyncProviders.js', () => ({ webdavFetch: vi.fn() }));
vi.mock('../utils/nativeCalendar.js', () => ({ hasNativeCalendar: vi.fn(() => false) }));
vi.mock('../native.js', () => ({ isNativeApp: vi.fn(() => false), nativeHttpRequest: vi.fn() }));
vi.mock('../utils/icsFeedSync.js', async (original) => ({ ...await original(), fetchIcsFeed: vi.fn() }));

const { useCalendarSyncActions } = await import('./useCalendarSync.js');
const { webdavFetch } = await import('../utils/cloudSyncProviders.js');
const { hasNativeCalendar } = await import('../utils/nativeCalendar.js');
const { fetchIcsFeed, PRIMARY_FEED_ID } = await import('../utils/icsFeedSync.js');

const response = (status, body = '', etag = null) => ({ ok: status >= 200 && status < 300, status, text: async () => body, headers: { get: (h) => (h === 'etag' ? etag : null) } });
const VTODO = ['BEGIN:VCALENDAR', 'BEGIN:VTODO', 'UID:a@b', 'STATUS:NEEDS-ACTION', 'END:VTODO', 'END:VCALENDAR', ''].join('\r\n');
const event = (uid, summary, day = '20261026') => ['BEGIN:VEVENT', `UID:${uid}`, `SUMMARY:${summary}`, `DTSTART:${day}T090000Z`, `DTEND:${day}T100000Z`, 'END:VEVENT'];
const calendar = (...events) => ['BEGIN:VCALENDAR', ...events.flat(), 'END:VCALENDAR', ''].join('\r\n');

let tasks, deps, store;
function useActions(over = {}) {
  deps = {
    setTasks: vi.fn(update => { tasks = update(tasks); }),
    syncUrl: 'https://cal.example/primary.ics', setSyncUrl: vi.fn(),
    primaryCalendarMeta: { name: 'Work', color: 'bg-blue-500', enabled: true },
    calendarUrlAuth: { username: '', password: '' },
    icsCalendars: [], setIcsCalendars: vi.fn(),
    syncRetentionDays: 0, multiUserEnabled: false,
    taskCalendarUrl: '', setTaskCalendarUrl: vi.fn(),
    taskCalendarAuth: { username: 'zoë', appPassword: 'pw', caldavBaseUrl: 'https://dav.example/tasks//' },
    setSyncNotification: vi.fn(),
    ...over,
  };
  return useCalendarSyncActions(deps);
}

beforeEach(() => {
  tasks = [];
  store = {};
  vi.stubGlobal('localStorage', {
    getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; },
  });
  vi.stubGlobal('window', {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(webdavFetch).mockReset();
  vi.mocked(fetchIcsFeed).mockReset();
  vi.mocked(hasNativeCalendar).mockReturnValue(false);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('syncTaskCompletionToCalDAV', () => {
  it('does nothing without the CalDAV base URL and credentials', async () => {
    await useActions({ taskCalendarAuth: { username: 'u', appPassword: '', caldavBaseUrl: 'https://dav.example' } })
      .syncTaskCompletionToCalDAV('a@b', true);
    expect(webdavFetch).not.toHaveBeenCalled();
  });

  it('GETs the resource, rewrites it, and PUTs it back under the normalised ETag', async () => {
    vi.mocked(webdavFetch).mockResolvedValueOnce(response(200, VTODO, 'W/"abc-gzip"')).mockResolvedValueOnce(response(204));
    await useActions().syncTaskCompletionToCalDAV('a b@c', true);
    const auth = { 'X-WebDAV-Auth': `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode('zoë:pw')))}` };
    expect(webdavFetch).toHaveBeenNthCalledWith(1, 'GET', 'https://dav.example/tasks/a%20b@c.ics', auth);
    const [method, url, headers, body, extra] = vi.mocked(webdavFetch).mock.calls[1];
    expect([method, url, headers]).toEqual(['PUT', 'https://dav.example/tasks/a%20b@c.ics', auth]);
    expect(extra).toEqual({ 'Content-Type': 'text/calendar; charset=utf-8', 'If-Match': '"abc"' });
    expect(body).toMatch(/STATUS:COMPLETED/);
    expect(deps.setSyncNotification).not.toHaveBeenCalled();
  });

  it('sends no If-Match when the server gives no ETag', async () => {
    vi.mocked(webdavFetch).mockResolvedValueOnce(response(200, VTODO)).mockResolvedValueOnce(response(204));
    await useActions().syncTaskCompletionToCalDAV('a@b', false);
    expect(vi.mocked(webdavFetch).mock.calls[1][4]).toEqual({ 'Content-Type': 'text/calendar; charset=utf-8' });
  });

  it.each([
    ['the GET fails', () => vi.mocked(webdavFetch).mockResolvedValueOnce(response(404)), /HTTP 404/, 1],
    ['the PUT fails', () => vi.mocked(webdavFetch).mockResolvedValueOnce(response(200, VTODO)).mockResolvedValueOnce(response(412)), /HTTP 412/, 2],
    ['the request throws', () => vi.mocked(webdavFetch).mockRejectedValueOnce(new Error('offline')), /offline/, 1],
  ])('says so when %s', async (_, arrange, message, calls) => {
    arrange();
    await useActions().syncTaskCompletionToCalDAV('a@b', true);
    expect(webdavFetch).toHaveBeenCalledTimes(calls);
    expect(deps.setSyncNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', title: 'CalDAV Sync', message: expect.stringMatching(message) }));
  });
});

describe('syncWithCalendar', () => {
  const extra = { id: 'cal-2', name: 'Home', url: ' https://cal.example/home.ics ', color: 'bg-green-500', enabled: true };
  const old = (feedId, title) => ({ id: `${feedId}-${title}`, title, imported: true, feedId, date: '2026-10-20' });

  it('leaves events to the native calendar where there is one', async () => {
    vi.mocked(hasNativeCalendar).mockReturnValue(true);
    expect(await useActions().syncWithCalendar()).toEqual({ success: false, error: 'no-url' });
    expect(deps.setTasks).not.toHaveBeenCalled();
  });

  it('drops leftover feed events when no feed is active', async () => {
    tasks = [old(PRIMARY_FEED_ID, 'stale'), { id: 'mine', title: 'Mine' }];
    expect(await useActions({ syncUrl: '' }).syncWithCalendar()).toEqual({ success: false, error: 'no-url' });
    expect(tasks.map(t => t.id)).toEqual(['mine']);
  });

  it('keeps the previous events of a feed that failed, and replaces the rest', async () => {
    tasks = [old(PRIMARY_FEED_ID, 'old-work'), old('cal-2', 'old-home'), { id: 'mine', title: 'Mine' }];
    vi.mocked(fetchIcsFeed).mockImplementation(async (url) => {
      if (url.includes('home')) throw new Error('boom');
      return { icsContent: calendar(event('w1', 'Standup')), effectiveUrl: url };
    });
    const result = await useActions({ icsCalendars: [extra] }).syncWithCalendar();
    expect(vi.mocked(fetchIcsFeed).mock.calls.map(call => call[0])).toEqual(['https://cal.example/primary.ics', 'https://cal.example/home.ics']);
    expect(result).toMatchObject({ success: true, count: 1, urlUpdated: false, failedFeeds: ['Home'] });
    expect(tasks.map(t => t.title)).toEqual(['old-home', 'Mine', 'Standup']);
    expect(tasks.at(-1)).toMatchObject({ feedId: PRIMARY_FEED_ID, color: 'bg-blue-500' });
  });

  it('touches nothing when every feed fails', async () => {
    tasks = [old(PRIMARY_FEED_ID, 'old-work')];
    vi.mocked(fetchIcsFeed).mockRejectedValue(new Error('not-ical'));
    expect(await useActions().syncWithCalendar()).toEqual({ success: false, error: 'not-ical', failedFeeds: ['Work'] });
    expect(deps.setTasks).not.toHaveBeenCalled();
  });

  it('remembers a corrected feed URL', async () => {
    vi.mocked(fetchIcsFeed).mockImplementation(async (url) => ({ icsContent: calendar(event('w1', 'Standup')), effectiveUrl: `${url}?export` }));
    const result = await useActions({ icsCalendars: [extra] }).syncWithCalendar();
    expect(result.urlUpdated).toBe(true);
    expect(deps.setSyncUrl).toHaveBeenCalledWith('https://cal.example/primary.ics?export');
    expect(store['day-planner-sync-url']).toBe('https://cal.example/primary.ics?export');
    const update = vi.mocked(deps.setIcsCalendars).mock.calls[0][0];
    expect(update([extra])).toEqual([{ ...extra, url: 'https://cal.example/home.ics?export' }]);
  });
});

describe('syncTaskCalendar', () => {
  const url = 'https://dav.example/tasks.ics';

  it('needs a task calendar URL', async () => {
    expect(await useActions().syncTaskCalendar()).toEqual({ success: false, error: 'no-url' });
  });

  it('replaces the synced task-calendar items, keeps file imports, and tombstones what vanished', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => calendar(event('t1', 'Write report')), headers: { get: () => null } })));
    tasks = [
      { id: 'gone', title: 'Gone', isTaskCalendar: true, date: '2026-10-20' },
      { id: 'filed', title: 'Filed', isTaskCalendar: true, importSource: 'file' },
      { id: 'mine', title: 'Mine' },
    ];
    store['day-planner-tasks'] = JSON.stringify(tasks);
    const result = await useActions({ taskCalendarUrl: url }).syncTaskCalendar();
    expect(fetch).toHaveBeenCalledWith(`/api/calendar-proxy/?url=${encodeURIComponent(url)}`, { headers: { 'X-Calendar-Auth': `Basic ${btoa('zoÃ«:pw')}` } });
    expect(result).toEqual({ success: true, count: 1, urlUpdated: false });
    expect(tasks.map(t => t.title)).toEqual(['Filed', 'Mine', 'Write report']);
    expect(Object.keys(JSON.parse(store['day-planner-deleted-task-ids']))).toEqual(['gone']);
  });

  it('shows a task completed in another app as done, and open again once it is reopened there (#2661)', async () => {
    const todo = (status) => calendar(['BEGIN:VTODO', 'UID:t1', 'SUMMARY:Buy milk', 'DUE:20261026T090000', `STATUS:${status}`, 'END:VTODO']);
    let status = 'NEEDS-ACTION';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => todo(status), headers: { get: () => null } })));
    const { syncTaskCalendar } = useActions({ taskCalendarUrl: url });
    for (const [next, completed] of [['NEEDS-ACTION', false], ['COMPLETED', true], ['NEEDS-ACTION', false]]) {
      status = next;
      await syncTaskCalendar();
      expect(tasks).toHaveLength(1);
      expect(tasks[0]).toMatchObject({ id: 't1-2026-10-26', completed });
    }
  });

  it('reports a failed fetch without touching the tasks', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, text: async () => '', headers: { get: () => null } })));
    expect(await useActions({ taskCalendarUrl: url }).syncTaskCalendar()).toEqual({ success: false, error: 'task-calendar' });
    expect(deps.setTasks).not.toHaveBeenCalled();
  });
});

describe('tasks with no date (#2661)', () => {
  const url = 'https://dav.example/tasks.ics';
  const todo = (uid) => ['BEGIN:VTODO', `UID:${uid}`, `SUMMARY:${uid}`, 'END:VTODO'];
  let uids, marks;
  const undated = (over = {}) => ({
    undatedPendingRef: { current: new Set() }, receiveUndatedTasks: vi.fn(), clearUndatedTasks: vi.fn(),
    markUndatedTask: vi.fn((uid, completed) => marks.push([uid, completed])),
    setCompletedTaskUids: vi.fn((update) => { uids = update(uids); }), ...over,
  });
  const readOnly = { username: '', appPassword: '', caldavBaseUrl: '' };
  beforeEach(() => { uids = new Set(); marks = []; });

  it('a sync hands them over with the URL, and puts none of them on the calendar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => calendar(todo('a'), todo('b'), event('e', 'Dated')), headers: { get: () => null } })));
    store['day-planner-task-completed-uids'] = JSON.stringify(['b::undated']);
    await useActions({ taskCalendarUrl: url, ...undated() }).syncTaskCalendar();
    expect(deps.receiveUndatedTasks).toHaveBeenCalledWith(url, [{ uid: 'a', title: 'a' }]);
    expect(tasks.map((t) => t.title)).toEqual(['Dated']);
  });

  it('a page that is not a calendar leaves the list alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => '<html>Sign in</html>', headers: { get: () => null } })));
    await useActions({ taskCalendarUrl: `${url}?export`, ...undated() }).syncTaskCalendar();
    expect(deps.receiveUndatedTasks).not.toHaveBeenCalled();
  });

  it('a tick is written to the server, and held nowhere else', async () => {
    vi.mocked(webdavFetch).mockResolvedValueOnce(response(200, VTODO)).mockResolvedValueOnce(response(204));
    await useActions(undated()).toggleUndatedTask({ uid: 'a@b' });
    expect(vi.mocked(webdavFetch).mock.calls[1][3]).toMatch(/STATUS:COMPLETED/);
    expect(marks).toEqual([['a@b', true]]);
    expect([...uids]).toEqual([]);
    expect(deps.undatedPendingRef.current.size).toBe(0);
  });

  it('a tick the server refused is taken back; a second press meanwhile does nothing', async () => {
    let answer;
    vi.mocked(webdavFetch).mockReturnValueOnce(new Promise((r) => { answer = r; }));
    const { toggleUndatedTask } = useActions(undated());
    const first = toggleUndatedTask({ uid: 'a@b' });
    await toggleUndatedTask({ uid: 'a@b', completed: true });
    expect(marks).toEqual([['a@b', true]]);
    answer(response(404));
    await first;
    expect(marks).toEqual([['a@b', true], ['a@b', false]]);
    expect(deps.setSyncNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  });

  it('with no way to write it, a tick is held here until it is taken back', async () => {
    const { toggleUndatedTask } = useActions({ taskCalendarAuth: readOnly, ...undated() });
    await toggleUndatedTask({ uid: 'a' });
    expect([...uids]).toEqual(['a::undated']);
    await toggleUndatedTask({ uid: 'a', completed: true });
    expect([...uids]).toEqual([]);
    expect(webdavFetch).not.toHaveBeenCalled();
  });

  it('clearing the URL clears them', () => {
    useActions({ tasks: [], ...undated() }).removeTaskCalendarItems();
    expect(deps.clearUndatedTasks).toHaveBeenCalled();
  });
});

describe('removeTaskCalendarItems (#2607: clearing the Task Calendar URL)', () => {
  const feedTask = (id) => ({ id, title: id, duration: 15, isTaskCalendar: true, imported: true, importSource: 'sync' });
  const others = [
    { id: 'file-1', isTaskCalendar: true, imported: true, importSource: 'file' },
    { id: 'evt-1', imported: true, importSource: 'sync' },
    { id: 'mine-1', title: 'Write report' },
  ];

  it("takes the feed's tasks off, tombstones them and says how many", () => {
    tasks = [feedTask('a'), ...others, feedTask('b')];
    store['day-planner-deleted-task-ids'] = JSON.stringify({ old: '2026-12-01T00:00:00.000Z' });
    const t = vi.fn((key, vars) => `${key}:${vars?.count ?? ''}`);
    const removed = useActions({ tasks, t }).removeTaskCalendarItems();
    expect(removed).toBe(2);
    expect(tasks.map((x) => x.id)).toEqual(['file-1', 'evt-1', 'mine-1']);
    const tombstones = JSON.parse(store['day-planner-deleted-task-ids']);
    expect(Object.keys(tombstones).sort()).toEqual(['a', 'b', 'old']);
    expect(deps.setSyncNotification).toHaveBeenCalledWith({
      type: 'success', title: 'sync.taskCalendarClearedTitle:', message: 'sync.taskCalendarClearedCount:2',
    });
  });

  it('does nothing when the feed imported nothing', () => {
    tasks = [...others];
    expect(useActions({ tasks }).removeTaskCalendarItems()).toBe(0);
    expect(deps.setTasks).not.toHaveBeenCalled();
    expect(store['day-planner-deleted-task-ids']).toBeUndefined();
    expect(deps.setSyncNotification).not.toHaveBeenCalled();
  });

  it('still removes them when the stored tombstones cannot be read', () => {
    tasks = [feedTask('a'), ...others];
    store['day-planner-deleted-task-ids'] = '{not json';
    expect(useActions({ tasks }).removeTaskCalendarItems()).toBe(1);
    expect(tasks.map((x) => x.id)).toEqual(['file-1', 'evt-1', 'mine-1']);
  });
});
