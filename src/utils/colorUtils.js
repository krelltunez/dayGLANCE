// The palette and a project's effective colour are agenda-core's, so MCP reads
// and writes with the same ones (packages/agenda-core/src/projectColor.js).
export { TASK_COLORS, PROJECT_FALLBACK_COLOR, getProjectColor } from '@glance-apps/agenda-core';

// Maps Tailwind CSS background-color classes to hex values for the native Android widget.
// The widget renders in a separate process and cannot resolve Tailwind classes.
export const TAILWIND_TO_HEX = {
  'bg-blue-500': '#3b82f6', 'bg-blue-400': '#60a5fa', 'bg-blue-600': '#2563eb',
  'bg-red-500': '#ef4444',  'bg-red-400': '#f87171',  'bg-red-600': '#dc2626',
  'bg-green-500': '#22c55e','bg-green-400': '#4ade80', 'bg-green-600': '#16a34a',
  'bg-purple-500': '#a855f7','bg-purple-400': '#c084fc','bg-purple-600': '#9333ea',
  'bg-orange-500': '#f97316','bg-orange-400': '#fb923c','bg-orange-600': '#ea580c',
  'bg-pink-500': '#ec4899', 'bg-pink-400': '#f472b6', 'bg-pink-600': '#db2777',
  'bg-indigo-500': '#6366f1','bg-indigo-400': '#818cf8','bg-indigo-600': '#4f46e5',
  'bg-teal-500': '#14b8a6', 'bg-teal-400': '#2dd4bf', 'bg-teal-600': '#0d9488',
  'bg-yellow-500': '#eab308','bg-yellow-400': '#facc15','bg-yellow-600': '#ca8a04',
  'bg-amber-500': '#f59e0b', 'bg-amber-400': '#fbbf24','bg-amber-600': '#d97706',
  'bg-cyan-500': '#06b6d4', 'bg-cyan-400': '#22d3ee', 'bg-cyan-600': '#0891b2',
  'bg-emerald-500': '#10b981','bg-emerald-400': '#34d399',
  'bg-violet-500': '#8b5cf6','bg-violet-400': '#a78bfa',
  'bg-rose-500': '#f43f5e', 'bg-rose-400': '#fb7185',
  'bg-sky-500': '#0ea5e9',  'bg-sky-400': '#38bdf8',
  'bg-lime-500': '#84cc16', 'bg-fuchsia-500': '#d946ef',
};

// A frame's colour is one of FRAME_COLORS' pastel `-200` classes
// (constants/frames.js), which TAILWIND_TO_HEX does not carry, so every frame
// reached the widgets as the fallback blue. Frames resolve to their family's
// `-500` instead: the same hue, and the one every mute (muteDialColor and the
// softer frame mute) takes its hue from, since both pin the lightness.
const FRAME_TO_HEX = {
  'bg-indigo-200': '#6366f1', 'bg-amber-200': '#f59e0b', 'bg-green-200': '#22c55e',
  'bg-blue-200': '#3b82f6', 'bg-rose-200': '#f43f5e', 'bg-purple-200': '#a855f7',
  'bg-teal-200': '#14b8a6', 'bg-orange-200': '#f97316',
};

/** A frame's `color` class → hex; the editor's default (indigo) when unknown. */
export const frameColorToHex = (cls) => FRAME_TO_HEX[cls] || TAILWIND_TO_HEX[cls] || '#6366f1';

/**
 * Converts a 6-digit hex color + alpha to an rgba() string safe for Android WebView.
 * Android WebView does not support 8-digit hex (#RRGGBBAA).
 */
export const hexToRgba = (hex, alpha) => {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
};

// GTD Frame color maps — Tailwind bg class → rgba for background and border
const _FB = {
  light: {
    'bg-indigo-200': 'rgba(165,180,252,0.18)', 'bg-amber-200': 'rgba(253,230,138,0.18)',
    'bg-green-200':  'rgba(167,243,208,0.18)', 'bg-blue-200':  'rgba(191,219,254,0.18)',
    'bg-rose-200':   'rgba(254,205,211,0.18)', 'bg-purple-200':'rgba(221,214,254,0.18)',
    'bg-teal-200':   'rgba(153,246,228,0.18)', 'bg-orange-200':'rgba(254,215,170,0.18)',
  },
  dark: {
    'bg-indigo-200': 'rgba(165,180,252,0.08)', 'bg-amber-200': 'rgba(253,230,138,0.08)',
    'bg-green-200':  'rgba(167,243,208,0.08)', 'bg-blue-200':  'rgba(191,219,254,0.08)',
    'bg-rose-200':   'rgba(254,205,211,0.08)', 'bg-purple-200':'rgba(221,214,254,0.08)',
    'bg-teal-200':   'rgba(153,246,228,0.08)', 'bg-orange-200':'rgba(254,215,170,0.08)',
  },
};
const _FBorder = {
  light: {
    'bg-indigo-200': 'rgba(79,70,229,0.75)',   'bg-amber-200': 'rgba(217,119,6,0.75)',
    'bg-green-200':  'rgba(22,163,74,0.75)',    'bg-blue-200':  'rgba(37,99,235,0.75)',
    'bg-rose-200':   'rgba(225,29,72,0.75)',    'bg-purple-200':'rgba(147,51,234,0.75)',
    'bg-teal-200':   'rgba(13,148,136,0.75)',   'bg-orange-200':'rgba(234,88,12,0.75)',
  },
  dark: {
    'bg-indigo-200': 'rgba(165,180,252,0.4)',   'bg-amber-200': 'rgba(253,230,138,0.4)',
    'bg-green-200':  'rgba(167,243,208,0.4)',   'bg-blue-200':  'rgba(191,219,254,0.4)',
    'bg-rose-200':   'rgba(254,205,211,0.4)',   'bg-purple-200':'rgba(221,214,254,0.4)',
    'bg-teal-200':   'rgba(153,246,228,0.4)',   'bg-orange-200':'rgba(254,215,170,0.4)',
  },
};
export const frameColorBg     = (color, darkMode) => (darkMode ? _FB.dark : _FB.light)[color]       || (darkMode ? 'rgba(165,180,252,0.08)' : 'rgba(165,180,252,0.18)');
export const frameColorBorder = (color, darkMode) => (darkMode ? _FBorder.dark : _FBorder.light)[color] || (darkMode ? 'rgba(165,180,252,0.4)'  : 'rgba(79,70,229,0.75)');

/**
 * What a frame's band on a timeline is filled with. A busy one is hatched in
 * its own colour over the usual tint: time spoken for, not time set aside.
 */
export const frameBandBackground = (frame, darkMode) => {
  const tint = frameColorBg(frame.color, darkMode);
  if (!frame.busy) return tint;
  const stripe = frameColorBorder(frame.color, darkMode).replace(/[\d.]+\)$/, darkMode ? '0.16)' : '0.14)');
  return `repeating-linear-gradient(135deg, ${stripe} 0 6px, transparent 6px 14px), ${tint}`;
};

/** Converts a task's .color field (Tailwind class or native hex) to a hex string. */
export const taskColorToHex = (color, nativeCalendarColor) => {
  if (nativeCalendarColor) return nativeCalendarColor;
  if (!color || color === 'task-calendar') return '#3b82f6';
  if (color.startsWith('#')) return color;
  return TAILWIND_TO_HEX[color] || '#3b82f6';
};
