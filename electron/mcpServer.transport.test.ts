// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import net from 'node:net';
import type http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startMcpServer, MCP_ENDPOINT_PATH } from './mcpServer.js';
import {
  createWriteGate,
  createIdempotencyStore,
  generateMcpToken,
  appendEntry,
  makeStoreKey,
  type HostBridge as RendererBridge,
  type BridgeResult as RendererResult,
} from '@glance-apps/mcp-host';
import type { ReadToolDeps } from '@glance-apps/dayglance-mcp';
import { COLOR_NAMES } from '@glance-apps/agenda-core';
import { buildMcpReadState, handleMcpRequest } from '@glance-apps/dayglance-mcp/model';
import type { WriteToolDeps } from './mcpWriteTools.js';
import type { JournalReadDeps } from './mcpJournalRead.js';
import type { JournalEntry, JournalRecord } from './mcpJournal.js';
import { deterministicTaskIdFromSeed } from './mcpIdempotency.js';

// The seam the unit tests cannot see (2026-10-04). Every layer below the
// listener has its own tests: argument parsers, the write gate, the replay
// store, the pure read and write models in the renderer. None of them starts
// the real server, registers the real tools, and talks to it the way Claude
// Desktop does. This suite does exactly that: the listener on a free loopback
// port, the official client over real HTTP with the real bearer token, and a
// scripted renderer bridge standing in for the dayGLANCE window.
//
// What it pins is the wiring, not the logic: that the tool and resource names
// are the ones docs/mcp-tools-reference.md documents, that a tool call reaches
// the bridge as the method the renderer answers, with the timeout the slower
// calls need, that a bridge failure comes back as the typed tool error and
// never as an empty result, and that the guards in front (token, path,
// consent, replay, rate gate) all run on the real request path.

const TOKEN = generateMcpToken();
const NOW = Date.parse('2026-10-04T12:00:00Z');
const TZ = 'UTC';
const TODAY = '2026-10-04';

type Call = { method: string; params: unknown; timeoutMs: number | undefined };
type Script = Record<string, (params: unknown) => RendererResult>;

const UNAVAILABLE: RendererResult = {
  ok: false,
  error: { code: 'renderer_unavailable', message: 'The dayGLANCE window is not responding. This is NOT an empty schedule.' },
};

/** A renderer bridge that answers from a script and records every request. */
function fakeBridge(script: Script) {
  const calls: Call[] = [];
  const bridge: RendererBridge = {
    async request(method, params, timeoutMs) {
      calls.push({ method, params, timeoutMs });
      const answer = script[method];
      return answer ? answer(params) : { ok: false, error: { code: 'validation', message: `unscripted method ${method}` } };
    },
    async ping() { return true; },
    dispose() {},
  };
  return { bridge, calls };
}

const DAY = { blocks: [{ id: 't1', type: 'task', title: 'Write tests', start_time: '09:00', duration_minutes: 60, completed: false }], frames: [], daily_note: { text: 'Quiet day.', last_modified: '2026-10-04T08:00:00Z' } };
const TREE = { goals: [{ id: 'g1', title: 'Home', status: 'active', description: '', progress_percent: 0, projects: [] }], standalone_projects: [] };

const okScript: Script = {
  get_day: () => ({ ok: true, data: DAY }),
  get_week: () => ({ ok: true, data: { week_start_day: 0, days: [{ date: TODAY, ...DAY }] } }),
  goal_progress: () => ({ ok: true, data: TREE }),
  list_unscheduled: () => ({ ok: true, data: { items: [] } }),
  list_users: () => ({ ok: true, data: { users: [{ id: 'u1', name: 'Alex' }] } }),
  list_areas: () => ({ ok: true, data: { areas: [] } }),
  list_bucket_list: () => ({ ok: true, data: { lists: [] } }),
  list_project_tasks: () => ({ ok: true, data: { project: { id: 'p1', title: 'Website', status: 'active' }, items: [{ id: 't1', placement: 'scheduled' }, { id: 'u1', placement: 'inbox' }, { id: 'u2', placement: 'inbox' }] } }),
  create_task: (p) => ({ ok: true, data: { task: { id: (p as { taskId: string }).taskId, title: (p as { title: string }).title } }, undo: { summary: `Created task “${(p as { title: string }).title}”`, op: { kind: 'remove_created_task', taskId: (p as { taskId: string }).taskId } } }),
};

/** The OS picks a free port; the listener refuses port 0 by design (mcpPort.ts), so we hand it the number. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Starts the listener on a port the OS just handed out. It refuses port 0 by
 * design (one fixed port, never scanned), so the port is probed first, and
 * another test can take it before the listener binds. That is a bind error,
 * not a hang: try again on a fresh port, and fail loudly on anything else.
 */
async function listenOnFreePort(listen: (port: number) => http.Server | null): Promise<{ port: number; server: http.Server }> {
  for (let attempt = 1; ; attempt++) {
    const port = await freePort();
    const server = listen(port);
    if (!server) throw new Error('listener refused to start');
    const failure = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      server.once('listening', () => resolve(null));
      server.once('error', resolve);
    });
    if (!failure) return { port, server };
    if (failure.code !== 'EADDRINUSE' || attempt >= 5) throw failure;
  }
}

interface Harness {
  port: number;
  url: string;
  server: http.Server;
  connect(token?: string): Promise<Client>;
  close(): Promise<void>;
}

