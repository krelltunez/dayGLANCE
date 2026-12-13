// The settings tab is described once (sections() in settingsTab.ts) and shown
// two ways: Obsidian 1.13.0 and later draw it from getSettingDefinitions()
// and index those for settings search, earlier versions call display(). These
// hold the two to one list, and the controls to what they did before the
// tab had definitions. How the rows LOOK in each Obsidian stays a manual
// check: the stub draws no pixels.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgeSettingTab, type BridgeSettingsHost } from '../src/settingsTab';

const { settingsIn, notices, __setApiVersion } = await import('obsidian') as any;

const PAIRING = { vaultUrl: 'https://vault.example', pairedAt: '2026-10-01T12:00:00.000Z' } as any;

interface World {
  pairing: any;
  key: 'ready' | 'missing';
  scope: { folders: string[]; tags: string[]; completionWindowDays: number } | null;
  projectNotes: Record<string, string>;
  editorHiding: { hideBlockIds: boolean; hideCompletedInLinkedNotes: boolean };
  linkToBlock: boolean;
  viewer: string | null;
  offer: string | null;
  stale: { pairedAt?: string } | null;
  templateIssue: string | null;
  verify: { ok: boolean; message: string };
}

function makeTab(over: Partial<World> = {}) {
  const world: World = {
    pairing: PAIRING,
    key: 'ready',
    scope: { folders: ['Projects'], tags: ['client'], completionWindowDays: 30 },
    projectNotes: { layout: 'note', projectsFolder: 'Projects', goalsFolder: 'Goals', projectTemplate: '', goalTemplate: '', dailyTemplate: '' },
    editorHiding: { hideBlockIds: false, hideCompletedInLinkedNotes: false },
    linkToBlock: false,
    viewer: 'u1',
    offer: null,
    stale: null,
    templateIssue: null,
    verify: { ok: false, message: 'That passphrase does not match.' },
    ...over,
  };
  const host: BridgeSettingsHost = {
    app: { vault: { adapter: { exists: async () => world.offer !== null, read: async () => world.offer } } } as any,
    plugin: { manifest: { version: '9.9.9' } } as any,
    getPairing: () => world.pairing ?? undefined,
    storePairing: vi.fn(async (p) => { world.pairing = p; }),
    unpair: vi.fn(async () => { world.pairing = null; }),
    syncNow: vi.fn(async () => {}),
    agendaKeyState: () => world.key as any,
    verifyPassphrase: vi.fn(async () => { if (world.verify.ok) world.key = 'ready'; return world.verify; }),
    forgetPassphrase: vi.fn(async () => { world.key = 'missing'; }),
    openAgenda: vi.fn(async () => {}),
    listUsers: () => [{ syncId: 'u1', name: 'Ada' }, { syncId: 'u2', name: 'Grace' }] as any,
    getViewer: () => world.viewer,
    viewerIsDefault: () => false,
    setViewer: vi.fn(async (v) => { world.viewer = v; }),
    getScope: () => world.scope,
    setScope: vi.fn(async (s) => { world.scope = s; }),
    getProjectNotes: () => world.projectNotes as any,
    setProjectNotes: vi.fn(async (s) => { world.projectNotes = s as any; }),
    templateStatus: () => world.templateIssue,
    stalePairing: () => world.stale as any,
    getLinkToBlock: () => world.linkToBlock,
    setLinkToBlock: vi.fn(async (on) => { world.linkToBlock = on; }),
    getEditorHiding: () => world.editorHiding,
    setEditorHiding: vi.fn(async (s) => { world.editorHiding = s; }),
  };
  const tab = new BridgeSettingTab(host) as any;
  const rows = () => settingsIn(tab.containerEl).filter((r: any) => !r.heading);
  return {
    world, host, tab, rows,
    row: (name: string) => {
      const found = rows().find((r: any) => r.name === name);
      if (!found) throw new Error(`no row named "${name}"; the tab shows: ${rows().map((r: any) => r.name).join(', ')}`);
      return found;
    },
  };
}

