// A BUSY frame (`frame.busy`) is time spoken for elsewhere, like a job whose
// tasks are not kept here. It has no free time (agenda-core's
// computeAvailableSlots), so nothing the app does by itself puts a task there.
// The user still can: a task dropped or typed into it stays where it was put.
// The field is absent, not false, on every other frame.

/** Whether the app may offer to fill this frame (Smart Schedule, the nudge, rescheduling). */
export const takesTasks = (frame) => !!frame?.enabled && !frame.busy;

/** A frame's name as its band on a timeline shows it: a busy one says so. */
export const frameBandLabel = (frame, t) => (frame.busy ? `${frame.label} · ${t('frames.busy')}` : frame.label);

const minutesOf = (time) => {
  const [h, m] = (time || '0:0').split(':').map(Number);
  return h * 60 + (m || 0);
};

/** The day's busy time as merged spans, in minutes and in order: [{ start, end }]. */
export function busySpans(frames) {
  const spans = (frames || [])
    .filter((f) => f.busy)
    .map((f) => ({ start: minutesOf(f.start), end: minutesOf(f.end) }))
    .filter((x) => x.end > x.start)
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const x of spans) {
    const last = out[out.length - 1];
    if (last && x.start <= last.end) last.end = Math.max(last.end, x.end);
    else out.push(x);
  }
  return out;
}

/**
 * A stretch with nothing scheduled, cut where busy time starts and ends:
 * [{ from, to, busy }], in order, covering all of it.
 */
export function splitAtBusy(from, to, spans) {
  const out = [];
  let at = from;
  for (const x of spans) {
    const start = Math.max(at, x.start);
    const end = Math.min(to, x.end);
    if (end <= start) continue;
    if (start > at) out.push({ from: at, to: start, busy: false });
    out.push({ from: start, to: end, busy: true });
    at = end;
  }
  if (at < to || out.length === 0) out.push({ from: at, to, busy: false });
  return out;
}

/**
 * Whether GLANCE and the day widget list a frame of a day still ahead: one
 * with free time or with tasks in it. A busy one always, having no free time
 * to go by: it is what the day is spent on.
 */
export const listsFrame = (frame, availableMinutes, taskCount) => !!frame.busy || availableMinutes > 0 || taskCount > 0;