async function start(opts: { readDeps?: ReadToolDeps; writeDeps?: WriteToolDeps; journalDeps?: JournalReadDeps; token?: string }): Promise<Harness> {
  const quiet = () => {};
  const { port, server } = await listenOnFreePort((p) => startMcpServer({ token: opts.token ?? TOKEN, portOverride: p, readDeps: opts.readDeps, writeDeps: opts.writeDeps, journalDeps: opts.journalDeps, log: quiet, logError: quiet }));
  const url = `http://127.0.0.1:${port}${MCP_ENDPOINT_PATH}`;
  const clients: Client[] = [];
  return {
    port,
    url,
    server,
    async connect(token = TOKEN) {
      const client = new Client({ name: 'dayglance-transport-test', version: '0.0.0' });
      const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
      await client.connect(transport);
      clients.push(client);
      return client;
    },
    async close() {
      await Promise.all(clients.map((c) => c.close().catch(() => {})));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function readDeps(bridge: RendererBridge, over: Partial<ReadToolDeps> = {}): ReadToolDeps {
  return { bridge, now: () => NOW, timeZone: () => TZ, includeNativeEvents: () => false, multiUserEnabled: () => false, ...over };
}

function writeDeps(bridge: RendererBridge, over: Partial<WriteToolDeps> = {}): WriteToolDeps {
  return {
    bridge,
    gate: createWriteGate({ now: () => NOW }),
    store: createIdempotencyStore({ now: () => NOW }),
    token: () => TOKEN,
    includeWrites: () => true,
    noteMcpWrite: () => {},
    onWritesDisabled: () => {},
    multiUserEnabled: () => false,
    now: () => NOW,
    timeZone: () => TZ,
    ...over,
  };
}

/** A tool result's JSON body, whichever side of isError it is on. */
function body(result: { content: unknown }): Record<string, unknown> {
  const [first] = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(first.text) as Record<string, unknown>;
}

/** The names docs/mcp-tools-reference.md documents, so the doc is the contract the server is held to. */
const reference = readFileSync(fileURLToPath(new URL('../docs/mcp-tools-reference.md', import.meta.url)), 'utf8');
const documentedTools = [...reference.matchAll(/^### `(dayglance_[a-z_]+)`/gm)].map((m) => m[1]!).sort();
const documentedResources = [...reference.matchAll(/^\| `(dayglance:\/\/[a-z/]+)` \|/gm)].map((m) => m[1]!).sort();

describe('the registered surface, read over the wire', () => {
  let multiUser = false;
  let h: Harness;
  let bridge: ReturnType<typeof fakeBridge>;
  beforeAll(async () => {
    bridge = fakeBridge(okScript);
    h = await start({
      readDeps: readDeps(bridge.bridge, { multiUserEnabled: () => multiUser }),
      writeDeps: writeDeps(bridge.bridge, { multiUserEnabled: () => multiUser }),
      journalDeps: { entries: () => [], timeZone: () => TZ },
    });
  });
  afterAll(() => h.close());
  afterEach(() => { multiUser = false; bridge.calls.length = 0; });

  it('lists exactly the tools the reference documents: 29 without multi-user, 30 with', async () => {
    const client = await h.connect();
    const without = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(without).toEqual(documentedTools.filter((n) => n !== 'dayglance_list_users'));
    expect(without).toHaveLength(29);

    multiUser = true;
    const withUsers = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(withUsers).toEqual(documentedTools);
    expect(withUsers).toHaveLength(30);
  });

  it('a multi-user toggle changes the schema on the SAME connection\'s next request, no reconnect', async () => {
    const client = await h.connect();
    const before = (await client.listTools()).tools.find((t) => t.name === 'dayglance_create_task')!;
    expect(Object.keys(before.inputSchema.properties ?? {})).not.toContain('assignee_id');
    multiUser = true;
    const after = (await client.listTools()).tools.find((t) => t.name === 'dayglance_create_task')!;
    expect(Object.keys(after.inputSchema.properties ?? {})).toContain('assignee_id');
    const goal = (await client.listTools()).tools.find((t) => t.name === 'dayglance_update_goal')!;
    expect(Object.keys(goal.inputSchema.properties ?? {})).toContain('assignee_ids');
  });

  // A client lists the tools once per connection; the server builds a fresh
  // instance per request and never told it the list had moved (the energy
  // argument a client could not see, 2026-12-21). Now a tool call from a
  // client whose list is out of date carries tools/list_changed.
  it('a client whose list is out of date is told on its next tool call, and is current once it lists again', async () => {
    const client = await h.connect();
    let notices = 0;
    client.setNotificationHandler('notifications/tools/list_changed', () => { notices += 1; });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    await client.listTools();
    await client.callTool({ name: 'dayglance_ping', arguments: {} });
    await settle();
    expect(notices).toBe(0);

    multiUser = true; // the surface moves under the connected client
    await client.callTool({ name: 'dayglance_ping', arguments: {} });
    await settle();
    expect(notices).toBe(1);
    const relisted = (await client.listTools()).tools.find((t) => t.name === 'dayglance_update_task')!;
    expect(Object.keys(relisted.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['energy', 'assignee_id']));
    await client.callTool({ name: 'dayglance_ping', arguments: {} });
    await settle();
    expect(notices).toBe(1);
  });

  // An app update is a restart: the new process has seen no client list, so
  // a client still holding the old list is told on its first call.
  it('after a restart a connected client is told once', async () => {
    const restarted = await start({
      readDeps: readDeps(bridge.bridge), writeDeps: writeDeps(bridge.bridge), journalDeps: { entries: () => [], timeZone: () => TZ },
    });
    try {
      const client = await restarted.connect();
      let notices = 0;
      client.setNotificationHandler('notifications/tools/list_changed', () => { notices += 1; });
      await client.callTool({ name: 'dayglance_ping', arguments: {} });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(notices).toBe(1);
    } finally {
      await restarted.close();
    }
  });

  it('lists exactly the resources the reference documents', async () => {
    const client = await h.connect();
    const uris = (await client.listResources()).resources.map((r) => r.uri).sort();
    expect(uris).toEqual(documentedResources);
    expect(uris).toHaveLength(3);
  });

  it('every tool and resource description is non-empty, so a model never meets a bare name', async () => {
    const client = await h.connect();
    for (const t of (await client.listTools()).tools) expect(t.description, t.name).toMatch(/\S/);
    for (const r of (await client.listResources()).resources) expect(r.description, r.uri).toMatch(/\S/);
  });
  // A task another GLANCE app created reports its completion back there
  // (readModel.js, wireLink): every tool that lists or completes tasks says
  // so, so a model does not complete a lastGLANCE chore in both apps.
  it('the tools that list or complete tasks say what link means', async () => {
    const client = await h.connect();
    const tools = (await client.listTools()).tools;
    for (const name of ['dayglance_get_today', 'dayglance_get_day', 'dayglance_list_unscheduled_tasks', 'dayglance_list_project_tasks', 'dayglance_set_task_completion']) {
      const d = tools.find((t) => t.name === name)!.description ?? '';
      expect(d, name).toContain('link');
      expect(d, name).toMatch(/reported back/);
      // And the lastGLANCE tool that says what a link.id is.
      expect(d, name).toContain('lastglance_resolve_link');
    }
  });
});

describe('a read call travels client → listener → bridge → client', () => {
  let h: Harness;
  let bridge: ReturnType<typeof fakeBridge>;
  beforeAll(async () => {
    bridge = fakeBridge(okScript);
    h = await start({ readDeps: readDeps(bridge.bridge) });
  });
  afterAll(() => h.close());
  afterEach(() => { bridge.calls.length = 0; });

  it('ping answers without touching the bridge', async () => {
    const client = await h.connect();
    const r = await client.callTool({ name: 'dayglance_ping', arguments: {} });
    expect(body(r)).toEqual({ ok: true, server: 'dayGLANCE MCP' });
    expect(bridge.calls).toEqual([]);
  });

  it('get_today resolves the local date on the server clock and asks the renderer for get_day with the default timeout', async () => {
    const client = await h.connect();
    const r = await client.callTool({ name: 'dayglance_get_today', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(bridge.calls).toEqual([{ method: 'get_day', params: { date: TODAY, include_native: false }, timeoutMs: undefined }]);
    const data = body(r);
    expect(data).toMatchObject({ date: TODAY, timezone: TZ, daily_note: { text: 'Quiet day.' } });
    expect(data.blocks).toEqual(DAY.blocks);
    expect(data.frames).toEqual([]);
    // structuredContent carries the same object, for clients that read it instead of the text.
    expect(r.structuredContent).toEqual(data);
  });

  it('get_day validates before it asks: a bad date is a typed validation error and the bridge is never called', async () => {
    const client = await h.connect();
    const r = await client.callTool({ name: 'dayglance_get_day', arguments: { date: '2026-10-4' } });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ error: { code: 'validation' } });
    expect(bridge.calls).toEqual([]);
  });

  it('get_goal_progress and the goals resource ask with the 8 s note-reading timeout', async () => {
    const client = await h.connect();
    await client.callTool({ name: 'dayglance_get_goal_progress', arguments: {} });
    await client.readResource({ uri: 'dayglance://goals/tree' });
    expect(bridge.calls.map((c) => [c.method, c.timeoutMs])).toEqual([['goal_progress', 8000], ['goal_progress', 8000]]);
  });

  it('each read tool reaches the bridge as the method the renderer answers', async () => {
    const client = await h.connect();
    await client.callTool({ name: 'dayglance_list_unscheduled_tasks', arguments: {} });
    await client.callTool({ name: 'dayglance_list_areas', arguments: {} });
    await client.callTool({ name: 'dayglance_list_bucket_list', arguments: {} });
    expect(bridge.calls.map((c) => c.method)).toEqual(['list_unscheduled', 'list_areas', 'list_bucket_list']);
  });

  // #2392: a project's scheduled tasks were one day read per date away.
  it('list_project_tasks asks for the project with the filter resolved, and pages what comes back', async () => {
    const client = await h.connect();
    const first = body(await client.callTool({ name: 'dayglance_list_project_tasks', arguments: { project_id: 'p1', limit: 2 } })) as Record<string, unknown>;
    expect(first).toMatchObject({
      project: { id: 'p1', title: 'Website', status: 'active' },
      items: [{ id: 't1', placement: 'scheduled' }, { id: 'u1', placement: 'inbox' }],
      truncated: true, total: 3, timezone: TZ,
    });
    const rest = body(await client.callTool({ name: 'dayglance_list_project_tasks', arguments: { project_id: 'p1', limit: 2, cursor: first.next_cursor, include_completed: true } })) as Record<string, unknown>;
    expect(rest).toMatchObject({ items: [{ id: 'u2' }], truncated: false, next_cursor: null });
    await client.callTool({ name: 'dayglance_list_project_tasks', arguments: { project_id: 'p1', include_completed: false } });
    // Omitted and explicit true are one filter; the renderer is always told which.
    expect(bridge.calls.map((c) => [c.method, c.params])).toEqual([
      ['list_project_tasks', { project_id: 'p1', include_completed: true }],
      ['list_project_tasks', { project_id: 'p1', include_completed: true }],
      ['list_project_tasks', { project_id: 'p1', include_completed: false }],
    ]);
  });

  it('list_project_tasks: a cursor from another project or filter, and a blank project_id, are validation errors', async () => {
    const client = await h.connect();
    const first = body(await client.callTool({ name: 'dayglance_list_project_tasks', arguments: { project_id: 'p1', limit: 1 } })) as { next_cursor: string };
    for (const args of [{ project_id: 'p2', cursor: first.next_cursor }, { project_id: 'p1', cursor: first.next_cursor, include_completed: false }]) {
      const r = await client.callTool({ name: 'dayglance_list_project_tasks', arguments: args });
      expect(r.isError).toBe(true);
      expect(body(r)).toMatchObject({ error: { code: 'validation' } });
      expect((body(r) as { error: { message: string } }).error.message).toContain('project=p1;completed=1');
    }
    bridge.calls.length = 0;
    const blank = await client.callTool({ name: 'dayglance_list_project_tasks', arguments: { project_id: '  ' } });
    expect(body(blank)).toMatchObject({ error: { code: 'validation' } });
    expect(bridge.calls).toEqual([]);
  });

  it('the schedule resources carry the day shape, with frames and daily_note, as JSON text', async () => {
    const client = await h.connect();
    const today = await client.readResource({ uri: 'dayglance://schedule/today' });
    const [contents] = today.contents as Array<{ uri: string; mimeType?: string; text: string }>;
    expect(contents.uri).toBe('dayglance://schedule/today');
    expect(contents.mimeType).toBe('application/json');
    expect(JSON.parse(contents.text)).toMatchObject({ date: TODAY, timezone: TZ, blocks: DAY.blocks, frames: [], daily_note: { text: 'Quiet day.' } });

    const week = await client.readResource({ uri: 'dayglance://schedule/week/current' });
    const parsed = JSON.parse((week.contents[0] as { text: string }).text) as { week_start_day: number; days: Array<{ date: string; daily_note: unknown }> };
    expect(parsed.week_start_day).toBe(0);
    expect(parsed.days[0]).toMatchObject({ date: TODAY, daily_note: { text: 'Quiet day.' } });
    expect(bridge.calls.map((c) => c.method)).toEqual(['get_day', 'get_week']);
  });
});

describe('a renderer that cannot answer', () => {
  let h: Harness;
  beforeAll(async () => {
    const down = fakeBridge({ get_day: () => UNAVAILABLE, goal_progress: () => UNAVAILABLE, create_task: () => UNAVAILABLE });
    h = await start({ readDeps: readDeps(down.bridge), writeDeps: writeDeps(down.bridge) });
  });
  afterAll(() => h.close());

  it('is a typed renderer_unavailable tool error whose text says it is not an empty schedule', async () => {
    const client = await h.connect();
    const r = await client.callTool({ name: 'dayglance_get_today', arguments: {} });
    expect(r.isError).toBe(true);
    const err = body(r).error as { code: string; message: string };
    expect(err.code).toBe('renderer_unavailable');
    expect(err.message).toMatch(/NOT an empty schedule/);
  });

  it('fails a resource read with the same code in the thrown message, never empty contents', async () => {
    const client = await h.connect();
    await expect(client.readResource({ uri: 'dayglance://goals/tree' })).rejects.toThrow(/renderer_unavailable/);
  });

  it('fails a write the same way, after the guards admitted it', async () => {
    const client = await h.connect();
    const r = await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'x' } });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ error: { code: 'renderer_unavailable' } });
  });
});

describe('the guards in front of a write, on the real request path', () => {
  it('writes off: read_only_mode, and the bridge is never asked', async () => {
    const bridge = fakeBridge(okScript);
    const h = await start({ readDeps: readDeps(bridge.bridge), writeDeps: writeDeps(bridge.bridge, { includeWrites: () => false }) });
    try {
      const client = await h.connect();
      const r = await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'Nope' } });
      expect(r.isError).toBe(true);
      expect(body(r)).toMatchObject({ error: { code: 'read_only_mode' } });
      expect(bridge.calls).toEqual([]);
      // Reads keep working in read-only mode.
      const today = await client.callTool({ name: 'dayglance_get_today', arguments: {} });
      expect(today.isError).toBeFalsy();
    } finally {
      await h.close();
    }
  });

  it('writes on: create_task reaches the bridge, is journaled, and a replay of the same key answers from the store', async () => {
    const bridge = fakeBridge(okScript);
    const journal: unknown[] = [];
    const h = await start({ writeDeps: writeDeps(bridge.bridge, { journal: (rec) => journal.push(rec) }) });
    try {
      const client = await h.connect();
      const args = { title: 'Order shingles', idempotency_key: 'order-shingles-1' };
      const first = await client.callTool({ name: 'dayglance_create_task', arguments: args });
      expect(first.isError).toBeFalsy();
      expect(bridge.calls).toHaveLength(1);
      expect(bridge.calls[0]).toMatchObject({ method: 'create_task', params: { title: 'Order shingles' } });
      expect(body(first)).toMatchObject({ task: { title: 'Order shingles' } });
      expect(body(first).replayed).toBeUndefined();
      expect(journal).toHaveLength(1);
      expect(journal[0]).toMatchObject({ tool: 'dayglance_create_task', idempotencyKey: 'order-shingles-1', summary: 'Created task “Order shingles”', op: { kind: 'remove_created_task' } });
      // The undo descriptor is main-process metadata and never reaches the client.
      expect(body(first).undo).toBeUndefined();

      const again = await client.callTool({ name: 'dayglance_create_task', arguments: args });
      expect(body(again)).toMatchObject({ task: { title: 'Order shingles' }, replayed: true });
      expect(bridge.calls).toHaveLength(1);
      expect(journal).toHaveLength(1);
    } finally {
      await h.close();
    }
  });

  it('the rate gate refuses the write past the limit with rate_limited', async () => {
    const bridge = fakeBridge(okScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge, { gate: createWriteGate({ limit: 2, now: () => NOW }) }) });
    try {
      const client = await h.connect();
      for (const title of ['one', 'two']) {
        const r = await client.callTool({ name: 'dayglance_create_task', arguments: { title } });
        expect(r.isError, title).toBeFalsy();
      }
      const third = await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'three' } });
      expect(third.isError).toBe(true);
      expect(body(third)).toMatchObject({ error: { code: 'rate_limited', retry_after_seconds: 60 } });
      expect(bridge.calls).toHaveLength(2);
    } finally {
      await h.close();
    }
  });

  it('a batch far over the limit never disables writes, and its rest goes through after the stated wait (#2664)', async () => {
    const bridge = fakeBridge(okScript);
    let t = NOW;
    let disabled = 0;
    const gate = createWriteGate({ now: () => t });
    const h = await start({ writeDeps: writeDeps(bridge.bridge, { gate, onWritesDisabled: () => { disabled++; } }) });
    try {
      const client = await h.connect();
      const send = (n: number) => client.callTool({ name: 'dayglance_create_task', arguments: { title: `Task ${n}` } });
      const refused: number[] = [];
      let wait = 0;
      for (let n = 1; n <= 40; n++) {
        const r = await send(n);
        if (!r.isError) continue;
        const err = body(r).error as { code: string; retry_after_seconds: number };
        expect(err.code).toBe('rate_limited');
        wait = err.retry_after_seconds;
        refused.push(n);
      }
      expect(refused).toHaveLength(10);
      t += wait * 1000;
      for (const n of refused) expect((await send(n)).isError, `Task ${n}`).toBeFalsy();
      expect(bridge.calls).toHaveLength(40);
      expect(disabled).toBe(0);
    } finally {
      await h.close();
    }
  });

  it('a by-design rejection is a validation error decided before the bridge: archiving a goal', async () => {
    const bridge = fakeBridge(okScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const r = await client.callTool({ name: 'dayglance_update_goal', arguments: { goal_id: 'g1', status: 'archived' } });
      expect(r.isError).toBe(true);
      const err = body(r).error as { code: string; message: string };
      expect(err.code).toBe('validation');
      expect(err.message).toMatch(/not available over MCP/);
      expect(bridge.calls).toEqual([]);
    } finally {
      await h.close();
    }
  });
});

