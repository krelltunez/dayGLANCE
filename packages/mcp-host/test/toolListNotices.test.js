// @vitest-environment node
import { describe, it, expect } from 'vitest';
import net from 'node:net';
import { McpServer } from '@modelcontextprotocol/server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';
import {
  createToolListNotices, toolListFingerprint, toolListClientKey, TOOL_LIST_CHANGED, startMcpListener,
} from '../src/index.js';

// A per-request server never sent tools/list_changed, so a client kept the
// list it got before the app updated or a setting reshaped the surface (the
// energy argument a client could not see, 2026-12-21). The notice rides on a
// tool call's own response.

const TOKEN = 'notice-test-token-0123456789abcdef0123456789';
const tool = (name, fields, description = name) => ({ name, description, inputSchema: z.object(fields) });

describe('toolListFingerprint', () => {
  const base = [tool('a_tool', { x: z.string() }), tool('b_tool', {})];

  it('is stable under registration order', () => {
    expect(toolListFingerprint(base)).toBe(toolListFingerprint([...base].reverse()));
  });

  // MUTATION: fingerprint the names alone and the energy case passes unseen.
  it('changes with an argument, a description or a tool', () => {
    const fp = toolListFingerprint(base);
    expect(toolListFingerprint([tool('a_tool', { x: z.string(), energy: z.string().optional() }), base[1]])).not.toBe(fp);
    expect(toolListFingerprint([tool('a_tool', { x: z.string() }, 'other words'), base[1]])).not.toBe(fp);
    expect(toolListFingerprint([tool('a_tool', { x: z.string().describe('now described') }), base[1]])).not.toBe(fp);
    expect(toolListFingerprint([...base, tool('c_tool', {})])).not.toBe(fp);
  });
});

describe('createToolListNotices', () => {
  it('a client is stale until it lists, and again when the list changes', () => {
    const notices = createToolListNotices();
    expect(notices.isStale('ua:a', 'f1')).toBe(true);
    notices.listed('ua:a', 'f1');
    expect(notices.isStale('ua:a', 'f1')).toBe(false);
    expect(notices.isStale('ua:a', 'f2')).toBe(true);
    expect(notices.isStale('ua:b', 'f1')).toBe(true);
  });

  it('forgets the least recently listed client past its limit', () => {
    const notices = createToolListNotices({ maxClients: 2 });
    notices.listed('ua:a', 'f');
    notices.listed('ua:b', 'f');
    notices.listed('ua:a', 'f');
    notices.listed('ua:c', 'f');
    expect(notices.size).toBe(2);
    expect(notices.isStale('ua:b', 'f')).toBe(true);
    expect(notices.isStale('ua:a', 'f')).toBe(false);
  });

  it('keys a client by its User-Agent', () => {
    expect(toolListClientKey(new Request('http://x/', { headers: { 'user-agent': 'claude-code/2' } }))).toBe('ua:claude-code/2');
    expect(toolListClientKey(undefined)).toBe('ua:');
  });
});

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

/** A listener whose surface is `surface()`, instrumented with `notices`. */
async function listen(notices, surface) {
  const port = await freePort();
  const server = startMcpListener({
    name: 'Test', token: TOKEN, portOverride: port, log: () => {}, logError: () => {},
    createServer: async (ctx) => {
      const s = new McpServer({ name: 'Test', version: '0' });
      const attached = await notices.attach(s, ctx);
      for (const t of surface()) {
        s.registerTool(t.name, { description: t.description, inputSchema: t.inputSchema }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
      }
      attached.registered();
      return s;
    },
  });
  await new Promise((resolve) => server.once('listening', resolve));
  return { port, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

async function connect(port, agent = 'client-a/1') {
  const client = new Client({ name: 'c', version: '0' });
  const seen = { notices: 0 };
  client.setNotificationHandler(TOOL_LIST_CHANGED, () => { seen.notices += 1; });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${TOKEN}`, 'user-agent': agent } },
  }));
  return { client, seen };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('tools/list_changed over the wire', () => {
  it('a current client hears nothing; a change reaches it on its next call; listing again makes it current', async () => {
    let withEnergy = false;
    const notices = createToolListNotices();
    const host = await listen(notices, () => [tool('update', withEnergy ? { id: z.string(), energy: z.string().optional() } : { id: z.string() })]);
    try {
      const { client, seen } = await connect(host.port);
      await client.listTools();
      await client.callTool({ name: 'update', arguments: { id: '1' } });
      await settle();
      expect(seen.notices).toBe(0);

      withEnergy = true; // the app updated, or a setting reshaped the surface
      await client.callTool({ name: 'update', arguments: { id: '1' } });
      await settle();
      expect(seen.notices).toBe(1);
      // Told again until it lists: a missed notice is not the end of it.
      await client.callTool({ name: 'update', arguments: { id: '1' } });
      await settle();
      expect(seen.notices).toBe(2);

      const { tools } = await client.listTools();
      expect(Object.keys(tools[0].inputSchema.properties)).toContain('energy');
      await client.callTool({ name: 'update', arguments: { id: '1' } });
      await settle();
      expect(seen.notices).toBe(2);
      await client.close();
    } finally {
      await host.close();
    }
  });

  // An app update is a new process: nothing is remembered, so a client that
  // listed before the restart is told on its first call after it.
  it('a client this process has never seen list is told once', async () => {
    const notices = createToolListNotices();
    const host = await listen(notices, () => [tool('ping', {})]);
    try {
      const { client, seen } = await connect(host.port);
      await client.callTool({ name: 'ping', arguments: {} });
      await settle();
      expect(seen.notices).toBe(1);
      await client.listTools();
      await client.callTool({ name: 'ping', arguments: {} });
      await settle();
      expect(seen.notices).toBe(1);
      await client.close();
    } finally {
      await host.close();
    }
  });

  it('two clients are tracked apart', async () => {
    let version = 1;
    const notices = createToolListNotices();
    const host = await listen(notices, () => [tool('ping', {}, `v${version}`)]);
    try {
      const a = await connect(host.port, 'desktop-bridge/1');
      const b = await connect(host.port, 'claude-code/2');
      await a.client.listTools();
      await b.client.listTools();
      version = 2;
      await a.client.listTools(); // a lists again on its own
      await a.client.callTool({ name: 'ping', arguments: {} });
      await b.client.callTool({ name: 'ping', arguments: {} });
      await settle();
      expect(a.seen.notices).toBe(0);
      expect(b.seen.notices).toBe(1);
      await a.client.close();
      await b.client.close();
    } finally {
      await host.close();
    }
  });
});
