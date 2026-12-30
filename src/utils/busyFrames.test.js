import { describe, expect, it } from 'vitest';
import { frameBandLabel, takesTasks } from './busyFrames.js';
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