describe('project writes carry the project-level target date (2026-10-21)', () => {
  // A project's own target date, separate from any task's deadline. What the
  // transport must prove is that the plan reaches the renderer shaped and that
  // a malformed date is refused at the edge, before the bridge is asked.
  const projectScript: Script = {
    ...okScript,
    create_project: (p) => {
      const params = p as { projectId: string; title: string; targetDate?: string };
      return { ok: true, data: { project: { id: params.projectId, title: params.title, ...(params.targetDate ? { target_date: params.targetDate } : {}) } } };
    },
    update_project: (p) => {
      const params = p as { projectId: string; set?: { targetDate?: string } };
      return { ok: true, data: { project: { id: params.projectId, title: 'Roof', ...(params.set?.targetDate ? { target_date: params.set.targetDate } : {}) } } };
    },
  };

  it('create_project reaches the bridge with the target date in the plan', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const r = await client.callTool({ name: 'dayglance_create_project', arguments: { title: 'Roof', target_date: '2026-12-01' } });
      expect(r.isError).toBeFalsy();
      expect(bridge.calls).toHaveLength(1);
      expect(bridge.calls[0]).toMatchObject({ method: 'create_project', params: { title: 'Roof', targetDate: '2026-12-01' } });
      expect(body(r)).toMatchObject({ project: { title: 'Roof', target_date: '2026-12-01' } });
    } finally {
      await h.close();
    }
  });

  it('update_project sets it, clears it by name, and refuses a malformed date before the bridge', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const set = await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', target_date: '2026-12-01' } });
      expect(set.isError).toBeFalsy();
      expect(bridge.calls[0]).toMatchObject({ method: 'update_project', params: { projectId: 'p1', set: { targetDate: '2026-12-01' }, clear: [] } });
      const cleared = await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', clear_fields: ['target_date'] } });
      expect(cleared.isError).toBeFalsy();
      expect(bridge.calls[1]).toMatchObject({ method: 'update_project', params: { projectId: 'p1', clear: ['target_date'] } });
      const bad = await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', target_date: '2026-12-1' } });
      expect(bad.isError).toBe(true);
      expect(body(bad)).toMatchObject({ error: { code: 'validation' } });
      expect(bridge.calls).toHaveLength(2);
    } finally {
      await h.close();
    }
  });

  // On hold (src/utils/projectStatus.js): the tool says it takes the status,
  // and passes it to the app, whose mutation accepts it for projects.
  it('update_project takes status "on-hold", and its schema says so', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      const tool = tools.find((x) => x.name === 'dayglance_update_project');
      expect(JSON.stringify(tool.inputSchema.properties.status)).toContain('on-hold');
      expect(tool.description).toContain('"on-hold"');
      const r = await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', status: 'on-hold' } });
      expect(r.isError).toBeFalsy();
      expect(bridge.calls[0]).toMatchObject({ method: 'update_project', params: { projectId: 'p1', set: { status: 'on-hold' } } });
    } finally {
      await h.close();
    }
  });

  // How a project lists its unscheduled tasks (#2394): set on create and
  // update, a wrong value answered with the two there are, before the bridge.
  it('create_project and update_project take task_order, and say what it does', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      for (const name of ['dayglance_create_project', 'dayglance_update_project']) {
        const tool = tools.find((x) => x.name === name)!;
        expect(tool.description, name).toContain('task_order');
        expect(JSON.stringify((tool.inputSchema.properties as Record<string, unknown>).task_order), name).toContain('deadline');
      }
      const c = await client.callTool({ name: 'dayglance_create_project', arguments: { title: 'Degree', task_order: 'deadline' } });
      expect(c.isError).toBeFalsy();
      expect(bridge.calls[0]).toMatchObject({ method: 'create_project', params: { title: 'Degree', taskOrder: 'deadline' } });
      const u = await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', task_order: 'manual' } });
      expect(u.isError).toBeFalsy();
      expect(bridge.calls[1]).toMatchObject({ method: 'update_project', params: { projectId: 'p1', set: { taskOrder: 'manual' }, clear: [] } });

      // The schema lets the value through, so the client reads OUR message.
      const bad = await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', task_order: 'priority' } });
      expect(bad.isError).toBe(true);
      const error = (body(bad) as { error: { code: string; message: string } }).error;
      expect(error.code).toBe('validation');
      expect(error.message).toContain('"manual"');
      expect(error.message).toContain('"deadline"');
      expect(error.message).toContain('"priority"');
      expect(bridge.calls).toHaveLength(2);
    } finally {
      await h.close();
    }
  });

  // #2675: the colour goes through by name, and a wrong one is answered with
  // the names there are, before the bridge.
  it('create_project and update_project take color, the reads and the reference name it', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge), readDeps: readDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      for (const name of ['dayglance_create_project', 'dayglance_update_project']) {
        const tool = tools.find((x) => x.name === name)!;
        const described = JSON.stringify((tool.inputSchema.properties as Record<string, unknown>).color);
        for (const color of COLOR_NAMES) expect(described, name).toContain(color);
      }
      expect(tools.find((x) => x.name === 'dayglance_get_goal_progress')!.description).toContain('color');
      for (const color of COLOR_NAMES) expect(reference).toContain(`\`${color}\``);

      await client.callTool({ name: 'dayglance_create_project', arguments: { title: 'Trip', color: 'teal' } });
      expect(bridge.calls[0]).toMatchObject({ method: 'create_project', params: { title: 'Trip', color: 'teal' } });
      await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', color: 'pink' } });
      expect(bridge.calls[1]).toMatchObject({ method: 'update_project', params: { projectId: 'p1', set: { color: 'pink' }, clear: [] } });

      const bad = await client.callTool({ name: 'dayglance_update_project', arguments: { project_id: 'p1', color: 'mauve' } });
      expect(bad.isError).toBe(true);
      const error = (body(bad) as { error: { code: string; message: string } }).error;
      expect(error.code).toBe('validation');
      expect(error.message).toContain('teal');
      expect(error.message).toContain('"mauve"');
      expect(bridge.calls).toHaveLength(2);
    } finally {
      await h.close();
    }
  });

  it('the reads that carry a project say what task_order means, and the reference documents it', async () => {
    const bridge = fakeBridge(okScript);
    const h = await start({ readDeps: readDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      for (const name of ['dayglance_get_goal_progress', 'dayglance_list_project_tasks']) {
        const d = tools.find((x) => x.name === name)!.description!;
        expect(d, name).toContain('task_order');
        expect(d, name).toContain('"manual"');
        expect(d, name).toContain('"deadline"');
      }
      expect(reference).toContain('`task_order`');
    } finally {
      await h.close();
    }
  });

  // A goal's or an area's defaults for new projects (#2336): the create tool
  // says a project under a goal starts with them.
  it('create_project says a project under a goal takes the defaults its goal or area holds for new projects', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      const tool = tools.find((x) => x.name === 'dayglance_create_project');
      expect(tool.description).toContain('New task defaults the goal (else its area) holds for new projects');
    } finally {
      await h.close();
    }
  });

  // A project's New task defaults (#2336) include its energy: the create tool
  // says what a project task takes from them, energy among them.
  it('create_task says a project task takes the project\'s New task defaults, energy included', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      const tool = tools.find((x) => x.name === 'dayglance_create_task');
      const projectField = JSON.stringify(tool.inputSchema.properties.project_id);
      expect(projectField).toContain('New task defaults');
      expect(projectField).toContain('an energy (effort or restore)');
    } finally {
      await h.close();
    }
  });

  // A completed or archived project takes no new work (#2385). The refusal is
  // the renderer's (taskMutations.closedProjectGuard); what this seam owns is
  // that each tool that can put a task or a series in a project says so first.
  it('the three tools that take project_id say a completed or archived project takes no tasks', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      for (const name of ['dayglance_create_task', 'dayglance_update_task', 'dayglance_update_recurring_task']) {
        const tool = tools.find((x) => x.name === name);
        expect(JSON.stringify(tool.inputSchema.properties.project_id), name).toContain('completed or archived project');
      }
    } finally {
      await h.close();
    }
  });

  // A create given no duration (#2367): the main process invents none, so the
  // renderer gives the project's New task default, else the user's default
  // task duration. A 30 filled in on this side would hide both.
  it('a scheduled create_task with no duration reaches the bridge with none, and the tool says what it defaults to', async () => {
    const bridge = fakeBridge(projectScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const { tools } = await client.listTools();
      const tool = tools.find((x) => x.name === 'dayglance_create_task');
      const durationField = JSON.stringify(tool.inputSchema.properties.duration_minutes);
      expect(durationField).toContain('New task default');
      expect(durationField).toContain('default task duration');
      const r = await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'Gym', project_id: 'p-fit', start: '2026-10-05 07:00' } });
      expect(r.isError).toBeFalsy();
      const params = bridge.calls[0].params as { projectId: string; schedule: Record<string, unknown> };
      expect(params).toMatchObject({ projectId: 'p-fit', schedule: { date: '2026-10-05', startTime: '07:00', allDay: false } });
      expect(params.schedule).not.toHaveProperty('durationMinutes');
    } finally {
      await h.close();
    }
  });
});

