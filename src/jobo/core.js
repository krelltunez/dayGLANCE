// Re-export shim: JOBO's record rules live in @glance-apps/jobo-core
// (packages/jobo-core/src/core.js), shared with the MCP read surface.
// Every existing importer keeps this path; the code moved, the API did not.
export * from '@glance-apps/jobo-core/src/core.js';
