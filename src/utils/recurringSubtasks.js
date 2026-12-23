// Re-export shim: the per-occurrence subtask rules live in
// @glance-apps/jobo-core (packages/jobo-core/src/recurringSubtasks.js),
// beside the JOBO day model that reads them. The code moved, the API did not.
export * from '@glance-apps/jobo-core/src/recurringSubtasks.js';