/** What a row is, as far as a user could tell two renderings apart. */
const shape = (r: any) => ({
  name: r.name,
  desc: r.desc,
  cls: [...r.settingEl.cls].filter((c: string) => c !== 'setting-item'),
  controls: r.components.map((c: any) => `${c.constructor.name}:${c.label ?? ''}`),
});

/** The names settings search would index, heading by heading ('' is the part above the first heading). */
const indexed = (tab: any): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const item of tab.getSettingDefinitions()) {
    if (item.type === 'group') out[item.heading] = item.items.map((d: any) => d.name);
    else (out[''] ??= []).push(item.name);
  }
  return out;
};

const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

afterEach(() => { __setApiVersion(null); vi.unstubAllGlobals(); notices.length = 0; });

describe('the settings tab, as definitions (Obsidian 1.13.0 and later)', () => {
  it('gives settings search every row of a paired vault, under its heading', () => {
    expect(indexed(makeTab().tab)).toEqual({
      '': ['Paired with GLANCEvault', 'Sync now', 'Unpair dayGLANCE'],
      'dayGLANCE account': ['Show tasks for', 'Sync passphrase verified on this device'],
      'Vault task scope': ['Daily notes are always task sources', 'Folders', 'Tags', 'Completed-task window (days)'],
      'Project and goal notes': ['How notes are created', 'Layout', 'Projects folder', 'Goals folder', 'Project template', 'Goal template', 'Daily note template'],
      Editor: ['Hide dayGLANCE block ids', 'Hide completed tasks in project and goal notes', 'Link to the exact paragraph'],
      About: ['Version'],
    });
  });

  it('offers only pairing, the editor and the version while unpaired', () => {
    expect(indexed(makeTab({ pairing: null }).tab)).toEqual({
      '': ['Not paired', 'Pairing code'],
      Editor: ['Hide dayGLANCE block ids', 'Hide completed tasks in project and goal notes', 'Link to the exact paragraph'],
      About: ['Version'],
    });
  });

  it('asks for the passphrase where the key is not on this device', () => {
    expect(indexed(makeTab({ key: 'missing' }).tab)['dayGLANCE account']).toEqual(['Sync passphrase']);
  });

  it('names the rows that only appear when something is wrong', () => {
    const names = indexed(makeTab({ stale: { pairedAt: '2026-11-02T00:00:00.000Z' }, templateIssue: 'Templates/Project.md was not found.' }).tab);
    expect(names['']).toContain('This copy is behind the vault\'s pairing');
    expect(names['Project and goal notes']).toContain('Template problem');
  });

  it('never returns a row search cannot name, and every one draws itself', () => {
    // A definition with a `render` gets "full control" of its row, and
    // Obsidian does not say it names the row first: the stub does not.
    for (const over of [{}, { pairing: null }, { key: 'missing' as const }]) {
      const t = makeTab(over);
      t.tab.update();
      const drawn = t.rows();
      const defs = t.tab.getSettingDefinitions().flatMap((i: any) => (i.type === 'group' ? i.items : [i]));
      expect(drawn.map((r: any) => r.name)).toEqual(defs.map((d: any) => d.name));
      for (const d of defs) {
        expect(d.name.trim()).not.toBe('');
        expect(typeof d.render).toBe('function');
      }
    }
  });

  it('draws from the definitions and never through display()', () => {
    const t = makeTab();
    const display = vi.spyOn(t.tab, 'display');
    t.tab.update();
    expect(display).not.toHaveBeenCalled();
    expect(t.rows().length).toBeGreaterThan(0);
  });
});