describe('repeating tasks over the wire (#2066)', () => {
  const seriesScript: Script = {
    ...okScript,
    create_task: (p) => ({
      ok: true,
      data: { series: { id: (p as { taskId: string }).taskId, title: (p as { title: string }).title } },
      undo: { summary: `Created repeating “${(p as { title: string }).title}”`, op: { kind: 'remove_created_series', templateId: (p as { taskId: string }).taskId } },
    }),
    update_recurring_task: (p) => ({
      ok: true,
      data: { scope: (p as { scope: string }).scope },
      undo: { summary: 'Edited repeating “Standup” (series: title)', op: { kind: 'restore_series_fields', templateId: 's1', before: { title: 'Standup' } } },
    }),
  };
  const withHarness = async (fn: (client: Awaited<ReturnType<Harness['connect']>>, calls: Call[], journal: unknown[]) => Promise<void>) => {
    const bridge = fakeBridge(seriesScript);
    const journal: unknown[] = [];
    const h = await start({ writeDeps: writeDeps(bridge.bridge, { journal: (rec) => journal.push(rec) }) });
    try {
      await fn(await h.connect(), bridge.calls, journal);
    } finally {
      await h.close();
    }
  };

  it('create_task with start and repeat reaches the bridge with the stored pattern, and is journaled per series', () =>
    withHarness(async (client, calls, journal) => {
      const r = await client.callTool({ name: 'dayglance_create_task', arguments: {
        title: 'Standup', start: '2026-10-05 09:00', duration_minutes: 15,
        repeat: { frequency: 'weekly', days_of_week: ['mon', 'wed'], count: 10 },
      } });
      expect(r.isError).toBeFalsy();
      expect(calls[0]).toMatchObject({
        method: 'create_task',
        params: {
          title: 'Standup',
          schedule: { date: '2026-10-05', startTime: '09:00', durationMinutes: 15 },
          recurrence: { type: 'weekly', daysOfWeek: [1, 3], maxOccurrences: 10 },
        },
      });
      expect(journal[0]).toMatchObject({ op: { kind: 'remove_created_series' } });
    }));

  it('an interval reaches the bridge as the stored pattern; one the app cannot hold never does, with its own message', () =>
    withHarness(async (client, calls) => {
      const ok = await client.callTool({ name: 'dayglance_create_task', arguments: {
        title: 'File the quarterly return', start: '2026-10-05 09:00', repeat: { frequency: 'monthly', interval: 3 },
      } });
      expect(ok.isError).toBeFalsy();
      expect(calls[0]).toMatchObject({
        method: 'create_task',
        params: { recurrence: { type: 'monthly', interval: 3, monthDay: 5, monthWeekday: null } },
      });

      const bad = await client.callTool({ name: 'dayglance_create_task', arguments: {
        title: 'Water plants', start: '2026-10-05 09:00', repeat: { frequency: 'daily', interval: 0 },
      } });
      expect(bad.isError).toBe(true);
      expect(body(bad)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/repeat\.interval must be an integer 1-99/) } });
      expect(calls).toHaveLength(1);
    }));

  it('update_recurring_task reaches the bridge with its plan; a bad scope or a series-only field never does', () =>
    withHarness(async (client, calls, journal) => {
      const ok = await client.callTool({ name: 'dayglance_update_recurring_task', arguments: {
        task_id: 'recurring-s1-2026-10-07', scope: 'series', title: 'Daily sync',
      } });
      expect(ok.isError).toBeFalsy();
      expect(calls[0]).toMatchObject({
        method: 'update_recurring_task',
        params: { taskId: 'recurring-s1-2026-10-07', scope: 'series', set: { title: 'Daily sync' }, clear: [] },
      });
      expect(journal[0]).toMatchObject({ tool: 'dayglance_update_recurring_task', op: { kind: 'restore_series_fields' } });

      // The scope is a plain string in the schema so this message survives SDK validation.
      const noScope = await client.callTool({ name: 'dayglance_update_recurring_task', arguments: {
        task_id: 'recurring-s1-2026-10-07', scope: 'all', title: 'x',
      } });
      expect(body(noScope)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/"occurrence".*"series"/) } });

      const seriesOnly = await client.callTool({ name: 'dayglance_update_recurring_task', arguments: {
        task_id: 'recurring-s1-2026-10-07', scope: 'occurrence', notes: 'x',
      } });
      expect(body(seriesOnly)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/belongs to the whole series by design/) } });
      expect(calls).toHaveLength(1);
    }));
});

// #2613: a task's energy, set on create and update, cleared by name, and
// reported on every block with where it came from. The writes are checked at
// the edge (a wrong value, an occurrence-scoped series field) before the
// bridge is asked; the reads go through the real read model.
describe('task energy over the wire (#2613)', () => {
  const energyScript: Script = {
    ...okScript,
    update_task: (p) => ({ ok: true, data: { task: { id: (p as { taskId: string }).taskId } }, undo: { summary: 'Edited “Walk” (energy)', op: { kind: 'restore_task_fields', taskId: 't1', before: {} } } }),
    update_recurring_task: () => ({ ok: true, data: { scope: 'series' }, undo: { summary: 'Edited repeating “Standup” (series: energy)', op: { kind: 'restore_series_fields', templateId: 's1', before: {} } } }),
  };
  const withWrites = async (fn: (client: Awaited<ReturnType<Harness['connect']>>, calls: Call[]) => Promise<void>) => {
    const bridge = fakeBridge(energyScript);
    const h = await start({ writeDeps: writeDeps(bridge.bridge) });
    try {
      await fn(await h.connect(), bridge.calls);
    } finally {
      await h.close();
    }
  };

  it('create_task and update_task carry it to the bridge; clear_fields names it; a wrong value never reaches it', () =>
    withWrites(async (client, calls) => {
      const created = await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'Walk', start: '2026-10-05 12:00', energy: 'restore' } });
      expect(created.isError).toBeFalsy();
      expect(calls[0]).toMatchObject({ method: 'create_task', params: { title: 'Walk', energy: 'restore' } });

      const set = await client.callTool({ name: 'dayglance_update_task', arguments: { task_id: 't1', energy: 'effort' } });
      expect(set.isError).toBeFalsy();
      expect(calls[1]).toMatchObject({ method: 'update_task', params: { taskId: 't1', set: { energy: 'effort' }, clear: [] } });

      const cleared = await client.callTool({ name: 'dayglance_update_task', arguments: { task_id: 't1', clear_fields: ['energy'] } });
      expect(cleared.isError).toBeFalsy();
      expect(calls[2]).toMatchObject({ method: 'update_task', params: { taskId: 't1', set: {}, clear: ['energy'] } });

      // A plain string in the schema, so the planner's message reaches the client.
      const bad = await client.callTool({ name: 'dayglance_update_task', arguments: { task_id: 't1', energy: 'high' } });
      expect(body(bad)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/energy must be "effort"/) } });
      const occurrence = await client.callTool({ name: 'dayglance_update_recurring_task', arguments: {
        task_id: 'recurring-s1-2026-10-07', scope: 'occurrence', energy: 'restore',
      } });
      expect(body(occurrence)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/^energy belongs to the whole series by design/) } });
      expect(calls).toHaveLength(3);

      const series = await client.callTool({ name: 'dayglance_update_recurring_task', arguments: {
        task_id: 'recurring-s1-2026-10-07', scope: 'series', energy: 'restore',
      } });
      expect(series.isError).toBeFalsy();
      expect(calls[3]).toMatchObject({ method: 'update_recurring_task', params: { scope: 'series', set: { energy: 'restore' } } });
    }));

  it('the write tools take it, and say what it means and how to clear it', () =>
    withWrites(async (client) => {
      const tools = (await client.listTools()).tools;
      for (const name of ['dayglance_create_task', 'dayglance_update_task', 'dayglance_update_recurring_task']) {
        const field = JSON.stringify(tools.find((t) => t.name === name)!.inputSchema.properties!.energy);
        expect(field, name).toMatch(/\\"effort\\".*\\"restore\\"/);
        expect(field, name).toContain('energy_source');
      }
      for (const name of ['dayglance_update_task', 'dayglance_update_recurring_task']) {
        expect(JSON.stringify(tools.find((t) => t.name === name)!.inputSchema.properties!.clear_fields), name).toContain('\\"energy\\"');
      }
    }));

  it('get_today: every block says its energy and where it came from; the read tools and the reference say what they mean', async () => {
    const state = buildMcpReadState({
      tasks: [
        { id: 'set', title: 'Write the report', date: TODAY, startTime: '09:00', duration: 60, completed: true, isAllDay: false, energy: 'restore' },
        { id: 'title', title: 'Lunch', date: TODAY, startTime: '12:00', duration: 45, completed: false, isAllDay: false },
        { id: 'plain', title: 'Call the bank', date: TODAY, startTime: '14:00', duration: 30, completed: false, isAllDay: false },
      ],
    }, { now: NOW, timeZone: TZ });
    const bridge = fakeBridge({ get_day: (params) => handleMcpRequest(state, { method: 'get_day', params }) as RendererResult });
    const h = await start({ readDeps: readDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const data = body(await client.callTool({ name: 'dayglance_get_today', arguments: {} })) as { blocks: Array<Record<string, unknown>> };
      const byId = Object.fromEntries(data.blocks.map((b) => [b.id, b]));
      expect(byId.set).toMatchObject({ energy: 'restore', energy_source: 'set', completed: true });
      expect(byId.title).toMatchObject({ energy: 'restore', energy_source: 'title' });
      expect(byId.plain).toMatchObject({ energy: 'effort', energy_source: 'default' });
      const tools = (await client.listTools()).tools;
      for (const name of ['dayglance_get_today', 'dayglance_get_day', 'dayglance_list_unscheduled_tasks', 'dayglance_list_project_tasks']) {
        expect(tools.find((t) => t.name === name)!.description, name).toContain('energy_source');
      }
      expect(reference).toContain('`energy_source`');
    } finally {
      await h.close();
    }
  });
});

