import { readdirSync, readFileSync } from 'node:fs';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSideways, SHORT_MAX_HEIGHT, SIDEWAYS_RATIO } from './viewport.js';
import { holdLayout } from './layoutHold.js';
import { isLandscapeNow, isSidewaysNow } from '../hooks/useIsLandscape.js';
import useDeviceType from '../hooks/useDeviceType.js';
import useViewportResize from '../hooks/useViewportResize.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

// A window that can be resized: what the hooks read, and its resize event.
let resizeTo;
beforeEach(() => {
  const win = new EventTarget();
  Object.assign(win, {
    innerWidth: 393, innerHeight: 873,
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { maxTouchPoints: 0 });
  vi.stubGlobal('screen', { width: 1092, height: 984 });
  resizeTo = (width, height) => {
    win.innerWidth = width;
    win.innerHeight = height;
    win.dispatchEvent(new Event('resize'));
  };
});
afterEach(() => vi.unstubAllGlobals());

describe('the short viewport', () => {
  it('is the same height in the stylesheet as in the code', () => {
    const heights = [...read('src/index.css').matchAll(/@media \(max-height: (\d+)px\)/g)].map((m) => Number(m[1]));
    expect(heights).toEqual([SHORT_MAX_HEIGHT]);
  });

  it('is not an ordinary small phone, and is a Communicator', () => {
    expect(SHORT_MAX_HEIGHT).toBeGreaterThan(465);
    expect(SHORT_MAX_HEIGHT).toBeLessThan(550);
  });
});

describe('a phone on its side', () => {
  const win = (innerWidth, innerHeight, type = 'landscape-primary') => ({ innerWidth, innerHeight, screen: { orientation: { type } } });

  it('is clearly wider than tall', () => {
    expect(isSideways(812, 375)).toBe(true);
    expect(isSidewaysNow(win(812, 375))).toBe(true);
  });

  it('is not a near-square cover screen, which is landscape all the same', () => {
    expect(isLandscapeNow(win(412, 365))).toBe(true);
    expect(isSidewaysNow(win(412, 365))).toBe(false);
  });

  it('is not a phone held upright with the keyboard up (#2258)', () => {
    expect(isSidewaysNow(win(400, 200, 'portrait-primary'))).toBe(false);
  });

  // The iPhone Duo, unfolded in landscape: the device says landscape and the
  // page above the keyboard is wide, but the screen itself is nearly square.
  it('is not an unfolded Duo with the keyboard up, whichever screen it reports', () => {
    const duo = (width, height) => ({
      innerWidth: 867, innerHeight: 337, screen: { width, height, orientation: { type: 'landscape-primary' } },
    });
    expect(isSidewaysNow(duo(951, 669))).toBe(false);
    expect(isSidewaysNow(duo(669, 951))).toBe(false);
    expect(isSidewaysNow(duo(466, 678))).toBe(false);
  });

  it('is an ordinary phone turned, though its screen reports upright figures', () => {
    expect(isSidewaysNow({
      innerWidth: 844, innerHeight: 390, screen: { width: 390, height: 844, orientation: { type: 'landscape-primary' } },
    })).toBe(true);
  });
});

describe('the Android shell', () => {
  // A screen it lets turn must never meet the "rotate your device" cover.
  it('stops holding portrait at the ratio where the rotate cover starts', () => {
    const kotlin = read('dayglance-android/app/src/main/java/com/dayglance/app/ScreenShape.kt');
    expect(Number(kotlin.match(/PHONE_MIN_RATIO = ([\d.]+)/)[1])).toBe(SIDEWAYS_RATIO);
  });

  // An older WebView does not report the status bar in env().
  it('is asked for the status bar through --dg-safe-top everywhere', () => {
    const files = readdirSync(new URL('../', import.meta.url), { recursive: true })
      .filter((f) => /\.(jsx?|css)$/.test(f) && !/\.test\./.test(f));
    const raw = files.filter((f) => read(`src/${f}`).includes('env(safe-area-inset-top'));
    expect(raw).toEqual(['index.css']);
    expect(read('src/index.css').match(/: [^;]*env\(safe-area-inset-top/g)).toHaveLength(1);
  });
});

describe('the iOS shell', () => {
  it('keeps the page beside the camera strip and above the keyboard', () => {
    const swift = read('dayglance-ios/DayGlance/ContentView.swift');
    expect(swift).toMatch(/WebView\(\)\s*(\/\/.*\s*)*\.ignoresSafeArea\(\.container, edges: \.vertical\)/);
  });

  it('takes the keyboard for no fold, unless asked', () => {
    window.DayGlanceIOS = true;
    const [closes, reveals] = [vi.fn(), vi.fn()];
    const Probe = () => { useViewportResize(true, closes); useViewportResize(true, reveals, { keyboard: true }); return null; };
    act(() => { create(<Probe />); });
    resizeTo(393, 516);
    expect(closes).not.toHaveBeenCalled();
    expect(reveals).toHaveBeenCalledTimes(1);
    resizeTo(867, 516);
    expect(closes).toHaveBeenCalledTimes(1);
    expect(reveals).toHaveBeenCalledTimes(2);
  });
});

describe('a fold', () => {
  // The size is handled in place, so the page is not reloaded and what was
  // open or half typed stays.
  it('does not recreate the Android activity', () => {
    const manifest = read('dayglance-android/app/src/main/AndroidManifest.xml');
    const changes = manifest.match(/android:name="\.MainActivity"[\s\S]*?android:configChanges="([^"]+)"/)[1].split('|');
    expect(changes).toEqual(expect.arrayContaining(['screenSize', 'smallestScreenSize', 'screenLayout', 'density', 'orientation', 'keyboard']));
  });

  it('calls back on a change of size only, and only while active', () => {
    const onResize = vi.fn();
    const Probe = ({ active }) => { useViewportResize(active, onResize); return null; };
    let renderer;
    act(() => { renderer = create(<Probe active />); });
    window.dispatchEvent(new Event('resize'));
    expect(onResize).not.toHaveBeenCalled();
    resizeTo(1092, 984);
    expect(onResize).toHaveBeenCalledTimes(1);
    act(() => renderer.update(<Probe active={false} />));
    resizeTo(393, 873);
    expect(onResize).toHaveBeenCalledTimes(1);
  });

  it('waits for a form that holds the layout, then takes the new one', () => {
    let device;
    const Probe = () => { device = useDeviceType(); return null; };
    act(() => { create(<Probe />); });
    expect(device.isMobile).toBe(true);
    const release = holdLayout();
    act(() => resizeTo(1092, 984));
    expect(device.isMobile).toBe(true);
    act(() => { release(); release(); });
    expect(device.isMobile).toBe(false);
  });
});
