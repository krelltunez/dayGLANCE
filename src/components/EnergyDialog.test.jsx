import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key, o) => (o?.value !== undefined ? `${key} ${o.value}` : key), i18n: { language: 'en' } }) }));
vi.mock('react-dom', async (original) => ({ ...(await original()), createPortal: (node) => node }));

import { DayPlannerContext } from '../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../context/FeaturesContext.jsx';
import EnergyDialog, { parseEnergy } from './EnergyDialog.jsx';
import EnergySyncCard from './EnergySyncCard.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => { vi.useFakeTimers({ now: new Date(2026, 11, 10, 9, 0), toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });

const byProp = (root, prop) => root.root.findAll((n) => typeof n.type === 'string' && prop in n.props)[0] ?? null;
const text = (root) => JSON.stringify(root.toJSON());

function open(value = null) {
  const setEnergy = vi.fn();
  const setShowEnergyDialog = vi.fn();
  let root;
  act(() => {
    root = create(
      <DayPlannerContext.Provider value={{ isMobile: false }}>
        <FeaturesContext.Provider value={{ showEnergyDialog: true, setShowEnergyDialog, setEnergy, energyFor: () => (value === null ? null : { value }) }}>
          <EnergyDialog />
        </FeaturesContext.Provider>
      </DayPlannerContext.Provider>,
    );
  });
  const type = (v) => act(() => { byProp(root, 'data-energy-input').props.onChange({ target: { value: v } }); });
  const enter = () => act(() => { byProp(root, 'data-energy-input').props.onKeyDown({ key: 'Enter', preventDefault() {} }); });
  return { root, setEnergy, setShowEnergyDialog, type, enter };
}

describe('typing a value', () => {
  it('reads a whole number from 0 to 100 and nothing else', () => {
    expect(['0', ' 70 ', '100'].map(parseEnergy)).toEqual([0, 70, 100]);
    expect(['', '101', '-1', '7.5', '7,5', 'high', '1e1', '0070'].map(parseEnergy)).toEqual(Array(8).fill(null));
  });

  it("saves to today with Enter, and 0 is a value", () => {
    const d = open();
    d.type('0');
    d.enter();
    expect(d.setEnergy).toHaveBeenCalledWith('2026-12-10', 0);
    expect(d.setShowEnergyDialog).toHaveBeenCalledWith(false);
  });

  it('a value typed as midnight passes is still the day it was opened on', () => {
    const d = open();
    vi.setSystemTime(new Date(2026, 11, 11, 0, 1));
    d.type('70');
    d.enter();
    expect(d.setEnergy).toHaveBeenCalledWith('2026-12-10', 70);
  });

  it('does not save a value off the scale, and says so', () => {
    const d = open();
    d.type('101');
    d.enter();
    expect(d.setEnergy).not.toHaveBeenCalled();
    expect(byProp(d.root, 'data-energy-save').props.disabled).toBe(true);
    expect(byProp(d.root, 'data-energy-input').props['aria-invalid']).toBe(true);
  });

  it('offers to clear only a day that has a value', () => {
    expect(byProp(open().root, 'data-energy-clear')).toBeNull();
    const d = open(70);
    act(() => { byProp(d.root, 'data-energy-clear').props.onClick(); });
    expect(d.setEnergy).toHaveBeenCalledWith('2026-12-10', null);
  });
});

describe('the sync switch', () => {
  const card = (energySyncEnabled, props = {}) => {
    const setEnergySync = vi.fn();
    let root;
    act(() => { root = create(<FeaturesContext.Provider value={{ energySyncEnabled, setEnergySync }}><EnergySyncCard {...props} /></FeaturesContext.Provider>); });
    return { root, setEnergySync, press: (prop) => act(() => { byProp(root, prop).props.onClick({ stopPropagation() {} }); }) };
  };

  it('turns on only from the consent dialog', () => {
    const c = card(false);
    c.press('data-settings-card-switch');
    expect(c.setEnergySync).not.toHaveBeenCalled();
    for (const key of ['consentWhat', 'consentWhere', 'consentHousehold', 'consentStop']) expect(text(c.root)).toContain(`energyScore.${key}`);
    c.press('data-consent-accept');
    expect(c.setEnergySync).toHaveBeenCalledWith(true);
    expect(byProp(c.root, 'data-consent-dialog')).toBeNull();
  });

  it('declined, it stays off', () => {
    const c = card(false);
    c.press('data-settings-card-switch');
    const cancel = c.root.root.findAllByType('button').find((b) => b.children.includes('common.cancel'));
    act(() => cancel.props.onClick());
    expect(c.setEnergySync).not.toHaveBeenCalled();
    expect(byProp(c.root, 'data-consent-dialog')).toBeNull();
  });

  it('turns off at once', () => {
    const c = card(true);
    c.press('data-settings-card-switch');
    expect(c.setEnergySync).toHaveBeenCalledWith(false);
  });

  it('says iCloud does not carry it, where there is iCloud', () => {
    expect(text(card(false, { showICloudNote: true }).root)).toContain('energyScore.syncICloudNote');
    expect(text(card(false).root)).not.toContain('energyScore.syncICloudNote');
  });
});