// #1686: Aspire's notebook. Read-only, through the real read model: the two
// pages in the user's order, a goal's wish on the goal tree, and nothing of
// either while the switch is off.
describe('wishes over the wire (#1686)', () => {
  const AT = '2026-10-01T08:00:00.000Z';
  const data = {
    wishes: {
      w2: { id: 'w2', kind: 'wish', text: 'Speak Italian', order: 2, createdAt: AT, updatedAt: AT },
      w1: { id: 'w1', kind: 'wish', text: 'Become a published author', order: 1, createdAt: AT, updatedAt: AT },
      m1: { id: 'm1', kind: 'motto', text: 'Done beats perfect', order: 1, createdAt: AT, updatedAt: AT },
    },
    goals: [{ id: 'g1', title: 'Publish my first book', status: 'active', wishId: 'w1' }, { id: 'g2', title: 'Learn to sail', status: 'active' }],
    projects: [],
  };
  const bridgeOver = (aspireEnabled: boolean) => {
    const state = buildMcpReadState({ ...data, aspireEnabled }, { now: NOW, timeZone: TZ });
    return fakeBridge({
      list_wishes: (params) => handleMcpRequest(state, { method: 'list_wishes', params }) as RendererResult,
      goal_progress: (params) => handleMcpRequest(state, { method: 'goal_progress', params }) as RendererResult,
    });
  };

  it('list_wishes: the notebook in the user\'s order, and the goal tree names each goal\'s wish', async () => {
    const bridge = bridgeOver(true);
    const h = await start({ readDeps: readDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      expect(body(await client.callTool({ name: 'dayglance_list_wishes', arguments: {} }))).toEqual({
        aspire_enabled: true,
        wishes: [{ id: 'w1', text: 'Become a published author', goal_ids: ['g1'] }, { id: 'w2', text: 'Speak Italian', goal_ids: [] }],
        mottos: [{ id: 'm1', text: 'Done beats perfect' }],
      });
      const tree = body(await client.callTool({ name: 'dayglance_get_goal_progress', arguments: {} })) as { goals: Array<Record<string, unknown>> };
      expect(tree.goals[0]).toMatchObject({ id: 'g1', wish_id: 'w1', wish: 'Become a published author' });
      expect(tree.goals[1]).not.toHaveProperty('wish');
    } finally {
      await h.close();
    }
  });

  it('with Aspire off: aspire_enabled false, nothing of the notebook, no wish on a goal', async () => {
    const bridge = bridgeOver(false);
    const h = await start({ readDeps: readDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const listed = await client.callTool({ name: 'dayglance_list_wishes', arguments: {} });
      expect(body(listed)).toEqual({ aspire_enabled: false, wishes: [], mottos: [] });
      expect(JSON.stringify(listed)).not.toContain('published author');
      const tree = await client.callTool({ name: 'dayglance_get_goal_progress', arguments: {} });
      expect(JSON.stringify(tree)).not.toContain('published author');
      expect(JSON.stringify(tree)).not.toContain('wish');
    } finally {
      await h.close();
    }
  });

  it('there is no tool that writes a wish, and the reference says so', async () => {
    const h = await start({ readDeps: readDeps(bridgeOver(true).bridge) });
    try {
      const client = await h.connect();
      const names = (await client.listTools()).tools.map((t) => t.name).filter((n) => /wish|motto/.test(n));
      expect(names).toEqual(['dayglance_list_wishes']);
    } finally {
      await h.close();
    }
    expect(reference).toContain('### `dayglance_list_wishes`');
    expect(reference).toContain('`wish_id` and `wish`');
  });
});

// #1726: JOBO. Read-only, through the real read model and JOBO's own rules:
// a day's record against its plan, where the time went, and the three
// answers a client must be able to tell apart (off, not loaded, loaded).
describe('JOBO over the wire (#1726)', () => {
  const AT = '2026-10-04T08:00:00.000Z';
  const WRITE = { id: 't-write', title: 'Write chapter one', date: TODAY, startTime: '09:00', duration: 60, projectId: 'p1' };
  const record = {
    id: 'do-1', taskId: 't-write', title: 'Write chapter one', source: 'manual', progress: 'completed', timing: 'timed',
    date: TODAY, startTime: '09:30', endDate: TODAY, endTime: '11:00', deleted: false,
    planSnapshot: { date: TODAY, startTime: '09:00', duration: 60 }, createdAt: AT, updatedAt: AT, observedAt: AT,
  };
  const data = {
    tasks: [WRITE], unscheduledTasks: [], recurringTasks: [],
    projects: [{ id: 'p1', title: 'First draft', goalId: 'g1' }],
    goals: [{ id: 'g1', title: 'Publish my first book', status: 'active' }],
  };
  const bridgeOver = (extra: Record<string, unknown>) => {
    const state = buildMcpReadState({ ...data, ...extra }, { now: NOW, timeZone: TZ });
    return fakeBridge({
      get_day: (params) => handleMcpRequest(state, { method: 'get_day', params }) as RendererResult,
      jobo_day: (params) => handleMcpRequest(state, { method: 'jobo_day', params }) as RendererResult,
      jobo_time_summary: (params) => handleMcpRequest(state, { method: 'jobo_time_summary', params }) as RendererResult,
    });
  };
  const over = async (extra: Record<string, unknown>, run: (client: Awaited<ReturnType<Awaited<ReturnType<typeof start>>['connect']>>, bridge: ReturnType<typeof fakeBridge>) => Promise<void>) => {
    const bridge = bridgeOver(extra);
    const h = await start({ readDeps: readDeps(bridge.bridge) });
    try { await run(await h.connect(), bridge); } finally { await h.close(); }
  };

  it('get_jobo_day: today by default, the plan against the record, and the day\'s figures', async () => {
    await over({ joboRecords: [record], joboEnabled: true }, async (client, bridge) => {
      const day = body(await client.callTool({ name: 'dayglance_get_jobo_day', arguments: {} })) as Record<string, any>;
      expect(bridge.calls.at(-1)).toMatchObject({ method: 'jobo_day', params: { date: TODAY } });
      expect(day).toMatchObject({ jobo_enabled: true, loaded: true, date: TODAY, timezone: TZ });
      expect(day.plan).toEqual([expect.objectContaining({
        task_id: 't-write', start_time: '09:00', end_time: '10:00', labels: ['late', 'longer'], recorded_minutes: 90,
      })]);
      expect(day.done).toEqual([expect.objectContaining({ id: 'do-1', start_time: '09:30', end_time: '11:00', minutes: 90, planned: true })]);
      expect(day.summary).toMatchObject({ planned_tasks: 1, planned_minutes: 60, recorded_minutes: 90, compared: 1, skipped: 0 });
      expect(day.skipped).toEqual([]);
    });
  });

  it('a day read lists what was missed beside its blocks, never among them, and says so', async () => {
    const AT = '2026-10-04T05:00:00.000Z';
    const missedTasks = { [`gone|${TODAY}`]: {
      taskId: 'gone', date: TODAY, title: 'Call the bank', plan: { startTime: '14:00', duration: 20, isAllDay: false }, reason: 'no time', at: AT, updatedAt: AT,
    } };
    await over({ tasks: [], recurringTasks: [], missedTasks }, async (client) => {
      const listed = { task_id: 'gone', title: 'Call the bank', all_day: false, start_time: '14:00', duration_minutes: 20, recurring: false, reason: 'no time', missed_at: AT };
      for (const call of [{ name: 'dayglance_get_today', arguments: {} }, { name: 'dayglance_get_day', arguments: { date: TODAY } }]) {
        const day = body(await client.callTool(call)) as Record<string, any>;
        expect(day.missed).toEqual([listed]);
        expect(day.blocks.filter((b: any) => b.title === 'Call the bank')).toEqual([]);
      }
      const { tools } = await client.listTools();
      for (const name of ['dayglance_get_today', 'dayglance_get_day']) {
        expect(tools.find((tool) => tool.name === name)?.description).toMatch(/missed lists the tasks planned for this day/);
      }
    });
  });

  it('get_jobo_day: an occurrence skipped from the Check is listed, and still counted as planned', async () => {
    const SKIPPED_AT = '2026-10-04T05:00:00.000Z';
    const stretch = {
      id: 's1', title: 'Stretch', startTime: '06:00', duration: 15, recurrence: { type: 'daily', startDate: '2026-10-01' },
      exceptions: { [TODAY]: { skipped: true, skip: { at: SKIPPED_AT, plan: { startTime: '06:00', duration: 15, isAllDay: false } } } },
    };
    await over({ joboRecords: [], joboEnabled: true, tasks: [], recurringTasks: [stretch] }, async (client) => {
      const day = body(await client.callTool({ name: 'dayglance_get_jobo_day', arguments: {} })) as Record<string, any>;
      expect(day.plan).toEqual([]);
      expect(day.skipped).toEqual([
        { task_id: 's1', title: 'Stretch', all_day: false, start_time: '06:00', duration_minutes: 15, skipped_at: SKIPPED_AT, reason: null, state: 'skipped' },
      ]);
      expect(day.summary).toMatchObject({ planned_tasks: 1, planned_completed: 0, planned_minutes: 15, skipped: 1 });
    });
  });

  it('get_time_summary: the last 28 days by default, minutes by project and goal', async () => {
    await over({ joboRecords: [record], joboEnabled: true }, async (client, bridge) => {
      const sum = body(await client.callTool({ name: 'dayglance_get_time_summary', arguments: {} }));
      expect(bridge.calls.at(-1)).toMatchObject({ method: 'jobo_time_summary', params: { from: '2026-09-07', to: TODAY } });
      expect(sum).toEqual({
        jobo_enabled: true, loaded: true, from: '2026-09-07', to: TODAY, timezone: TZ, total_minutes: 90,
        projects: [{ project_id: 'p1', title: 'First draft', goal_id: 'g1', minutes: 90 }],
        goals: [{ goal_id: 'g1', title: 'Publish my first book', minutes: 90 }],
        no_project_minutes: 0, no_task_minutes: 0,
      });
    });
  });

  it('get_time_summary: with Aspire on, the same minutes by wish; with it off, no word of wishes', async () => {
    const AT2 = '2026-10-01T08:00:00.000Z';
    const notebook = {
      wishes: { w1: { id: 'w1', kind: 'wish', text: 'Become a published author', order: 1, createdAt: AT2, updatedAt: AT2 } },
      goals: [{ id: 'g1', title: 'Publish my first book', status: 'active', wishId: 'w1' }],
    };
    await over({ joboRecords: [record], joboEnabled: true, ...notebook, aspireEnabled: true }, async (client) => {
      const sum = body(await client.callTool({ name: 'dayglance_get_time_summary', arguments: {} }));
      expect(sum).toMatchObject({ wishes: [{ wish_id: 'w1', text: 'Become a published author', minutes: 90 }], no_wish_minutes: 0, total_minutes: 90 });
    });
    await over({ joboRecords: [record], joboEnabled: true, ...notebook, aspireEnabled: false }, async (client) => {
      const r = await client.callTool({ name: 'dayglance_get_time_summary', arguments: {} });
      expect(body(r)).toMatchObject({ total_minutes: 90 });
      expect(JSON.stringify(r)).not.toContain('wish');
    });
  });

  it('refuses a bad date or range with its own message, and does not ask the app', async () => {
    await over({ joboRecords: [record], joboEnabled: true }, async (client, bridge) => {
      const cases: Array<[string, Record<string, string>, RegExp]> = [
        ['dayglance_get_jobo_day', { date: '2026-02-30' }, /real local calendar date/],
        ['dayglance_get_time_summary', { from: 'last week' }, /from must be a real local calendar date/],
        ['dayglance_get_time_summary', { from: '2026-10-05', to: TODAY }, /is after/],
        ['dayglance_get_time_summary', { from: '2020-01-01', to: TODAY }, /longer than 367 days/],
      ];
      for (const [name, args, message] of cases) {
        const r = await client.callTool({ name, arguments: args });
        expect(r.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
        expect(JSON.stringify(r)).toMatch(message);
      }
      expect(bridge.calls).toHaveLength(0);
    });
  });

  it('with JOBO off: jobo_enabled false and nothing of the ledger', async () => {
    await over({ joboRecords: [record], joboEnabled: false }, async (client) => {
      for (const name of ['dayglance_get_jobo_day', 'dayglance_get_time_summary']) {
        const r = await client.callTool({ name, arguments: {} });
        expect(body(r)).toEqual({ jobo_enabled: false, loaded: false, timezone: TZ });
        expect(JSON.stringify(r)).not.toContain('chapter one');
      }
    });
  });

  it('with the ledger not loaded: loaded false and no figure, never a zero', async () => {
    await over({ joboEnabled: true }, async (client) => {
      const day = await client.callTool({ name: 'dayglance_get_jobo_day', arguments: {} });
      expect(body(day)).toEqual({ jobo_enabled: true, loaded: false, date: TODAY, timezone: TZ });
      const sum = await client.callTool({ name: 'dayglance_get_time_summary', arguments: {} });
      expect(body(sum)).toEqual({ jobo_enabled: true, loaded: false, from: '2026-09-07', to: TODAY, timezone: TZ });
      expect(JSON.stringify(sum)).not.toContain('minutes');
    });
  });

  it('there is no tool that writes a record, and the reference documents both reads', async () => {
    await over({ joboRecords: [record], joboEnabled: true }, async (client) => {
      const names = (await client.listTools()).tools.map((t) => t.name).filter((n) => /jobo|time_summary|record/.test(n));
      expect(names.sort()).toEqual(['dayglance_get_jobo_day', 'dayglance_get_time_summary']);
    });
    expect(reference).toContain('### `dayglance_get_jobo_day`');
    expect(reference).toContain('### `dayglance_get_time_summary`');
  });
});

// #2609: habits. The read goes through the real read model; the create is
// planned at the edge, so a wrong icon or day never reaches the bridge, and a
// replayed key asks for the same habit id.
describe('habits over the wire (#2609)', () => {
  it('list_habits: today\'s counts from the read model, archived only on request', async () => {
    const state = buildMcpReadState({
      habits: [
        { id: 'h1', name: 'Water', type: 'doMore', target: 8, unit: 'glasses', icon: 'Droplets', color: 'blue', archived: false, createdAt: '2026-09-01T08:00:00Z' },
        { id: 'h2', name: 'Coffee', type: 'limit', target: 2, scheduledDays: [1, 2, 3, 4, 5], icon: 'Coffee', color: 'amber', archived: false, createdAt: '2026-09-01T08:00:00Z' },
        { id: 'h3', name: 'Old', type: 'doMore', target: 1, icon: 'Target', color: 'red', archived: true, createdAt: '2026-08-01T08:00:00Z' },
      ],
      habitLogs: { [TODAY]: { h1: 8, h2: 3 } },
      habitsEnabled: true,
    }, { now: NOW, timeZone: TZ });
    const bridge = fakeBridge({ list_habits: (params) => handleMcpRequest(state, { method: 'list_habits', params }) as RendererResult });
    const h = await start({ readDeps: readDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const data = body(await client.callTool({ name: 'dayglance_list_habits', arguments: {} })) as { habits: Array<Record<string, unknown>> } & Record<string, unknown>;
      expect(bridge.calls[0].params).toEqual({ date: TODAY, include_archived: false });
      expect(data).toMatchObject({ habits_enabled: true, date: TODAY, timezone: TZ });
      expect(data.habits.map((x) => x.id)).toEqual(['h1', 'h2']);
      expect(data.habits[0]).toMatchObject({ type: 'do_more', unit: 'glasses', count: 8, met: true, scheduled: true });
      // 2026-10-04 is a Sunday: the weekday habit is not scheduled, and over its limit.
      expect(data.habits[1]).toMatchObject({ type: 'limit', days_of_week: ['mon', 'tue', 'wed', 'thu', 'fri'], count: 3, met: false, scheduled: false });

      const all = body(await client.callTool({ name: 'dayglance_list_habits', arguments: { include_archived: true, date: '2026-10-03' } })) as { habits: Array<Record<string, unknown>> };
      expect(all.habits.map((x) => x.id)).toEqual(['h1', 'h2', 'h3']);
      expect(all.habits[2]).toMatchObject({ archived: true, count: 0 });

      const bad = await client.callTool({ name: 'dayglance_list_habits', arguments: { date: '2026-13-01' } });
      expect(body(bad)).toMatchObject({ error: { code: 'validation' } });
      expect(bridge.calls).toHaveLength(2);
    } finally {
      await h.close();
    }
  });

  it('create_habit: the plan reaches the bridge in the stored shape and is journaled; a wrong value never does', async () => {
    const bridge = fakeBridge({
      create_habit: (p) => {
        const { habitId, name } = p as { habitId: string; name: string };
        return { ok: true, data: { habit: { id: habitId, name }, habits_enabled: true, replayed: false }, undo: { summary: `Created habit “${name}”`, op: { kind: 'remove_created_habit', habitId } } };
      },
    });
    const journal: unknown[] = [];
    const h = await start({ writeDeps: writeDeps(bridge.bridge, { journal: (rec) => journal.push(rec) }) });
    try {
      const client = await h.connect();
      const r = await client.callTool({ name: 'dayglance_create_habit', arguments: {
        name: '  Read  ', target: 20, unit: 'pages', days_of_week: ['fri', 'mon', 'mon'], icon: 'BookOpen', color: 'green',
      } });
      expect(r.isError).toBeFalsy();
      expect(bridge.calls[0]).toMatchObject({
        method: 'create_habit',
        params: { name: 'Read', type: 'doMore', target: 20, unit: 'pages', scheduledDays: [1, 5], icon: 'BookOpen', color: 'green' },
      });
      expect(journal[0]).toMatchObject({ tool: 'dayglance_create_habit', op: { kind: 'remove_created_habit' } });

      // Plain strings in the schema, so the planner's message reaches the client.
      const badIcon = await client.callTool({ name: 'dayglance_create_habit', arguments: { name: 'Run', target: 1, icon: 'Rocket' } });
      expect(body(badIcon)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/^icon must be one of Droplets/) } });
      const badDay = await client.callTool({ name: 'dayglance_create_habit', arguments: { name: 'Run', target: 1, days_of_week: ['monday'] } });
      expect(body(badDay)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/"sun", "mon"/) } });
      const badType = await client.callTool({ name: 'dayglance_create_habit', arguments: { name: 'Run', target: 1, type: 'more' } });
      expect(body(badType)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/"do_more".*"limit"/) } });
      expect(bridge.calls).toHaveLength(1);

      // The same key asks for the same id, a different key for another.
      await client.callTool({ name: 'dayglance_create_habit', arguments: { name: 'Walk', target: 1, idempotency_key: 'k1' } });
      await client.callTool({ name: 'dayglance_create_habit', arguments: { name: 'Stretch', target: 1, idempotency_key: 'k2' } });
      const ids = bridge.calls.slice(1).map((c) => (c.params as { habitId: string }).habitId);
      expect(ids[0]).not.toEqual(ids[1]);
      expect(ids[0]).toEqual(deterministicTaskIdFromSeed(makeStoreKey(TOKEN, 'create_habit', 'k1')));
    } finally {
      await h.close();
    }
  });

  it('log_habit: the plan reaches the bridge with today filled in and is journaled; a bad call never does', async () => {
    const bridge = fakeBridge({
      log_habit: (p) => {
        const { habitId, date } = p as { habitId: string; date: string };
        return {
          ok: true,
          data: { habit: { id: habitId, count: 3, scheduled: true, met: false }, previous_count: 2, changed: true, habits_enabled: true },
          undo: { summary: `Logged habit “Water” for ${date}: 2 → 3`, op: { kind: 'restore_habit_count', habitId, date, before: 2, after: 3 } },
        };
      },
    });
    const journal: unknown[] = [];
    const h = await start({ writeDeps: writeDeps(bridge.bridge, { journal: (rec) => journal.push(rec) }) });
    try {
      const client = await h.connect();
      const listed = (await client.listTools()).tools.find((t) => t.name === 'dayglance_log_habit');
      expect(Object.keys(listed?.inputSchema.properties ?? {}).sort()).toEqual(['count', 'date', 'delta', 'habit_id', 'idempotency_key']);

      const r = await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1', delta: 1 } });
      expect(r.isError).toBeFalsy();
      expect(body(r)).toMatchObject({ habit: { id: 'h1', count: 3, met: false }, previous_count: 2 });
      // No date: today on the user's clock (NOW is 2026-10-04 in UTC).
      expect(bridge.calls[0]).toMatchObject({ method: 'log_habit', params: { habitId: 'h1', date: '2026-10-04', delta: 1 } });
      expect(journal[0]).toMatchObject({ tool: 'dayglance_log_habit', op: { kind: 'restore_habit_count', habitId: 'h1', before: 2, after: 3 } });

      await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1', date: '2026-10-01', count: 0 } });
      expect(bridge.calls[1]).toMatchObject({ params: { habitId: 'h1', date: '2026-10-01', count: 0 } });

      // The planner answers each of these, in its own words; none reaches the app.
      const both = await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1', delta: 1, count: 2 } });
      expect(body(both)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/exactly one of delta/) } });
      const neither = await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1' } });
      expect(body(neither)).toMatchObject({ error: { code: 'validation' } });
      const future = await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1', date: '2026-10-05', delta: 1 } });
      expect(body(future)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/after today/) } });
      const half = await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1', delta: 0.5 } });
      expect(body(half)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/^delta must be a whole number/) } });
      expect(bridge.calls).toHaveLength(2);

      // A replayed key answers from the store and asks the app nothing.
      await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1', delta: 1, idempotency_key: 'glass-1' } });
      const again = await client.callTool({ name: 'dayglance_log_habit', arguments: { habit_id: 'h1', delta: 1, idempotency_key: 'glass-1' } });
      expect(body(again)).toMatchObject({ replayed: true });
      expect(bridge.calls).toHaveLength(3);
    } finally {
      await h.close();
    }
  });

  it('set_energy: today by default, null clears, one row a day; a bad call is told the scale and never reaches the app', async () => {
    const bridge = fakeBridge({
      set_energy: (p) => {
        const { date, value } = p as { date: string; value: number | null };
        return {
          ok: true,
          data: { date, energy_score: value === null ? null : { value, source: 'mcp', set_at: null }, previous: null, changed: true },
          undo: { summary: `Set Energy for ${date}: none → ${value}`, op: { kind: 'restore_energy', date, before: null, after: value } },
        };
      },
    });
    const journal: unknown[] = [];
    const h = await start({ writeDeps: writeDeps(bridge.bridge, { journal: (rec) => journal.push(rec) }) });
    try {
      const client = await h.connect();
      const listed = (await client.listTools()).tools.find((t) => t.name === 'dayglance_set_energy');
      expect(Object.keys(listed?.inputSchema.properties ?? {}).sort()).toEqual(['date', 'idempotency_key', 'value']);
      expect(listed?.description).toMatch(/does not know any device's scale/);

      const r = await client.callTool({ name: 'dayglance_set_energy', arguments: { value: 74 } });
      expect(body(r)).toMatchObject({ date: '2026-10-04', energy_score: { value: 74, source: 'mcp' }, changed: true });
      expect(bridge.calls[0]).toMatchObject({ method: 'set_energy', params: { date: '2026-10-04', value: 74 } });
      expect(journal[0]).toMatchObject({ tool: 'dayglance_set_energy', op: { kind: 'restore_energy', date: '2026-10-04', before: null, after: 74 } });

      // History, and a day cleared.
      await client.callTool({ name: 'dayglance_set_energy', arguments: { value: 0, date: '2026-09-01' } });
      await client.callTool({ name: 'dayglance_set_energy', arguments: { value: null, date: '2026-09-02' } });
      expect(bridge.calls.slice(1).map((c) => c.params)).toMatchObject([{ date: '2026-09-01', value: 0 }, { date: '2026-09-02', value: null }]);

      for (const value of [101, -1, 74.5]) {
        const bad = await client.callTool({ name: 'dayglance_set_energy', arguments: { value } });
        expect(body(bad)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/^value must be a whole number from 0 to 100/) } });
      }
      const future = await client.callTool({ name: 'dayglance_set_energy', arguments: { value: 50, date: '2026-10-05' } });
      expect(body(future)).toMatchObject({ error: { code: 'validation', message: expect.stringMatching(/after today/) } });
      expect(bridge.calls).toHaveLength(3);
    } finally {
      await h.close();
    }
  });

  it('the reference documents the habit tools and the journal\'s habit_id', () => {
    expect(reference).toContain('### `dayglance_list_habits`');
    expect(reference).toContain('### `dayglance_create_habit`');
    expect(reference).toContain('### `dayglance_log_habit`');
    expect(reference).toContain('| `habit_id` | string | no |');
  });
});

