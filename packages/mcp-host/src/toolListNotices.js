// Telling a connected client that its tool list is out of date.
//
// A client lists the tools once per connection and keeps that list: the
// names, the descriptions and the argument schemas a model reads before it
// calls anything. It lists again when the server sends
// notifications/tools/list_changed, which the SDK advertises for every server
// (`tools.listChanged: true`). A GLANCE listener builds a fresh server per
// request (listener.js), so nothing ever sent it: a client that listed before
// the app updated, or before a setting reshaped the surface (multi-user mode,
// the write and calendar consent tiers), kept the old list for as long as it
// stayed connected. That is how a client was left reading dayglance_update_task
// without `energy` while the app it was talking to took one (#2613's energy,
// reported 2026-12-21). The SDK strips any argument a schema does not declare
// before the handler runs, so the write succeeding showed the server's schema
// had it; the client's copy did not.
//
// A notification can still ride on a response: a tools/call answered as an
// event stream may carry messages before its result, and the MCP bridge
// relays every one of them. So the host remembers, per client, the fingerprint
// of the list that client was last given, and a tool call from a client whose
// fingerprint is not the current one carries tools/list_changed ahead of its
// result. The client lists again and is current from its next call on. A
// client this process has never seen list is taken to be out of date, which is
// what makes an app update reach it: after a restart every client is told
// once, and a client that was current only lists one extra time.
//
// Clients are told apart by their User-Agent: the 2025-era transport is
// stateless here, with no session id. Two clients sending the same agent
// string share one record, so after one of them lists again the other is no
// longer told. That costs a stale list until it reconnects, never a wrong
// answer: the arguments it sends are still checked against the live schema.

import { createHash } from 'node:crypto';

export const TOOL_LIST_CHANGED = 'notifications/tools/list_changed';
export const DEFAULT_TRACKED_CLIENTS = 64;

/** A tool's argument schema as JSON Schema, through Standard Schema, so any validator library works. */
function argumentSchemaJson(inputSchema) {
  const standard = inputSchema?.['~standard'];
  if (standard?.jsonSchema?.input) {
    try {
      return standard.jsonSchema.input({ target: 'draft-2020-12' });
    } catch {
      // A schema the converter cannot express: its vendor and the field names
      // still change when the arguments do.
    }
  }
  if (inputSchema && typeof inputSchema === 'object' && inputSchema.shape) return { fields: Object.keys(inputSchema.shape).sort() };
  return inputSchema ?? null;
}

/**
 * The fingerprint of a tool list: names, descriptions and argument schemas,
 * in name order, hashed. Two lists a model would read differently differ here.
 *
 * @param {Array<{ name: string, description?: string, inputSchema?: unknown }>} tools
 */
export function toolListFingerprint(tools) {
  const canonical = [...tools]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((t) => [t.name, t.description ?? '', argumentSchemaJson(t.inputSchema)]);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Who is asking, as far as a stateless request says: its User-Agent. */
export function toolListClientKey(request) {
  const agent = request?.headers?.get?.('user-agent');
  return agent ? `ua:${agent}` : 'ua:';
}

/** The JSON-RPC method of a request body, without consuming it; null for a batch or an unreadable body. */
async function methodOf(request) {
  if (!request || typeof request.clone !== 'function') return null;
  try {
    const body = await request.clone().json();
    return body && !Array.isArray(body) && typeof body.method === 'string' ? body.method : null;
  } catch {
    return null;
  }
}

/**
 * The record of which list each client was last given, for one listener's
 * lifetime. `attach` instruments one per-request server: call it before the
 * tools are registered, and call `registered()` on its result after.
 *
 * @param {{ maxClients?: number }} [options]  the most clients remembered; the least recently listed is forgotten first
 */
export function createToolListNotices({ maxClients = DEFAULT_TRACKED_CLIENTS } = {}) {
  /** clientKey -> the fingerprint of the list it was last given; Map order is listing order. */
  const listed = new Map();

  const remember = (key, fingerprint) => {
    listed.delete(key);
    listed.set(key, fingerprint);
    while (listed.size > maxClients) listed.delete(listed.keys().next().value);
  };

  return {
    /** Whether a client's list differs from `fingerprint`, or it has never listed. */
    isStale(key, fingerprint) {
      return listed.get(key) !== fingerprint;
    },
    /** That a client was given the list with this fingerprint. */
    listed(key, fingerprint) {
      remember(key, fingerprint);
    },
    /** How many clients are remembered. */
    get size() {
      return listed.size;
    },

    /**
     * Instrument the server one request builds.
     *
     * @param {{ registerTool: Function }} server  an McpServer, before any tool is registered
     * @param {{ requestInfo?: Request }} ctx  the factory's request context
     */
    async attach(server, ctx) {
      const key = toolListClientKey(ctx?.requestInfo);
      const method = await methodOf(ctx?.requestInfo);
      const defs = [];
      let fingerprint = null;
      const current = () => (fingerprint ??= toolListFingerprint(defs));
      const register = server.registerTool.bind(server);
      server.registerTool = (name, config, callback) => {
        defs.push({ name, description: config?.description, inputSchema: config?.inputSchema });
        fingerprint = null;
        // The callback's last argument is the request context, whether or not
        // the tool takes arguments.
        const wrapped = async (...args) => {
          if (listed.get(key) !== current()) {
            const notify = args[args.length - 1]?.mcpReq?.notify;
            if (typeof notify === 'function') {
              try {
                await notify({ method: TOOL_LIST_CHANGED });
              } catch {
                // A notice that cannot be sent never costs the call itself.
              }
            }
          }
          return callback(...args);
        };
        return register(name, config, wrapped);
      };
      return {
        key,
        method,
        /** Call once every tool is registered: a tools/list request is the client being given this list. */
        registered() {
          if (method === 'tools/list') remember(key, current());
          return current();
        },
      };
    },
  };
}
