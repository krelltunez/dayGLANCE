import { describe, it, expect } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';
import { createWriteGate, createIdempotencyStore } from '@glance-apps/mcp-host';
import { registerReadTools, type ReadToolDeps } from '@glance-apps/dayglance-mcp';
import { registerWriteTools, type WriteToolDeps } from './mcpWriteTools.js';
import { registerJournalReadTool, type JournalReadDeps } from './mcpJournalRead.js';

// Every tool's published schema against what its handler reads. The SDK
// parses arguments with the schema before the handler runs and STRIPS any
// key the schema does not declare, so:
//   - a key a handler reads but the schema leaves out never arrives: the
//     feature is dead on the wire while its unit tests (which call the
//     planner directly) pass, and a client reading the schema is never told
//     the argument exists;
//   - a key the schema declares but no handler reads is accepted and
//     silently ignored.
// Both are the same mistake from opposite sides. Each handler is called with
// a proxy that records the keys it reads, twice: once empty (the planners
// destructure their arguments up front) and once with a valid sample for
// every declared key, so a planner that stops at its first invalid field
// still reads the rest. Run under both multi-user settings, since the
// assignee fields exist only while it is on.
//
// One exception, by rule rather than by list: a field the schema declares
// only under the OTHER multi-user setting may be read to be refused (the
// planners reject assignee_id with multi-user off). Anything else read but
// undeclared fails.

type Callback = (args: unknown, ctx: unknown) => unknown;
interface Registered { name: string; shape: Record<string, unknown>; cb: Callback }

function registered(multiUser: boolean): Registered[] {
  const tools: Registered[] = [];
  const server = {
    registerTool: (name: string, def: { inputSchema?: { shape?: Record<string, unknown> } }, cb: Callback) => {
      tools.push({ name, shape: def.inputSchema?.shape ?? {}, cb });
    },
    registerResource: () => {},
  } as unknown as McpServer;
  // The clock moves on with each call, so the write limit never stands between
  // a tool and its planner, however many tools there are.
  let clock = 0;
  const bridge = { request: async () => ({ ok: true, data: {} }), ping: async () => true, dispose() {} };
  registerReadTools(server, {
    bridge, now: () => Date.parse('2030-03-12T12:00:00Z'), timeZone: () => 'UTC',
    includeNativeEvents: () => false, multiUserEnabled: () => multiUser,
  } as unknown as ReadToolDeps);
  registerJournalReadTool(server, { entries: () => [], timeZone: () => 'UTC' } as unknown as JournalReadDeps);
  registerWriteTools(server, {
    bridge, gate: createWriteGate({ now: () => (clock += 60_000) }), store: createIdempotencyStore({ now: () => 0 }), token: () => 'tok',
    includeWrites: () => true, noteMcpWrite: () => {}, onWritesDisabled: () => {}, multiUserEnabled: () => multiUser,
    now: () => Date.parse('2030-03-12T12:00:00Z'), timeZone: () => 'UTC', journal: () => {},
  } as unknown as WriteToolDeps);
  return tools;
}

/** A valid value for a declared field, by its name: what a client would send. */
const SAMPLE: Record<string, unknown> = {
  date: '2030-03-14', start: '2030-03-14 09:00', start_time: '09:00', start_date: '2030-03-14',
  target_date: '2030-04-01', deadline: '2030-03-20', week_of: '2030-03-14',
  duration_minutes: 30, priority: 1, target: 3, value: 74, count: 2, delta: 1, limit: 10,
  scope: 'series', status: 'active', task_order: 'manual', energy: 'effort', type: 'do_more',
  icon: 'Target', color: 'blue', unit: 'glasses', days_of_week: ['mon'],
  clear_fields: [], assignee_ids: ['u1'], completed: true, all_day: false, include_archived: true,
  include_completed: true, repeat: { frequency: 'weekly' },
};
const sampleFor = (key: string): unknown => (key in SAMPLE ? SAMPLE[key] : 'x1');

async function keysRead(cb: Callback, args: Record<string, unknown>): Promise<Set<string>> {
  const read = new Set<string>();
  const note = (k: string | symbol) => { if (typeof k === 'string' && k !== 'then') read.add(k); };
  const proxy = new Proxy(args, {
    get: (target, k) => { note(k); return Reflect.get(target, k); },
    has: (target, k) => { note(k); return Reflect.has(target, k); },
  });
  const ctx = { mcpReq: { id: 1, method: 'tools/call', notify: async () => {} } };
  await cb(proxy, ctx);
  return read;
}

describe('every tool\'s schema declares exactly the arguments its handler reads', () => {
  const both = { false: registered(false), true: registered(true) };
  const declaredUnder = (multiUser: boolean, name: string) =>
    new Set(Object.keys(both[String(multiUser) as 'false' | 'true'].find((t) => t.name === name)?.shape ?? {}));

  it('covers the whole surface, reads and writes', () => {
    const names = both.true.map((t) => t.name);
    expect(names).toContain('dayglance_update_task');
    expect(names).toContain('dayglance_get_today');
    expect(names).toContain('dayglance_list_mcp_writes');
    expect(names.length).toBeGreaterThan(20);
  });

  describe.each([false, true])('multi-user %s', (multiUser) => {
    it.each(both[String(multiUser) as 'false' | 'true'].map((t) => [t.name, t] as const))('%s', async (_name, tool) => {
      const declared = new Set(Object.keys(tool.shape));
      const read = new Set([
        ...await keysRead(tool.cb, {}),
        ...await keysRead(tool.cb, Object.fromEntries([...declared].map((k) => [k, sampleFor(k)]))),
      ]);
      const gatedElsewhere = declaredUnder(!multiUser, tool.name);
      const readNotDeclared = [...read].filter((k) => !declared.has(k) && !gatedElsewhere.has(k));
      const declaredNotRead = [...declared].filter((k) => !read.has(k));
      expect({ readNotDeclared, declaredNotRead }).toEqual({ readNotDeclared: [], declaredNotRead: [] });
    });
  });
});
