// The settings tab is declared (getSettingDefinitions() in settingsTab.ts):
// Obsidian draws its rows and indexes them for settings search. These hold
// what search is given, what each control reads and writes, and when the tab
// is made again. The stub draws a tab the way Obsidian does as far as its
// typings and documentation say; how the rows LOOK stays a manual check.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgeSettingTab, type BridgeSettingsHost } from '../src/settingsTab';

const { settingsIn, notices } = await import('obsidian') as any;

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
  const rows = () => settingsIn(tab.containerEl);
  return {
    world, host, tab, rows,
    row: (name: string) => {
      const found = rows().find((r: any) => r.name === name);
      if (!found) throw new Error(`no row named "${name}"; the tab shows: ${rows().map((r: any) => r.name).join(', ')}`);
      return found;
    },
  };
}

/** The names settings search would index, heading by heading ('' is the part above the first heading). */
const indexed = (tab: any): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const item of tab.getSettingDefinitions()) {
    if (item.type === 'group') out[item.heading] = item.items.map((d: any) => d.name);
    else (out[''] ??= []).push(item.name);
  }
  return out;
};
const definitions = (tab: any): any[] => tab.getSettingDefinitions().flatMap((i: any) => (i.type === 'group' ? i.items : [i]));

const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

afterEach(() => { vi.unstubAllGlobals(); notices.length = 0; });

describe('what the settings tab gives settings search', () => {
  it('is every row of a paired vault, under its heading', () => {
    expect(indexed(makeTab().tab)).toEqual({
      '': ['Paired with GLANCEvault', 'Sync now', 'Unpair dayGLANCE'],
      'dayGLANCE account': ['Show tasks for', 'Sync passphrase verified on this device'],
      'Vault task scope': ['Daily notes are always task sources', 'Folders', 'Tags', 'Completed-task window (days)'],
      'Project and goal notes': ['How notes are created', 'Layout', 'Projects folder', 'Goals folder', 'Project template', 'Goal template', 'Daily note template'],
      Editor: ['Hide dayGLANCE block ids', 'Hide completed tasks in project and goal notes', 'Link to the exact paragraph'],
      About: ['Version'],
    });
  });

  it('is only pairing, the editor and the version while unpaired', () => {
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
    const t = makeTab({ stale: { pairedAt: '2026-11-02T00:00:00.000Z' }, templateIssue: 'Templates/Project.md was not found.' });
    const names = indexed(t.tab);
    expect(names['']).toContain('This copy is behind the vault\'s pairing');
    expect(names['Project and goal notes']).toContain('Template problem');
    t.tab.update();
    expect(t.row('This copy is behind the vault\'s pairing').settingEl.hasClass('mod-warning')).toBe(true);
    expect(t.row('Template problem').desc).toBe('Templates/Project.md was not found.');
  });

  it('has a name and a description on every row, drawn as it is indexed', () => {
    // A definition with a `render` gets "full control" of its row, and
    // Obsidian does not say it names the row first: the stub does not.
    for (const over of [{}, { pairing: null }, { key: 'missing' as const }, { stale: {}, templateIssue: 'x' }]) {
      const t = makeTab(over);
      t.tab.update();
      const defs = definitions(t.tab);
      for (const d of defs) {
        expect(d.name.trim()).not.toBe('');
        expect(String(d.desc ?? '').trim()).not.toBe('');
      }
      const drawn = t.rows();
      expect(drawn.map((r: any) => r.name)).toEqual(defs.map((d: any) => d.name));
      // 'Not paired' says it is checking until the vault has been asked.
      for (const [i, d] of defs.entries()) if (d.name !== 'Not paired') expect(drawn[i].desc).toBe(d.desc);
    }
  });

  it('says which build is running, paired or not', () => {
    for (const over of [{}, { pairing: null }]) {
      const t = makeTab(over);
      t.tab.update();
      expect(t.row('Version').desc).toBe('dayGLANCE Bridge v9.9.9');
    }
  });

  it('follows a pairing made outside the tab', () => {
    const t = makeTab({ pairing: null });
    t.tab.update(); // what addSettingTab() does at load
    expect(t.tab.settingItems.some((i: any) => i.heading === 'Vault task scope')).toBe(false);
    t.world.pairing = PAIRING; // the command-palette dialog paired the vault
    t.tab.pairingChanged();
    expect(t.tab.settingItems.some((i: any) => i.heading === 'Vault task scope')).toBe(true);
  });
});

