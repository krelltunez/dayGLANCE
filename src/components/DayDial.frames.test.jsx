import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../locales.js';
import DayDial from './DayDial.jsx';
import { muteDialColor, muteDialFrameColor } from '../utils/dayDial.js';
import { FRAME_SCENARIOS, SCENARIO_DATE, SCENARIO_NOW, SCENARIO_WINDOW } from './dayDialFrameScenarios.js';

// The four frame preview scenarios, rendered: the enclosures on the ring, the
// hub's frame rows (only when nothing is running), and the Frames figure.

async function i18nEn() {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: 'en', fallbackLng: false,
    resources: { en: { translation: await loaders.en() } },
    interpolation: { escapeValue: false },
  });
  return i18n;
}

const render = (i18n, scenario, props = {}) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}>
    <DayDial
      dayTasks={scenario.dayTasks}
      frames={scenario.frames}
      dayWindow={SCENARIO_WINDOW}
      date={new Date(`${SCENARIO_DATE}T12:00:00`)}
      nowMin={SCENARIO_NOW}
      formatTime={(hhmm) => hhmm}
      use24HourClock
      {...props}
    />
  </I18nextProvider>,
);

// The enclosures: stroked, unfilled paths at the frame opacity.
const enclosures = (html) => Array.from(
  html.matchAll(/<path d="([^"]*)" fill="none" stroke="(#[0-9a-f]{6})" stroke-opacity="0.45" stroke-width="([^"]*)"/g),
).map(([, d, stroke, width]) => ({ d, stroke, width: Number(width) }));
const legendValue = (html, label) => {
  const m = html.match(new RegExp(`>${label}</div><div class="[^"]*">([^<]*)<`));
  return m ? m[1] : null;
};

describe('Day Dial frames', () => {
  it('task running: the frames draw, the hub keeps the task', async () => {
    const html = render(await i18nEn(), FRAME_SCENARIOS.running);
    const rings = enclosures(html);
    expect(rings.map((r) => r.stroke)).toEqual(['#3b82f6', '#f59e0b', '#f43f5e'].map(muteDialFrameColor));
    // The phone width: 1.2 of the widget spec's 22pt band, on this band's 85
    // units (the static render has no measured dial, so no pixel cap).
    expect(rings[0].width).toBeCloseTo((1.2 / 22) * 85, 5);
    expect(html).toContain('Monthly budget review');
    // No frame rows in the hub while a task runs (the option labels may say it).
    expect(html).not.toContain('text-[#4ec9b0]/75');
    expect(legendValue(html, 'Frames')).toMatch(/^\d+%$/);
  });

  it('nothing running: the hub speaks for the frame, at the standard mute', async () => {
    const html = render(await i18nEn(), FRAME_SCENARIOS.frameRows);
    expect(html).toContain('>Admin</span>');
    expect(html).toContain(`color:${muteDialColor('#f59e0b')}`);
    expect(html).toContain('14:00–17:45');
    // 17:18–17:45, the only free slot left in Admin once Expenses ends at 16:45 (+5m buffer).
    expect(html).toContain('27m available');
  });

  it('nested: the inner frame steps in one level', async () => {
    const rings = enclosures(render(await i18nEn(), FRAME_SCENARIOS.nested));
    expect(rings).toHaveLength(3);
    const [outer, inner] = rings;
    expect(inner.d).not.toBe(outer.d);
    // Outer radius of the nested one is 3.2/22 of the band inside the top level's.
    const firstRadius = (d) => Number(d.split(' A ')[1].split(' ')[0]);
    expect(firstRadius(outer.d) - firstRadius(inner.d)).toBeCloseTo((3.2 / 22) * 85, 5);
  });

  it('the inner outline lies on the wedges\' inner edge, the outer keeps its outer edge', async () => {
    const [top, nested] = enclosures(render(await i18nEn(), FRAME_SCENARIOS.nested));
    // dialSectorPath: the outer arc first, then the inner arc back.
    const outerRadius = (d) => Number(d.split(' A ')[1].split(' ')[0]);
    const innerRadius = (d) => Number(d.split(' A ')[2].split(' ')[0]);
    // The band starts at 300 and the sky strip stops there: the stroke's
    // inner edge is the band's, so no wedge reaches past it.
    expect(innerRadius(top.d) - top.width / 2).toBeCloseTo(300, 5);
    // The outer outline's outer edge is where the phone draws it; a thinner
    // stroke narrows from the inside.
    expect(outerRadius(top.d) + top.width / 2).toBeCloseTo(385 + (2 / 22) * 85 + ((1.2 / 22) * 85) / 2, 5);
    expect(innerRadius(nested.d) - innerRadius(top.d)).toBeCloseTo((3.2 / 22) * 85, 5);
  });

  it('frames are selectable: an outline to point at and a spoken option', async () => {
    const html = render(await i18nEn(), FRAME_SCENARIOS.frameRows);
    // A wide transparent stroke over each outline takes the pointer.
    expect((html.match(/stroke="transparent"[^>]*pointer-events="stroke"/g) || []).length).toBe(3);
    // And each is an option in the ring's listbox, among the blocks.
    expect(html).toContain('>Frames: Admin, 14:00 – 17:45, 27m available<');
    expect(html).toContain('>Frames: Deep work, 09:00 – 12:30<');
  });

  it('a frame at 0 %: drawn, the figure reads 0 %, all of it available', async () => {
    const html = render(await i18nEn(), FRAME_SCENARIOS.empty);
    expect(enclosures(html)).toHaveLength(1);
    expect(legendValue(html, 'Frames')).toBe('0%');
    expect(html).toContain('>Reading</span>');
    expect(html).toContain('1h 12m available');
  });

  it('a day without frames draws none and has no Frames entry', async () => {
    const html = render(await i18nEn(), { dayTasks: FRAME_SCENARIOS.frameRows.dayTasks, frames: null });
    expect(enclosures(html)).toHaveLength(0);
    expect(legendValue(html, 'Frames')).toBeNull();
    expect(html).not.toContain('available');
  });
});

describe('a busy frame on the dial', () => {
  const busy = { ...FRAME_SCENARIOS.empty, frames: FRAME_SCENARIOS.empty.frames.map((f) => ({ ...f, busy: true, slots: [] })) };
  it('is hatched, says Busy in the hub, and has no Frames figure', async () => {
    const i18n = await i18nEn();
    const html = render(i18n, busy);
    expect(html).toContain('data-busy-frame');
    expect(html).toMatch(/data-dial-busy[^>]*>Busy</);
    expect(html).toMatch(/Frames: Reading, [^"<]*, Busy/);
    expect(legendValue(html, 'Frames')).toBeNull();
    const plain = render(i18n, FRAME_SCENARIOS.empty);
    expect(plain).not.toContain('data-busy-frame');
    expect(plain).not.toContain('data-dial-busy');
  });
});