// #2554: a calendar event the user marked as skipped crosses the wire marked,
// its time free in the frame it falls in.
describe('a skipped calendar event, over the wire (#2554)', () => {
  it('get_today marks it, counts its time as free, and the tools say what it means', async () => {
    const state = buildMcpReadState({
      tasks: [{ id: 'standup', title: 'Standup', date: TODAY, startTime: '01:00', duration: 60, completed: false, isAllDay: false, imported: true }],
      gtdFrames: [{ id: 'f1', label: 'Early', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '03:00', bufferMinutes: 0 }],
      skippedEvents: { [`${TODAY}|01:00|Standup`]: { skipped: true, at: `${TODAY}T00:00:00.000Z` } },
    }, { now: Date.parse(`${TODAY}T00:00:00Z`), timeZone: TZ });
    const bridge = fakeBridge({ get_day: (params) => handleMcpRequest(state, { method: 'get_day', params }) as RendererResult });
    const h = await start({ readDeps: readDeps(bridge.bridge) });
    try {
      const client = await h.connect();
      const data = body(await client.callTool({ name: 'dayglance_get_today', arguments: {} })) as { blocks: Array<Record<string, unknown>>; frames: Array<Record<string, unknown>> };
      expect(data.blocks[0]).toMatchObject({ id: 'standup', type: 'calendar_event', skipped: true });
      expect(data.frames[0]).toMatchObject({ available_minutes: 180 });
      const { tools } = await client.listTools();
      for (const name of ['dayglance_get_today', 'dayglance_get_day']) {
        expect(tools.find((t) => t.name === name)!.description).toContain('skipped: true');
      }
      expect(reference).toContain('**`skipped`');
    } finally {
      await h.close();
    }
  });
});

