import React from 'react';
import { describe, it, expect } from 'vitest';
import { create } from 'react-test-renderer';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import NowLineMarker, { NOW_DOT_CLASS, NOW_LINE_CLASS } from './NowLineMarker.jsx';
import { TASK_COLORS } from '../utils/colorUtils.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(path.join(here, rel), 'utf8');

// The contrast edge (#2467): a ring in the panel's background colour, both themes.
const EDGE = ['ring-1', 'ring-white', 'dark:ring-gray-800'];
const classes = (node) => node.props.className.split(/\s+/);
const hasEdge = (node) => EDGE.every((c) => classes(node).includes(c));
const parts = (el) => create(el).root.find((n) => n.props['data-now-line']).children;

describe('NowLineMarker (#2467)', () => {
  it('shares its red with the palette Red swatch, which is why it needs an edge', () => {
    expect(TASK_COLORS.some((c) => c.class === 'bg-red-500')).toBe(true);
    expect(NOW_DOT_CLASS).toContain('bg-red-500');
    expect(NOW_LINE_CLASS).toContain('bg-red-500');
  });

  it('draws the dot and the line with a contrasting edge', () => {
    const [dot, line] = parts(<NowLineMarker />);
    expect(dot.props['data-now-dot']).toBe(true);
    expect(hasEdge(dot)).toBe(true);
    expect(classes(line)).toContain('bg-red-500');
    expect(hasEdge(line)).toBe(true);
  });

  it("keeps the dot's width without drawing it for a spacer", () => {
    const [spacer, line] = parts(<NowLineMarker dot="spacer" />);
    expect(classes(spacer)).not.toContain('bg-red-500');
    expect(classes(spacer)).toContain('w-2');
    expect(hasEdge(line)).toBe(true);
  });

  // Seven call sites have to move together; a timeline drawing its own red
  // line would bring the bug back for that view only.
  const TIMELINES = [
    'DayView.jsx',
    'TimeGrid.jsx',
    'WeekView.jsx',
    'MobileTimeGrid.jsx',
    'jobo/DoColumn.jsx',
    'jobo/MobileJoboView.jsx',
  ];
  it.each(TIMELINES)('%s draws its now line through NowLineMarker', (file) => {
    const src = read(file);
    expect(src).toMatch(/<NowLineMarker\b/);
    expect(src).not.toMatch(/h-0\.5 bg-red-500/);
    expect(src).not.toMatch(/w-2 h-2 bg-red-500 rounded-full/);
  });
});
