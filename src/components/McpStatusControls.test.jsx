import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpStatusPanel, useMcpStatus } from './McpStatusControls.jsx';
import en from '../../public/locales/en/translation.json';

vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key) => key.split('.').reduce((value, part) => value?.[part], en),
}) }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const snapshot = (writesAutoDisabled) => ({
  gates: { bound: true, includeWrites: true, includeNative: false },
  ports: { mcpEffective: 1234 },
  status: { mcp: { running: true, error: null, writesAutoDisabled } },
});

function Host() {
  const mcp = useMcpStatus();
  return <McpStatusPanel mcp={mcp} darkMode={false} open borderClass="" />;
}

let root;
afterEach(async () => {
  await act(async () => root.unmount());
  delete globalThis.window;
});

async function mount(disabled) {
  let push;
  // What main does: lift the gate, then push the new status.
  const reenableMcpWrites = vi.fn(async () => { push(snapshot(false)); return { ok: true }; });
  globalThis.window = { electronAPI: { localIntegrations: {
    get: async () => snapshot(disabled),
    onStatus: (cb) => { push = cb; return () => {}; },
    reenableMcpWrites,
  } } };
  await act(async () => { root = create(<Host />); });
  const text = () => JSON.stringify(root.toJSON());
  const button = () => root.root.findAllByType('button')
    .find((b) => b.children.includes(en.settings.mcpStatusWritesReenable));
  return { text, button, reenableMcpWrites };
}

describe('MCP writes that were auto-disabled', () => {
  it('are turned back on from the panel, without a restart (#2664)', async () => {
    const { text, button, reenableMcpWrites } = await mount(true);
    expect(text()).toContain(en.settings.mcpStatusWritesAutoDisabled);
    await act(async () => button().props.onClick());
    expect(reenableMcpWrites).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain(en.settings.mcpStatusWritesAutoDisabled);
    expect(button()).toBeUndefined();
  });

  it('offer no button while writes are on', async () => {
    const { button } = await mount(false);
    expect(button()).toBeUndefined();
  });
});
