import { describe, expect, it } from 'vitest';
import { busySpans, frameBandLabel, listsFrame, splitAtBusy, takesTasks } from './busyFrames.js';
import { frameBandBackground, frameColorBg } from './colorUtils.js';
import { weeklyFrameInstances } from './weeklyFrameInstances.js';

describe('busy frames', () => {
  const f = { id: 'x', label: 'Office', enabled: true, days: [1], start: '09:00', end: '17:00', color: 'bg-blue-200' };
  it('take no tasks from the app', () => {
    expect([f, { ...f, busy: true }, { ...f, enabled: false }].filter(takesTasks)).toEqual([f]);
  });
  it('are named and hatched as busy, others drawn as before', () => {
    expect(frameBandLabel({ ...f, busy: true }, () => 'Busy')).toBe('Office · Busy');
    expect(frameBandLabel(f, () => 'Busy')).toBe('Office');
    for (const dark of [true, false]) {
      expect(frameBandBackground(f, dark)).toBe(frameColorBg(f.color, dark));
      expect(frameBandBackground({ ...f, busy: true }, dark)).toMatch(/^repeating-linear-gradient\(135deg, rgba\([\d,]+,0\.1\d\) /);
    }
  });
  it('are no capacity in the weekly review', () => {
    expect([...weeklyFrameInstances([f, { ...f, id: 'job', busy: true }], ['2026-09-21']).keys()]).toEqual(['x']);
  });
});

describe('busy time in a day', () => {
  const frame = (start, end, busy = true) => ({ start, end, ...(busy ? { busy } : {}) });
  it('is the busy frames alone, merged', () => {
    expect(busySpans([frame('13:00', '17:00'), frame('07:00', '08:00', false), frame('09:00', '12:00'), frame('11:00', '12:30')]))
      .toEqual([{ start: 540, end: 750 }, { start: 780, end: 1020 }]);
    expect(busySpans(undefined)).toEqual([]);
  });
  it('cuts a stretch where it starts and ends, losing none of it', () => {
    const spans = [{ start: 540, end: 750 }, { start: 780, end: 1020 }];
    expect(splitAtBusy(480, 800, spans)).toEqual([
      { from: 480, to: 540, busy: false }, { from: 540, to: 750, busy: true },
      { from: 750, to: 780, busy: false }, { from: 780, to: 800, busy: true },
    ]);
    expect(splitAtBusy(600, 700, spans)).toEqual([{ from: 600, to: 700, busy: true }]);
    expect(splitAtBusy(1020, 1100, spans)).toEqual([{ from: 1020, to: 1100, busy: false }]);
  });
  it('is listed though it has no free time and no tasks', () => {
    expect([listsFrame({ busy: true }, 0, 0), listsFrame({}, 0, 0), listsFrame({}, 5, 0), listsFrame({}, 0, 1)]).toEqual([true, false, true, true]);
  });
});