describe('the settings Obsidian binds itself', () => {
  it('reads each from the host and writes one field back', async () => {
    const t = makeTab({ editorHiding: { hideBlockIds: true, hideCompletedInLinkedNotes: false } });
    t.tab.update();
    expect(t.row('Hide dayGLANCE block ids').components[0].value).toBe(true);
    expect(t.row('Hide completed tasks in project and goal notes').components[0].value).toBe(false);
    expect(t.row('Link to the exact paragraph').components[0].value).toBe(false);

    t.row('Hide completed tasks in project and goal notes').components[0].flip();
    expect(t.host.setEditorHiding).toHaveBeenLastCalledWith({ hideBlockIds: true, hideCompletedInLinkedNotes: true });
    t.row('Hide dayGLANCE block ids').components[0].flip();
    expect(t.host.setEditorHiding).toHaveBeenLastCalledWith({ hideBlockIds: false, hideCompletedInLinkedNotes: true });
    t.row('Link to the exact paragraph').components[0].flip();
    expect(t.host.setLinkToBlock).toHaveBeenCalledWith(true);
  });

  it('offers the three layouts and saves the one chosen, with the paths as they are', () => {
    const t = makeTab();
    t.tab.update();
    const layout = t.row('Layout').components[0];
    expect(layout.value).toBe('note');
    expect(layout.options.map((o: string[]) => o[0])).toEqual(['note', 'folder', 'nested']);
    t.world.projectNotes = { ...t.world.projectNotes, goalsFolder: 'Aims' }; // synced in under the open tab
    layout.select('nested');
    expect(t.world.projectNotes).toMatchObject({ layout: 'nested', projectsFolder: 'Projects', goalsFolder: 'Aims' });
  });

  it('lists the account\'s users for the viewer, and draws again when one is chosen', async () => {
    const t = makeTab();
    t.tab.update();
    const viewer = t.row('Show tasks for').components[0];
    expect(viewer.value).toBe('u1');
    expect(viewer.options).toEqual([['', 'Everyone'], ['u1', 'Ada'], ['u2', 'Grace']]);
    viewer.select('');
    await settle();
    expect(t.host.setViewer).toHaveBeenCalledWith(null);
    expect(t.tab.updates).toBe(2);
    t.row('Show tasks for').components[0].select('u2');
    await settle();
    expect(t.host.setViewer).toHaveBeenLastCalledWith('u2');
  });

  it('keeps a viewer the account no longer lists, so the choice is not lost by opening the tab', () => {
    const t = makeTab({ viewer: 'gone-user-0001' });
    t.tab.update();
    const viewer = t.row('Show tasks for').components[0];
    expect(viewer.value).toBe('gone-user-0001');
    expect(viewer.options[viewer.options.length - 1]).toEqual(['gone-user-0001', 'Unknown user (gone-use)']);
  });

  it('saves the day count onto the scope as it is at that moment', () => {
    const t = makeTab();
    t.tab.update();
    const days = t.row('Completed-task window (days)').components[0];
    expect(days.getValue()).toBe('30');
    // Settings synced from another copy change the tags while the tab is open.
    t.world.scope = { folders: ['Projects'], tags: ['client', 'home'], completionWindowDays: 14 };
    days.type('7');
    expect(t.host.setScope).not.toHaveBeenCalled();
    days.inputEl.dispatch('blur');
    expect(t.host.setScope).toHaveBeenCalledWith({ folders: ['Projects'], tags: ['client', 'home'], completionWindowDays: 7 });
  });

  it('refuses a day count outside the window, and says what it takes', () => {
    const t = makeTab();
    t.tab.update();
    const row = t.row('Completed-task window (days)');
    for (const bad of ['0', '9999', 'soon']) {
      row.components[0].type(bad);
      row.components[0].inputEl.dispatch('blur');
      expect(row.errorMessage).toMatch(/^Enter a number of days from \d+ to \d+\.$/);
    }
    expect(t.host.setScope).not.toHaveBeenCalled();
    row.components[0].type('45');
    row.components[0].inputEl.dispatch('blur');
    expect(row.errorMessage).toBeNull();
    expect(t.world.scope?.completionWindowDays).toBe(45);
  });

  it('has a reader and a writer for every key it declares, and neither for any other', async () => {
    const t = makeTab();
    const keys = definitions(t.tab).filter((d: any) => d.control).map((d: any) => d.control.key).sort();
    expect(keys).toEqual(['completionWindowDays', 'layout', 'hideBlockIds', 'hideCompletedInLinkedNotes', 'linkToBlock', 'viewer'].sort());
    for (const key of keys) expect(t.tab.getControlValue(key)).not.toBeUndefined();
    expect(t.tab.getControlValue('pairing')).toBeUndefined();
    await t.tab.setControlValue('pairing', null);
    for (const fn of [t.host.setScope, t.host.setProjectNotes, t.host.setEditorHiding, t.host.setLinkToBlock, t.host.setViewer, t.host.storePairing, t.host.unpair]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe('the rows the plugin draws itself', () => {
  it('saves a scope list when the field is left, never as it is typed', () => {
    const t = makeTab();
    t.tab.update();
    const folders = t.row('Folders').components[0];
    expect(folders.getValue()).toBe('Projects');
    expect(t.row('Tags').components[0].getValue()).toBe('client');
    folders.type('Proj');
    folders.type('Projects/Work\nAreas');
    expect(t.host.setScope).not.toHaveBeenCalled();
    folders.inputEl.dispatch('blur');
    expect(t.host.setScope).toHaveBeenCalledTimes(1);
    expect(t.host.setScope).toHaveBeenCalledWith({ folders: ['Projects/Work', 'Areas'], tags: ['client'], completionWindowDays: 30 });
    const tags = t.row('Tags').components[0];
    tags.type('#home\nclient');
    tags.inputEl.dispatch('blur');
    expect(t.world.scope).toEqual({ folders: ['Projects/Work', 'Areas'], tags: ['home', 'client'], completionWindowDays: 30 });
  });

  it('saves a project-note path when the field is left', () => {
    const t = makeTab();
    t.tab.update();
    const template = t.row('Project template').components[0];
    template.type(' Templates/Project.md ');
    expect(t.host.setProjectNotes).not.toHaveBeenCalled();
    template.inputEl.dispatch('blur');
    expect(t.world.projectNotes).toMatchObject({ layout: 'note', projectsFolder: 'Projects', projectTemplate: 'Templates/Project.md' });
    // An emptied folder gets its default back, which is why this waits for the blur.
    const folder = t.row('Goals folder').components[0];
    folder.type('');
    expect(t.host.setProjectNotes).toHaveBeenCalledTimes(1);
    folder.inputEl.dispatch('blur');
    expect(t.world.projectNotes).toMatchObject({ goalsFolder: 'Goals', projectTemplate: 'Templates/Project.md' });
  });

  it('unpairs on the second click, not the first', async () => {
    vi.stubGlobal('window', { setTimeout: () => 1, clearTimeout: () => {} });
    const t = makeTab();
    t.tab.update();
    const button = t.row('Unpair dayGLANCE').components[0];
    expect(button.destructive).toBe(true);
    button.press();
    await settle();
    expect(t.host.unpair).not.toHaveBeenCalled();
    expect(button.label).toBe('Click again to unpair');
    button.press();
    await settle();
    expect(t.host.unpair).toHaveBeenCalledTimes(1);
    expect(t.rows().map((r: any) => r.name)).toContain('Not paired');
  });

  it('stops the unpair countdown when its row is taken down', () => {
    const cleared: number[] = [];
    vi.stubGlobal('window', { setTimeout: () => 42, clearTimeout: (id: number) => { cleared.push(id); } });
    const t = makeTab();
    t.tab.update();
    t.row('Unpair dayGLANCE').components[0].press(); // armed, the countdown running
    t.tab.update(); // the tab is drawn again
    expect(cleared).toEqual([42]);
    expect(t.host.unpair).not.toHaveBeenCalled();
  });

  it('syncs once however often the button is pressed', async () => {
    const t = makeTab();
    t.tab.update();
    const button = t.row('Sync now').components[0];
    button.press();
    expect(button.label).toBe('Syncing…');
    button.press();
    await settle();
    expect(t.host.syncNow).toHaveBeenCalledTimes(1);
    expect(button.label).toBe('Sync now');
    expect(notices).toContain('dayGLANCE bridge: synced.');
  });

  it('forgets the passphrase and asks for it again', async () => {
    const t = makeTab();
    t.tab.update();
    const forget = t.row('Sync passphrase verified on this device').components[1];
    expect(forget.destructive).toBe(true);
    forget.press();
    await settle();
    expect(t.host.forgetPassphrase).toHaveBeenCalled();
    expect(t.tab.updates).toBe(2);
    expect(t.rows().map((r: any) => r.name)).toContain('Sync passphrase');
    // And search follows: the stored definitions are the new ones.
    expect(t.tab.settingItems.find((i: any) => i.heading === 'dayGLANCE account').items.map((d: any) => d.name)).toEqual(['Sync passphrase']);
  });

  it('reports a refused passphrase on the row\'s error line and keeps the row', async () => {
    const t = makeTab({ key: 'missing' });
    t.tab.update();
    const row = t.row('Sync passphrase');
    row.components[0].type('wrong');
    row.components[1].press();
    expect(row.components[1].label).toBe('Checking…');
    expect(row.components[1].disabled).toBe(true);
    await settle();
    expect(t.host.verifyPassphrase).toHaveBeenCalledWith('wrong');
    expect(row.errorMessage).toBe('That passphrase does not match.');
    expect(row.components[1].label).toBe('Verify');
    expect(row.components[1].disabled).toBe(false);
    expect(t.tab.updates).toBe(1);
  });

  it('takes a passphrase by Enter, and shows the verified rows once it is right', async () => {
    const t = makeTab({ key: 'missing', verify: { ok: true, message: 'Passphrase verified.' } });
    t.tab.update();
    const row = t.row('Sync passphrase');
    row.components[0].type('right');
    row.components[0].inputEl.dispatch('keydown', { key: 'a' });
    expect(t.host.verifyPassphrase).not.toHaveBeenCalled();
    row.components[0].inputEl.dispatch('keydown', { key: 'Enter' });
    await settle();
    expect(t.host.verifyPassphrase).toHaveBeenCalledWith('right');
    expect(notices).toContain('dayGLANCE bridge: Passphrase verified.');
    expect(t.rows().map((r: any) => r.name)).toContain('Sync passphrase verified on this device');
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
    expect(code.errorMessage).toBeTruthy();
    expect(code.components[1].label).toBe('Pair');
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
});

describe('the plugin\'s manifest', () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));
  const manifest = read('manifest.json');

  it('asks for an Obsidian that draws a tab from its definitions: the tab has no display()', () => {
    const [major, minor] = manifest.minAppVersion.split('.').map(Number);
    expect(major > 1 || (major === 1 && minor >= 13)).toBe(true);
    expect(Object.getOwnPropertyNames(BridgeSettingTab.prototype)).not.toContain('display');
  });

  it('lists its own version in versions.json with that minimum, and is the version in package.json', () => {
    expect(read('versions.json')[manifest.version]).toBe(manifest.minAppVersion);
    expect(read('package.json').version).toBe(manifest.version);
  });
});