describe('the settings tab, before Obsidian 1.13.0', () => {
  it.each([
    ['paired, passphrase verified', {}],
    ['paired, passphrase not given', { key: 'missing' as const }],
    ['paired and behind the vault, with a template problem', { stale: {}, templateIssue: 'Templates/Goal.md asks a question.' }],
    ['unpaired', { pairing: null }],
  ])('display() draws the rows the definitions do: %s', async (_name, over) => {
    const modern = makeTab(over);
    modern.tab.update();
    const legacy = makeTab(over);
    __setApiVersion('1.7.2');
    legacy.tab.display();
    await settle();
    expect(legacy.rows().map(shape)).toEqual(modern.rows().map(shape));
    // The headings are rows of their own there, in the same order.
    const headings = settingsIn(legacy.tab.containerEl).filter((r: any) => r.heading).map((r: any) => r.name);
    expect(headings).toEqual(Object.keys(indexed(modern.tab)).filter(Boolean));
  });

  it('draws again with display(), which is all it has', async () => {
    __setApiVersion('1.12.3');
    const t = makeTab();
    t.tab.display();
    const display = vi.spyOn(t.tab, 'display');
    t.row('Sync passphrase verified on this device').components[1].press(); // Forget
    await settle();
    expect(t.host.forgetPassphrase).toHaveBeenCalled();
    expect(display).toHaveBeenCalledTimes(1);
    expect(t.tab.updates).toBe(0);
    expect(t.rows().map((r: any) => r.name)).toContain('Sync passphrase');
  });

  it('does nothing when the pairing changes elsewhere: the tab is drawn when it is opened', () => {
    __setApiVersion('1.12.3');
    const t = makeTab();
    const display = vi.spyOn(t.tab, 'display');
    t.tab.pairingChanged();
    expect(display).not.toHaveBeenCalled();
    expect(t.tab.updates).toBe(0);
  });
});

describe('the settings tab, redrawn after a change', () => {
  it('uses update() from 1.13.0: display() would redraw nothing there', async () => {
    const t = makeTab();
    t.tab.update();
    const display = vi.spyOn(t.tab, 'display');
    t.row('Sync passphrase verified on this device').components[1].press(); // Forget
    await settle();
    expect(display).not.toHaveBeenCalled();
    expect(t.tab.updates).toBe(2);
    expect(t.rows().map((r: any) => r.name)).toContain('Sync passphrase');
    // And search follows: the stored definitions are the new ones.
    expect(t.tab.settingItems.find((i: any) => i.heading === 'dayGLANCE account').items.map((d: any) => d.name)).toEqual(['Sync passphrase']);
  });

  it('re-indexes when the pairing changes outside the tab', async () => {
    const t = makeTab({ pairing: null });
    t.tab.update(); // what addSettingTab() does at load
    expect(t.tab.settingItems.some((i: any) => i.heading === 'Vault task scope')).toBe(false);
    t.world.pairing = PAIRING; // the command-palette dialog paired the vault
    t.tab.pairingChanged();
    expect(t.tab.settingItems.some((i: any) => i.heading === 'Vault task scope')).toBe(true);
  });

  it('reports a code it cannot check on the code row, and stays unpaired', async () => {
    const t = makeTab({ pairing: null });
    t.tab.update();
    await settle();
    expect(t.row('Not paired').desc).toMatch(/^To pair: in dayGLANCE/);
    // No offer in the vault: the code cannot be checked, and the row says so.
    const code = t.row('Pairing code');
    code.components[0].type('abcd-efgh-ijklm');
    code.components[1].press();
    await settle();
    expect(code.settingEl.textContent).not.toBe('');
    expect(t.host.storePairing).not.toHaveBeenCalled();
    expect(t.rows().map((r: any) => r.name)).toContain('Pairing code');
  });

  it('says an offer is waiting when the vault holds one', async () => {
    const t = makeTab({ pairing: null, offer: '{}' });
    t.tab.update();
    expect(t.row('Not paired').desc).toBe('Checking for a pairing offer…');
    await settle();
    expect(t.row('Not paired').desc).toMatch(/^A pairing offer is waiting/);
  });

  it('reports a refused passphrase on its own row and keeps the row', async () => {
    const t = makeTab({ key: 'missing' });
    t.tab.update();
    const row = t.row('Sync passphrase');
    row.components[0].type('wrong');
    row.components[1].press();
    await settle();
    expect(t.host.verifyPassphrase).toHaveBeenCalledWith('wrong');
    expect(row.settingEl.textContent).toContain('That passphrase does not match.');
    expect(t.tab.updates).toBe(1);
  });
});

