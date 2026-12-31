import React, { useRef } from 'react';
import { ENERGY_MAX, ENERGY_MIN } from '@glance-apps/dayglance-vault';

const MIDDLE = Math.round((ENERGY_MIN + ENERGY_MAX) / 2);
const THUMB = 28;

/** The score at a point on the track, whose ends are half a thumb in. */
export const energyAt = (x, { left, width }) => {
  const share = (x - left - THUMB / 2) / Math.max(1, width - THUMB);
  return Math.round(ENERGY_MIN + Math.min(1, Math.max(0, share)) * (ENERGY_MAX - ENERGY_MIN));
};

/**
 * The Energy score by a swipe (EnergyDialog.jsx). Touched anywhere the thumb
 * comes to the finger: a browser's own range input on an iPhone has to be
 * caught by its small thumb. The range input is still here, unseen, for the
 * keyboard and screen readers.
 *
 * With nothing set there is no thumb: one resting in the middle would show a
 * score nobody gave. A touch the browser takes over for scrolling is undone.
 */
export default function EnergySlider({ value, onChange, inputRef, trackClass, ...aria }) {
  const held = useRef(null); // { pointerId, before } while a finger is down
  const move = (e) => onChange(energyAt(e.clientX, e.currentTarget.getBoundingClientRect()));
  const release = (e) => {
    if (held.current?.pointerId !== e.pointerId) return;
    held.current = null;
    // So Enter and the arrow keys carry on from here.
    inputRef?.current?.focus?.({ preventScroll: true });
  };
  const share = value === null ? 0 : (value - ENERGY_MIN) / (ENERGY_MAX - ENERGY_MIN);
  return (
    <div
      className="relative h-11 cursor-pointer select-none"
      style={{ touchAction: 'pan-y' }}
      data-energy-slider={value ?? 'empty'}
      onPointerDown={(e) => {
        if (e.button > 0 || held.current) return;
        held.current = { pointerId: e.pointerId, before: value };
        e.currentTarget.setPointerCapture?.(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => { if (held.current?.pointerId === e.pointerId) move(e); }}
      onPointerUp={release}
      onPointerCancel={(e) => {
        if (held.current?.pointerId !== e.pointerId) return;
        onChange(held.current.before);
        held.current = null;
      }}
    >
      <input
        ref={inputRef}
        type="range"
        min={ENERGY_MIN}
        max={ENERGY_MAX}
        step={1}
        value={value ?? MIDDLE}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-valuetext={value === null ? '–' : String(value)}
        className="peer absolute inset-0 w-full h-full m-0 opacity-0 pointer-events-none"
        {...aria}
      />
      <span className={`absolute inset-x-0 top-1/2 -translate-y-1/2 h-2 rounded-full overflow-hidden peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 ${trackClass}`} aria-hidden="true">
        {value !== null && <span className="block h-full bg-blue-500" style={{ width: `calc(${THUMB / 2}px + (100% - ${THUMB}px) * ${share})` }} />}
      </span>
      {value !== null && (
        <span
          className="absolute top-1/2 -translate-y-1/2 rounded-full bg-white border-2 border-blue-500 shadow pointer-events-none"
          style={{ width: THUMB, height: THUMB, left: `calc((100% - ${THUMB}px) * ${share})` }}
          data-energy-thumb
          aria-hidden="true"
        />
      )}
    </div>
  );
}

/** One up or down, from the middle where nothing is set. */
export const stepEnergy = (value, by) => (value === null
  ? MIDDLE
  : Math.min(ENERGY_MAX, Math.max(ENERGY_MIN, value + by)));
