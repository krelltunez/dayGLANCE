// A BUSY frame (`frame.busy`) is time spoken for elsewhere, like a job whose
// tasks are not kept here. It has no free time (agenda-core's
// computeAvailableSlots), so nothing the app does by itself puts a task there.
// The user still can: a task dropped or typed into it stays where it was put.
// The field is absent, not false, on every other frame.

/** Whether the app may offer to fill this frame (Smart Schedule, the nudge, rescheduling). */
export const takesTasks = (frame) => !!frame?.enabled && !frame.busy;

/** A frame's name as its band on a timeline shows it: a busy one says so. */
export const frameBandLabel = (frame, t) => (frame.busy ? `${frame.label} · ${t('frames.busy')}` : frame.label);