describe('the settings tab\'s controls', () => {
  it('unpairs on the second click, not the first', async () => {
    vi.stubGlobal('window', { setTimeout: () => 1, clearTimeout: () => {} });
    const t = makeTab();
    t.tab.update();
    const button = t.row('Unpair dayGLANCE').components[0];
    button.press();
    await settle();
    expect(t.host.unpair).not.toHaveBeenCalled();
    expect(button.label).toBe('Click again to unpair');
    button.press();
    await settle();
    expect(t.host.unpair).toHaveBeenCalledTimes(1);
    expect(t.rows().map((r: any) => r.name)).toContain('Not paired');
  });

  it('saves a scope field when it is left, never as it is typed', () => {
    const t = makeTab();
    t.tab.update();
    const folders = t.row('Folders').components[0];
    folders.type('Proj');
    folders.type('Projects/Work\nAreas');
    expect(t.host.setScope).not.toHaveBeenCalled();
    folders.inputEl.dispatch('blur');
    expect(t.host.setScope).toHaveBeenCalledTimes(1);
    expect(t.host.setScope).toHaveBeenCalledWith({ folders: ['Projects/Work', 'Areas'], tags: ['client'], completionWindowDays: 30 });
  });

  it('writes one scope field onto the scope as it is at that moment', () => {
    const t = makeTab();
    t.tab.update();
    // Settings synced from another copy change the tags while the tab is open.
    t.world.scope = { folders: ['Projects'], tags: ['client', 'home'], completionWindowDays: 14 };
    const days = t.row('Completed-task window (days)').components[0];
    days.type('7');
    days.inputEl.dispatch('blur');
    expect(t.host.setScope).toHaveBeenCalledWith({ folders: ['Projects'], tags: ['client', 'home'], completionWindowDays: 7 });
  });

  it('shows each field the value it has when the row is drawn', () => {
    const t = makeTab();
    t.tab.update();
    expect(t.row('Folders').components[0].getValue()).toBe('Projects');
    expect(t.row('Tags').components[0].getValue()).toBe('client');
    expect(t.row('Completed-task window (days)').components[0].getValue()).toBe('30');
    expect(t.row('Layout').components[0].value).toBe('note');
    expect(t.row('Show tasks for').components[0].value).toBe('u1');
    expect(t.row('Show tasks for').components[0].options.map((o: string[]) => o[1])).toEqual(['Everyone', 'Ada', 'Grace']);
  });

  it('saves a project-note path when it is left, and the layout when it is chosen', () => {
    const t = makeTab();
    t.tab.update();
    const template = t.row('Project template').components[0];
    template.type(' Templates/Project.md ');
    expect(t.host.setProjectNotes).not.toHaveBeenCalled();
    template.inputEl.dispatch('blur');
    expect(t.world.projectNotes).toMatchObject({ layout: 'note', projectsFolder: 'Projects', projectTemplate: 'Templates/Project.md' });
    t.row('Layout').components[0].select('nested');
    expect(t.world.projectNotes).toMatchObject({ layout: 'nested', projectTemplate: 'Templates/Project.md' });
  });

  it('flips one editor setting and leaves the other', () => {
    const t = makeTab({ editorHiding: { hideBlockIds: true, hideCompletedInLinkedNotes: false } });
    t.tab.update();
    const completed = t.row('Hide completed tasks in project and goal notes').components[0];
    expect(t.row('Hide dayGLANCE block ids').components[0].value).toBe(true);
    completed.flip();
    expect(t.host.setEditorHiding).toHaveBeenCalledWith({ hideBlockIds: true, hideCompletedInLinkedNotes: true });
    t.row('Link to the exact paragraph').components[0].flip();
    expect(t.host.setLinkToBlock).toHaveBeenCalledWith(true);
  });

  it('changes the viewer and draws again', async () => {
    const t = makeTab();
    t.tab.update();
    t.row('Show tasks for').components[0].select('');
    await settle();
    expect(t.host.setViewer).toHaveBeenCalledWith(null);
    expect(t.tab.updates).toBe(2);
  });
});
