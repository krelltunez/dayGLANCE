// The `energy` argument of the task writes (#2613): create_task,
// update_task and update_recurring_task take it the same way. A block is
// either effort or restore (the app's energy axis, agenda-core energy.js);
// a value set here is the user's override, as the card's leaf and the context
// menu store it. Left out, a create takes the project's New task default or
// none, and an edit keeps what is there; "energy" in clear_fields removes the
// override, and the title decides again.
//
// Checked here rather than with a zod enum (CLAUDE.md, MCP transport suite):
// the schema stays a plain string so a wrong value gets this message, which
// says what the two values mean, instead of the SDK's generic one.

export type TaskEnergy = 'effort' | 'restore';

export type EnergyArgResult =
  | { ok: true; energy: TaskEnergy | undefined }
  | { ok: false; code: 'validation'; message: string };

/** Validate an `energy` argument; undefined passes through as "not given". */
export function parseEnergyArg(energy: unknown): EnergyArgResult {
  if (energy === undefined) return { ok: true, energy: undefined };
  if (energy === 'effort' || energy === 'restore') return { ok: true, energy };
  return {
    ok: false,
    code: 'validation',
    message:
      `energy must be "effort" (work, meetings, errands) or "restore" (meals, movement, rest), got ${JSON.stringify(energy)}. ` +
      'Leave it out to keep the current value; name "energy" in clear_fields to let the title decide again.',
  };
}