// #2278: a task that runs past midnight is the previous date's; the next
// date's get_day carries the part after midnight as a block marked
// continues_from, and the frames there are net of it. The renderer here
// answers with the real read model over a fixture state, so what crosses the
// wire is what the app would send.
describe('a task running past midnight, over the wire (#2278)', () => {
  const YESTERDAY = '2026-10-03';
  const state = buildMcpReadState({
    tasks: [
      { id: 'night', title: 'Night shift', date: YESTERDAY, startTime: '23:00', duration: 120, completed: false, isAllDay: false },
      { id: 'breakfast', title: 'Breakfast', date: TODAY, startTime: '08:00', duration: 30, completed: false, isAllDay: false },
    ],
    gtdFrames: [{ id: 'f1', label: 'Early', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '03:00', bufferMinutes: 0 }],
    // Read at 00:00, so the frame's hours have not yet elapsed.
  }, { now: Date.parse(`${TODAY}T00:00:00Z`), timeZone: TZ });
  let h: Harness;
  let bridge: ReturnType<typeof fakeBridge>;
  beforeAll(async () => {
    bridge = fakeBridge({ get_day: (params) => handleMcpRequest(state, { method: 'get_day', params }) as RendererResult });
    h = await start({ readDeps: readDeps(bridge.bridge) });
  });
  afterAll(() => h.close());

  it('get_today carries the continuation from 00:00, marked continues_from, and frames net of it', async () => {
    const client = await h.connect();
    const r = await client.callTool({ name: 'dayglance_get_today', arguments: {} });
    expect(r.isError).toBeFalsy();
    const data = body(r) as { blocks: Array<Record<string, unknown>>; frames: Array<Record<string, unknown>> };
    expect(data.blocks.map((b) => [b.id, b.start_time, b.duration_minutes, b.continues_from])).toEqual([
      ['night', '00:00', 60, YESTERDAY],
      ['breakfast', '08:00', 30, undefined],
    ]);
    expect(data.blocks[0]).toMatchObject({ type: 'task', title: 'Night shift', date: TODAY });
    expect(data.frames[0]).toMatchObject({ available_minutes: 120, available_slots: [{ start: '01:00', end: '03:00', minutes: 120 }] });
  });

  it('get_day on the start date reports the task once, with its full duration', async () => {
    const client = await h.connect();
    const r = await client.callTool({ name: 'dayglance_get_day', arguments: { date: YESTERDAY } });
    const data = body(r) as { blocks: Array<Record<string, unknown>> };
    expect(data.blocks).toEqual([expect.objectContaining({ id: 'night', date: YESTERDAY, start_time: '23:00', duration_minutes: 120 })]);
    expect(data.blocks[0]).not.toHaveProperty('continues_from');
  });

  it('the day tools tell the model what continues_from means', async () => {
    const client = await h.connect();
    const tools = (await client.listTools()).tools;
    for (const name of ['dayglance_get_today', 'dayglance_get_day']) {
      expect(tools.find((t) => t.name === name)!.description).toContain('continues_from');
    }
    // And the reference documents the field the server sends.
    expect(reference).toContain('`continues_from`');
  });
});

// #2278, phase 1 gaps: frame availability counts what get_day lists as
// blocks, recurring occurrences included (a recurring meeting in a frame used
// to read as free time), and the night before's occurrence still running
// after midnight. Through the real read model, as above.
describe('frames net of recurring occurrences, over the wire (#2278)', () => {
  const YESTERDAY = '2026-10-03';
  const state = buildMcpReadState({
    tasks: [],
    recurringTasks: [{
      id: 's1', title: 'Backup', startTime: '01:30', duration: 30, isAllDay: false,
      recurrence: { type: 'daily', startDate: '2026-09-01' },
      // Last night's ran late, into today.
      exceptions: { [YESTERDAY]: { startTime: '23:30', duration: 60 } },
    }],
    gtdFrames: [{ id: 'f1', label: 'Early', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '03:00', bufferMinutes: 0 }],
  }, { now: Date.parse(`${TODAY}T00:00:00Z`), timeZone: TZ });
  let h: Harness;
  beforeAll(async () => {
    const bridge = fakeBridge({ get_day: (params) => handleMcpRequest(state, { method: 'get_day', params }) as RendererResult });
    h = await start({ readDeps: readDeps(bridge.bridge) });
  });
  afterAll(() => h.close());

  it('get_today\'s frame is net of today\'s occurrence and of last night\'s piece', async () => {
    const client = await h.connect();
    const data = body(await client.callTool({ name: 'dayglance_get_today', arguments: {} })) as {
      blocks: Array<Record<string, unknown>>; frames: Array<Record<string, unknown>>;
    };
    expect(data.blocks.map((b) => [b.id, b.start_time, b.duration_minutes, b.continues_from])).toEqual([
      [`recurring-s1-${YESTERDAY}`, '00:00', 30, YESTERDAY],
      [`recurring-s1-${TODAY}`, '01:30', 30, undefined],
    ]);
    expect(data.frames[0]).toMatchObject({
      available_minutes: 120,
      available_slots: [{ start: '00:30', end: '01:30', minutes: 60 }, { start: '02:00', end: '03:00', minutes: 60 }],
    });
  });
});

// #2321: the session write journal read back over MCP. The writes go through
// the real write pipeline and land in a journal kept the way main.ts keeps it
// (appendEntry into a plain array); the read goes through the real listener.
describe('dayglance_list_mcp_writes, over the wire (#2321)', () => {
  // What the renderer's undo descriptors carry beside user data: the op kinds,
  // the schedule op's whole before-task with its bookkeeping (the transition
  // id IS the caller's idempotency key), all host-side metadata.
  const INTERNAL = 'internal-lastModified-2026';
  const journalScript: Script = {
    ...okScript,
    // The kinds the renderer really journals, so the read can describe them.
    create_task: (p) => {
      const { taskId, title } = p as { taskId: string; title: string };
      return { ok: true, data: { task: { id: taskId, title } }, undo: { summary: `Created task “${title}”`, op: { kind: 'remove_created', taskId } } };
    },
    schedule_task: (p) => {
      const { taskId, date, startTime } = p as { taskId: string; date: string; startTime: string };
      return {
        ok: true,
        data: { block: { id: taskId, title: 'Order shingles', date, start_time: startTime } },
        undo: {
          summary: `Scheduled “Order shingles” at ${date} ${startTime}`,
          op: { kind: 'restore_unscheduled', taskId, beforeTask: { id: taskId, title: 'Order shingles', priority: 2, transitionId: 'shingles-1', lastModified: INTERNAL } },
        },
      };
    },
    create_goal: (p) => ({
      ok: true,
      data: { goal: { id: (p as { goalId: string }).goalId, title: 'Home' } },
      undo: { summary: 'Created goal “Home”', op: { kind: 'remove_created_goal', goalId: (p as { goalId: string }).goalId } },
    }),
  };

  /** A harness whose journal is kept as main.ts keeps it, with a clock that ticks a minute per write. */
  async function journalHarness(over: { writes?: boolean; reads?: boolean } = {}) {
    const bridge = fakeBridge(journalScript);
    let entries: JournalEntry[] = [];
    const record = (rec: JournalRecord) => {
      entries = appendEntry(entries, rec, new Date(NOW + entries.length * 60_000).toISOString());
    };
    const h = await start({
      ...(over.reads === false ? {} : { readDeps: readDeps(bridge.bridge) }),
      writeDeps: writeDeps(bridge.bridge, { journal: record, includeWrites: () => over.writes !== false }),
      journalDeps: { entries: () => entries, timeZone: () => TZ },
    });
    return { h, bridge, entries: () => entries };
  }

  const list = async (client: Client, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name: 'dayglance_list_mcp_writes', arguments: args });
    // The raw wire text and the structured copy, for the leak assertions.
    const raw = `${(r.content as Array<{ text: string }>)[0]!.text}\n${JSON.stringify(r.structuredContent ?? null)}`;
    return { r, raw, data: body(r) as { items: Array<Record<string, unknown>>; total: number; truncated: boolean; next_cursor: string | null; timezone: string } };
  };

  it('reads back the writes this session made, newest first, without the undo op or anything in it', async () => {
    const { h, bridge, entries } = await journalHarness();
    try {
      const client = await h.connect();
      const created = await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'Order shingles', idempotency_key: 'shingles-1' } });
      const taskId = (body(created).task as { id: string }).id;
      await client.callTool({ name: 'dayglance_schedule_task', arguments: { task_id: taskId, start: '2026-10-05 09:00' } });
      await client.callTool({ name: 'dayglance_create_goal', arguments: { title: 'Home' } });
      expect(entries()).toHaveLength(3);
      const callsBefore = bridge.calls.length;

      const { r, raw, data } = await list(client);
      expect(r.isError).toBeFalsy();
      // A read of main-process state: the renderer is never asked.
      expect(bridge.calls).toHaveLength(callsBefore);
      expect(data).toMatchObject({ total: 3, truncated: false, next_cursor: null, timezone: TZ });
      expect(data.items.map((i) => i.tool)).toEqual(['dayglance_create_goal', 'dayglance_schedule_task', 'dayglance_create_task']);
      expect(data.items[1]).toEqual({
        at: { date: TODAY, time: '12:01' },
        tool: 'dayglance_schedule_task',
        summary: 'Scheduled “Order shingles” at 2026-10-05 09:00',
        task_id: taskId,
        changes: [
          { field: 'date', before: null },
          { field: 'start_time', before: null },
          { field: 'priority', before: 2 },
        ],
      });
      expect(data.items[2]).toEqual({ at: { date: TODAY, time: '12:00' }, tool: 'dayglance_create_task', summary: 'Created task “Order shingles”', task_id: taskId });
      expect(data.items[0]).toMatchObject({ goal_id: expect.any(String) });
      expect(r.structuredContent).toEqual(data);

      // Nothing of the descriptor crosses the wire: not the op, its kinds, the
      // before-task's bookkeeping, nor the idempotency key it carried.
      for (const leak of ['"op"', 'restore_unscheduled', 'remove_created', 'beforeTask', 'transitionId', 'lastModified', INTERNAL, 'shingles-1', 'idempotency', '"seq"']) {
        expect(raw, leak).not.toContain(leak);
      }
    } finally {
      await h.close();
    }
  });

  it('task_id narrows to that task\'s writes; an id nothing touched is an empty list, not an error', async () => {
    const { h } = await journalHarness();
    try {
      const client = await h.connect();
      const a = body(await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'Order shingles' } })).task as { id: string };
      await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'Call roofer' } });
      await client.callTool({ name: 'dayglance_schedule_task', arguments: { task_id: a.id, start: '2026-10-05 09:00' } });

      const { data } = await list(client, { task_id: a.id });
      expect(data.items.map((i) => [i.tool, i.task_id])).toEqual([['dayglance_schedule_task', a.id], ['dayglance_create_task', a.id]]);
      expect(data.total).toBe(2);

      const none = await list(client, { task_id: 'no-such-task' });
      expect(none.r.isError).toBeFalsy();
      expect(none.data).toMatchObject({ items: [], total: 0, truncated: false });
    } finally {
      await h.close();
    }
  });

  it('an empty journal is an empty list', async () => {
    const { h } = await journalHarness();
    try {
      const { r, data } = await list(await h.connect());
      expect(r.isError).toBeFalsy();
      expect(data).toEqual({ items: [], total: 0, truncated: false, next_cursor: null, timezone: TZ });
    } finally {
      await h.close();
    }
  });

  it('pages under the read tools\' cap: a limit above 200 is a validation error, and the cursor walks the rest', async () => {
    const { h } = await journalHarness();
    try {
      const client = await h.connect();
      for (const title of ['one', 'two', 'three']) await client.callTool({ name: 'dayglance_create_task', arguments: { title } });
      const tooMany = await list(client, { limit: 201 });
      expect(tooMany.r.isError).toBe(true);
      expect(tooMany.data).toMatchObject({ error: { code: 'validation' } });

      const first = await list(client, { limit: 2 });
      expect(first.data).toMatchObject({ total: 3, truncated: true });
      expect(first.data.next_cursor).toMatch(/^dgc1\./);
      const second = await list(client, { limit: 2, cursor: first.data.next_cursor });
      expect(second.data.items.map((i) => i.summary)).toEqual(['Created task “one”']);
      // The cursor is bound to its filter.
      const changed = await list(client, { limit: 2, cursor: first.data.next_cursor, task_id: 'x' });
      expect(changed.data).toMatchObject({ error: { code: 'validation' } });
    } finally {
      await h.close();
    }
  });

  it('rides the read tier: it answers in read-only mode, and is not registered without the read surface', async () => {
    const readOnly = await journalHarness({ writes: false });
    try {
      const client = await readOnly.h.connect();
      const refused = await client.callTool({ name: 'dayglance_create_task', arguments: { title: 'Nope' } });
      expect(body(refused)).toMatchObject({ error: { code: 'read_only_mode' } });
      const { r, data } = await list(client);
      expect(r.isError).toBeFalsy();
      expect(data).toMatchObject({ items: [], total: 0 });
    } finally {
      await readOnly.h.close();
    }

    const noReads = await journalHarness({ reads: false });
    try {
      const client = await noReads.h.connect();
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toContain('dayglance_create_task');
      expect(names).not.toContain('dayglance_list_mcp_writes');
      await expect(client.callTool({ name: 'dayglance_list_mcp_writes', arguments: {} })).rejects.toThrow(/not found/);
    } finally {
      await noReads.h.close();
    }
  });

  it('the description says what it is not: MCP writes only, this session, not the app\'s edits', async () => {
    const { h } = await journalHarness();
    try {
      const tool = (await (await h.connect()).listTools()).tools.find((t) => t.name === 'dayglance_list_mcp_writes')!;
      expect(tool.description).toMatch(/since dayGLANCE last started/);
      expect(tool.description).toMatch(/ONLY writes made over MCP/);
      expect(tool.description).toMatch(/Edits made in the dayGLANCE app, on other devices/);
      expect(tool.description).toMatch(/not a task's full history/);
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual(
        ['cursor', 'goal_id', 'habit_id', 'limit', 'project_id', 'series_id', 'subtask_id', 'task_id'],
      );
    } finally {
      await h.close();
    }
  });
});

