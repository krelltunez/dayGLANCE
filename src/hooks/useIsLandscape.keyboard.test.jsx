import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act } from 'react-test-renderer';
import useIsLandscape from './useIsLandscape.js';

// An iPad held sideways, dayGLANCE in a window taller than wide.
let seen;
let renderer;
let win;
let doc;
const Probe = () => { seen = useIsLandscape(); return null; };
const resize = (innerWidth, innerHeight) => act(() => {
  Object.assign(win, { innerWidth, innerHeight });
  win.dispatchEvent(new Event('resize'));
});
const typeInAField = () => { doc.activeElement = { tagName: 'INPUT', type: 'text' }; };

beforeEach(() => {
  win = Object.assign(new EventTarget(), {
    innerWidth: 800, innerHeight: 980, screen: { orientation: { type: 'landscape-primary' } },
  });
  doc = { activeElement: null };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  act(() => { renderer = TestRenderer.create(<Probe />); });
});

afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

describe('useIsLandscape and the keyboard', () => {
  it('keeps the layout when the keyboard takes the height', () => {
    typeInAField();
    resize(800, 560);
    expect(seen).toBe(false);
    resize(800, 980);
    expect(seen).toBe(false);
  });

  it('still follows a window made wider while a field has the focus', () => {
    typeInAField();
    resize(1100, 600);
    expect(seen).toBe(true);
  });

  it('still follows a window made shorter with no field in focus', () => {
    resize(800, 560);
    expect(seen).toBe(true);
  });
});