// A task's plan history (original_plan, deferrals, plan_trail,
// plan_trail_omitted) rides the task output the read tools already return.
// Through the real read model over a fixture state, as above: a task that
// slipped carries the fields in wire form, a task never moved carries none.
describe('plan history on the task output, over the wire', () => {
  const MON = '2026-09-28';
  const WED = '2026-09-30';
  const FRI = '2026-10-02';
  const history = {
    originalPlan: { date: MON, startTime: '09:00', duration: 60 },
    deferrals: 4,
    planTrail: [
      { at: Date.parse('2026-09-28T10:15:00Z'), date: WED, startTime: '09:00' },
      { at: Date.parse('2026-09-30T11:00:00Z'), date: TODAY, startTime: '14:00' },
    ],
  };
  const state = buildMcpReadState({
    tasks: [
      { id: 'slid', title: 'Write the report', date: TODAY, startTime: '14:00', duration: 60, completed: false, isAllDay: false, ...history },
      { id: 'fresh', title: 'Call the bank', date: TODAY, startTime: '10:00', duration: 30, completed: false, isAllDay: false },
      // An imported feed event carrying the fields anyway: never reported on an event.
      { id: 'feed', title: 'Standup', date: TODAY, startTime: '09:00', duration: 15, completed: false, imported: true, ...history },
    ],
    unscheduledTasks: [
      { id: 'parked', title: 'Renew passport', date: null, startTime: null, completed: false, ...history, deferrals: 2, planTrail: [history.planTrail[0]] },
    ],
  }, { now: NOW, timeZone: TZ });
  const HISTORY_KEYS = ['original_plan', 'deferrals', 'plan_trail', 'plan_trail_omitted'];
  let h: Harness;
  beforeAll(async () => {
    const bridge = fakeBridge({
      get_day: (params) => handleMcpRequest(state, { method: 'get_day', params }) as RendererResult,
      list_unscheduled: (params) => handleMcpRequest(state, { method: 'list_unscheduled', params }) as RendererResult,
    });
    h = await start({ readDeps: readDeps(bridge.bridge) });
  });
  afterAll(() => h.close());

  it('get_today: the slipped task carries its history in wire form; the task never moved and the event carry none', async () => {
    const client = await h.connect();
    const data = body(await client.callTool({ name: 'dayglance_get_today', arguments: {} })) as { blocks: Array<Record<string, unknown>> };
    const byId = Object.fromEntries(data.blocks.map((b) => [b.id, b]));
    expect(byId.slid).toMatchObject({
      original_plan: { date: MON, start_time: '09:00', duration_minutes: 60 },
      deferrals: 4,
      plan_trail: [
        { moved_at: { date: MON, time: '10:15' }, date: WED, start_time: '09:00' },
        { moved_at: { date: WED, time: '11:00' }, date: TODAY, start_time: '14:00' },
      ],
      plan_trail_omitted: 2,
    });
    for (const id of ['fresh', 'feed']) {
      for (const key of HISTORY_KEYS) expect(byId[id], `${id} ${key}`).not.toHaveProperty(key);
    }
  });

  it('list_unscheduled_tasks: an inbox task keeps the history it gathered while scheduled', async () => {
    const client = await h.connect();
    const data = body(await client.callTool({ name: 'dayglance_list_unscheduled_tasks', arguments: {} })) as { items: Array<Record<string, unknown>> };
    expect(data.items).toEqual([expect.objectContaining({
      id: 'parked',
      original_plan: { date: MON, start_time: '09:00', duration_minutes: 60 },
      deferrals: 2,
      plan_trail: [{ moved_at: { date: MON, time: '10:15' }, date: WED, start_time: '09:00' }],
      plan_trail_omitted: 1,
    })]);
  });

  it('the task-reading tools tell the model the fields and their limits, and the reference documents them', async () => {
    const client = await h.connect();
    const tools = (await client.listTools()).tools;
    for (const name of ['dayglance_get_today', 'dayglance_get_day', 'dayglance_list_unscheduled_tasks', 'dayglance_list_project_tasks', 'dayglance_list_bucket_list']) {
      const description = tools.find((t) => t.name === name)!.description!;
      for (const key of HISTORY_KEYS) expect(description, `${name} ${key}`).toContain(key);
    }
    for (const key of HISTORY_KEYS) expect(reference).toContain(`\`${key}\``);
  });
});

// The MCP inbox holds to the app's Inbox (2026-11-27 field report: four tasks
// the app showed nowhere were listed as open here). Through the real read
// model over the state buildMcpReadState builds, so the schema, the argument
// resolution, the bridge filter and the read model are one path.
describe('the inbox over the wire matches the app\'s Inbox', () => {
  const state = buildMcpReadState({
    projects: [{ id: 'live', title: 'Live', status: 'active' }, { id: 'shelved', title: 'Shelved', status: 'archived' }],
    unscheduledTasks: [
      { id: 'plain', title: 'Plain', completed: false },
      { id: 'left-archived', title: 'Done and archived', completed: true, archived: true },
      { id: 'in-shelved', title: 'In an archived project', projectId: 'shelved', completed: false },
      { id: 'orphan', title: 'Project gone', projectId: 'gone', completed: false },
    ],
    recycleBin: [{ id: 'binned', title: 'In the bin', completed: false }],
  }, { now: NOW, timeZone: TZ });
  let h: Harness;
  beforeAll(async () => {
    const bridge = fakeBridge({
      list_unscheduled: (params) => handleMcpRequest(state, { method: 'list_unscheduled', params }) as RendererResult,
    });
    h = await start({ readDeps: readDeps(bridge.bridge) });
  });
  afterAll(() => h.close());

  const list = async (args: Record<string, unknown>) => {
    const client = await h.connect();
    return body(await client.callTool({ name: 'dayglance_list_unscheduled_tasks', arguments: args })) as { items: Array<Record<string, unknown>>; total: number };
  };

  it('by default: no archived task, nothing from an archived project, nothing from the bin; the orphan is standalone and flagged', async () => {
    const data = await list({});
    expect(data.items.map((i) => i.id)).toEqual(['plain', 'orphan']);
    expect(data.items[1]).toMatchObject({ project_id: 'gone', project_missing: true });
    expect((await list({ scope: 'standalone' })).items.map((i) => i.id)).toEqual(['plain', 'orphan']);
    expect((await list({ scope: 'project' })).total).toBe(0);
  });

  it('include_archived lists them, each marked', async () => {
    const data = await list({ include_archived: true });
    const byId = Object.fromEntries(data.items.map((i) => [i.id, i]));
    expect(Object.keys(byId).sort()).toEqual(['in-shelved', 'left-archived', 'orphan', 'plain']);
    expect(byId['left-archived'].archived).toBe(true);
    expect(byId['in-shelved'].project_archived).toBe(true);
  });

  it('the description names the exclusions, and the schema takes the argument', async () => {
    const client = await h.connect();
    const tool = (await client.listTools()).tools.find((t) => t.name === 'dayglance_list_unscheduled_tasks');
    expect(tool?.description).toContain('include_archived');
    expect(tool?.description).toContain('recycle bin');
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toContain('include_archived');
  });
});

describe('the listener itself', () => {
  let h: Harness;
  beforeAll(async () => {
    const bridge = fakeBridge(okScript);
    h = await start({ readDeps: readDeps(bridge.bridge) });
  });
  afterAll(() => h.close());

  it('a wrong token is one 401 with the bearer challenge, and the client cannot even initialize', async () => {
    const res = await fetch(h.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer nope' }, body: '{}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/Bearer/);
    const missing = await fetch(h.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
    expect(missing.status).toBe(401);
    await expect(h.connect('wrong-token')).rejects.toThrow();
  });

  it('any path but /mcp is 404 before auth runs', async () => {
    const res = await fetch(`http://127.0.0.1:${h.port}/`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(404);
  });

  it('a browser origin is refused by the DNS-rebinding guard', async () => {
    const res = await fetch(h.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}`, origin: 'https://evil.example' }, body: '{}' });
    expect(res.status).toBe(403);
  });

  it('refuses to start without a token or with port 0, loudly', async () => {
    const errors: string[] = [];
    const port = await freePort();
    expect(startMcpServer({ token: '', portOverride: port, log: () => {}, logError: (m) => errors.push(m) })).toBeNull();
    expect(startMcpServer({ token: TOKEN, portOverride: 0, log: () => {}, logError: (m) => errors.push(m) })).toBeNull();
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/no bearer token/);
    expect(errors[1]).toMatch(/port 0/);
  });
});
