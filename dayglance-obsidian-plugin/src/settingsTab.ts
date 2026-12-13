// The plugin settings tab — the Obsidian-idiomatic front door for pairing.
// The command-palette entries remain (and the offer nudge points at both),
// but Settings → Community plugins → dayGLANCE Bridge is where users
// expect setup to live, and this tab is that: pairing status, code entry
// when an offer is waiting, a Sync now button, unpair (two-step), and the
// build stamp. All flow logic is shared with the modal (submitPairingCode
// in pairing.ts) and with the command-palette entries (the host callbacks),
// so the entry points cannot diverge.
//
// ONE LIST OF ROWS, TWO WAYS TO SHOW IT. Obsidian 1.13.0 renders a tab from
// getSettingDefinitions() and indexes those definitions for its settings
// search; before that it calls display(). The plugin supports both
// (manifest.json's minAppVersion), and Obsidian's own advice for that is two
// implementations kept in step by hand. Here the tab is described once, in
// sections(), and each side is a few lines over that list, so a row cannot
// be in one and missing from the other. When minAppVersion reaches 1.13.0,
// display() and refresh()'s other branch go and nothing else changes.

import { Notice, PluginSettingTab, Setting, requireApiVersion, type App, type Plugin, type SettingDefinition, type SettingDefinitionItem } from 'obsidian';
import {
  submitPairingCode,
  readPairingOfferText,
  type PairingHost,
  type BridgePairing,
} from './pairing';
import type { AgendaKeyState, AgendaUser } from './agenda';
import type { StalePairing } from './bridge';
import type { EditorHidingSettings } from './editorHidingRules';
import { normalizeScope, SCOPE_WINDOW_MIN_DAYS, SCOPE_WINDOW_MAX_DAYS, SCOPE_WINDOW_DEFAULT_DAYS, type VaultScope, normalizeProjectNoteSettings, PROJECT_NOTE_LAYOUTS, type ProjectNoteSettings } from '@glance-apps/obsidian-format';

// Stamped by esbuild into dev and `build:stamped` builds only (see
// esbuild.config.mjs `define`): a release build has none, so it is
// reproducible. Guarded so a build without the define still runs.
declare const __BUILD_TIME__: string | undefined;
const buildTime = (): string | null => {
  try {
    if (typeof __BUILD_TIME__ === 'string') {
      const t = Date.parse(__BUILD_TIME__);
      if (Number.isFinite(t)) return new Date(t).toLocaleString();
    }
  } catch { /* fall through */ }
  return null;
};

export interface BridgeSettingsHost extends PairingHost {
  app: App;
  plugin: Plugin;
  unpair(): Promise<void>;
  /** Same action as the command-palette "Sync now": drain intents + refresh the heartbeat. */
  syncNow(): Promise<void>;
  /**
   * The sidebar's account-key half (agenda.ts). The passphrase is used once
   * to derive the root key into device-local storage; it is never stored.
   */
  agendaKeyState(): AgendaKeyState;
  verifyPassphrase(passphrase: string): Promise<{ ok: boolean; message: string }>;
  forgetPassphrase(): Promise<void>;
  openAgenda(): Promise<void>;
  /** The viewer picker (companion 4.2, decision 9): who the agenda shows tasks for. */
  listUsers(): AgendaUser[];
  getViewer(): string | null;
  /** True while the viewer is the pairing's default rather than an explicit choice. */
  viewerIsDefault(): boolean;
  setViewer(userSyncId: string | null): Promise<void>;
  /** Vault task scope (companion §6): which non-daily notes are task sources. */
  getScope(): VaultScope | null;
  setScope(scope: VaultScope): Promise<void>;
  /** Project and goal note workspaces (companion §4.3, rulings D and E). */
  getProjectNotes(): ProjectNoteSettings;
  setProjectNotes(s: ProjectNoteSettings): Promise<void>;
  /** The last template problem (companion §4.4): a missing note, a refused interactive template, a failed render. Null when none. */
  templateStatus?(): string | null;
  /** The vault's pairing this copy is behind (the pairing split, 2026-09-29), or null while current. */
  stalePairing?(): StalePairing | null;
  /** "Add to dayGLANCE" (addTask.ts): link to the exact block rather than the note. */
  getLinkToBlock(): boolean;
  setLinkToBlock(on: boolean): Promise<void>;
  /** Editor hiding (display only, editorHiding.ts). */
  getEditorHiding(): EditorHidingSettings;
  setEditorHiding(s: EditorHidingSettings): Promise<void>;
}

const pairedSince = (pairing: BridgePairing): string => {
  const t = Date.parse(pairing.pairedAt);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString() : 'unknown date';
};

/** The Obsidian version whose settings are rendered from definitions. */
const DECLARATIVE_SETTINGS_VERSION = '1.13.0';

/**
 * One row of the tab. `name` and `desc` are what settings search matches, so
 * every row has a name, the ones that only inform included. `build` adds the
 * controls and runs on every render: it reads the values it shows then, not
 * when the list was made, and a control that saves writes its own field onto
 * the settings as they are at that moment.
 */
interface Row {
  name: string;
  desc?: string;
  cls?: string;
  build?: (setting: Setting) => void;
}
/** Rows under a heading; the first section, the pairing itself, has none. */
interface Section {
  heading?: string;
  rows: Row[];
}

const paint = (setting: Setting, row: Row): void => {
  setting.setName(row.name);
  if (row.desc !== undefined) setting.setDesc(row.desc);
  if (row.cls) setting.setClass(row.cls);
  row.build?.(setting);
};

// Obsidian may or may not have put the name and description on the row it
// hands to `render` (its documentation does not say); paint() sets them
// either way, so the row reads the same on both.
const definitionOf = (row: Row): SettingDefinition => ({
  name: row.name,
  ...(row.desc !== undefined ? { desc: row.desc } : {}),
  render: (setting) => paint(setting, row),
});

/** The line under a row's description where a check reports its result. */
const resultLine = (setting: Setting): HTMLElement => setting.infoEl.createDiv({ cls: 'setting-item-description' });

export class BridgeSettingTab extends PluginSettingTab {
  private host: BridgeSettingsHost;
  private busy = false;
  private syncing = false;

  constructor(host: BridgeSettingsHost) {
    super(host.app, host.plugin);
    this.host = host;
  }

  // Obsidian 1.13.0 and later: rendered from these, and indexed for search.
  getSettingDefinitions(): SettingDefinitionItem[] {
    return this.sections().flatMap((section): SettingDefinitionItem[] => {
      const items = section.rows.map(definitionOf);
      return section.heading ? [{ type: 'group', heading: section.heading, items }] : items;
    });
  }

  // Before 1.13.0. Later versions do not call this once the definitions
  // above are not empty.
  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const section of this.sections()) {
      if (section.heading) new Setting(containerEl).setName(section.heading).setHeading();
      for (const row of section.rows) paint(new Setting(containerEl), row);
    }
  }

  /**
   * The pairing changed somewhere other than this tab (the command-palette
   * dialog, the Unpair command, settings synced from another copy). The rows
   * depend on it, and from 1.13.0 so does the search index, which Obsidian
   * otherwise builds once, when the plugin loads. Earlier versions render the
   * tab each time it is opened and index nothing.
   */
  pairingChanged(): void {
    if (requireApiVersion(DECLARATIVE_SETTINGS_VERSION)) this.update();
  }

  // The set of rows changed (paired, unpaired, passphrase verified or
  // forgotten, another viewer). From 1.13.0 a call to display() redraws
  // nothing; update() makes the definitions again, redraws and re-indexes.
  private refresh(): void {
    if (requireApiVersion(DECLARATIVE_SETTINGS_VERSION)) this.update();
    else this.display();
  }

  private sections(): Section[] {
    const pairing = this.host.getPairing();
    return [
      { rows: pairing ? this.pairedRows(pairing) : this.unpairedRows() },
      ...(pairing ? [
        { heading: 'dayGLANCE account', rows: this.accountRows() },
        { heading: 'Vault task scope', rows: this.scopeRows() },
        { heading: 'Project and goal notes', rows: this.projectNoteRows() },
      ] : []),
      { heading: 'Editor', rows: this.editorRows() },
      // Shown in BOTH states: "which main.js is this vault actually loading?"
      // is a debugging question that comes up exactly when things are broken,
      // so it must not depend on pairing state.
      { heading: 'About', rows: [this.versionRow()] },
    ];
  }

  private pairedRows(pairing: BridgePairing): Row[] {
    const rows: Row[] = [{
      name: 'Paired with GLANCEvault',
      desc: `Since ${pairedSince(pairing)} · ${pairing.vaultUrl}. dayGLANCE syncs with this vault through the plugin; to pair again with fresh keys, unpair and start pairing in dayGLANCE.`,
    }];

    // THE PAIRING SPLIT (2026-09-29): this copy holds an older pairing than
    // the vault. Loud, and above everything else: nothing this copy does
    // reaches dayGLANCE until it is fixed.
    const stale = this.host.stalePairing?.() ?? null;
    if (stale) {
      const theirs = stale.pairedAt ? Date.parse(stale.pairedAt) : NaN;
      const when = Number.isFinite(theirs) ? new Date(theirs).toLocaleDateString() : 'a later date';
      rows.push({
        name: 'This copy is behind the vault\'s pairing',
        desc: `The vault was paired again on ${when}, and this copy still holds the pairing from ${pairedSince(pairing)}. Until it catches up it applies no dayGLANCE changes and reports none of its own; another copy of the vault handles both. Restart Obsidian here if plugin settings sync is on (the pairing arrives with it), or start pairing again in dayGLANCE and enter the code here.`,
        cls: 'mod-warning',
      });
    }

    rows.push({
      name: 'Sync now',
      desc: 'Drain pending dayGLANCE changes into this vault and refresh the heartbeat. The same action as the command-palette entry; syncing also runs on its own every 30 seconds while Obsidian is open.',
      build: (setting) => setting.addButton((btn) => btn
        .setButtonText('Sync now')
        .setCta()
        .onClick(async () => {
          if (this.syncing) return;
          this.syncing = true;
          btn.setButtonText('Syncing…').setDisabled(true);
          try {
            await this.host.syncNow();
            new Notice('dayGLANCE bridge: synced.');
          } finally {
            this.syncing = false;
            btn.setButtonText('Sync now').setDisabled(false);
          }
        })),
    });

    rows.push({
      name: 'Unpair dayGLANCE',
      desc: 'Forget this vault’s pairing credentials and stop the bridge. dayGLANCE reverts to direct vault access on its next sync. Also revoke the device token on your GLANCEvault server. Unpairing only forgets the local half.',
      build: (setting) => {
        // Two-step unpair: a single stray click on a settings page must not
        // tear down the pairing. The first click arms the button; the second
        // (within the timeout) unpairs; anything else disarms.
        let armed = false;
        let disarmTimer: number | null = null;
        setting.addButton((btn) => btn
          .setButtonText('Unpair')
          .setWarning()
          .onClick(async () => {
            if (!armed) {
              armed = true;
              btn.setButtonText('Click again to unpair');
              disarmTimer = window.setTimeout(() => {
                armed = false;
                btn.setButtonText('Unpair');
              }, 5000);
              return;
            }
            if (disarmTimer !== null) window.clearTimeout(disarmTimer);
            await this.host.unpair();
            this.refresh();
          }));
      },
    });
    return rows;
  }

  // The sidebar view reads the account's task rows directly from
  // GLANCEvault, which needs the account root key on this device. The
  // passphrase field is transient: it derives the key (PBKDF2, the same
  // derivation dayGLANCE runs) into the plugin's own IndexedDB store and is
  // discarded. Nothing here is written to data.json, which Obsidian Sync
  // would carry to every copy of the vault.
  private accountRows(): Row[] {
    if (this.host.agendaKeyState() === 'ready') {
      return [this.viewerRow(), {
        name: 'Sync passphrase verified on this device',
        desc: 'The dayGLANCE agenda view can read your tasks. The key is stored only on this device; the passphrase itself was not kept.',
        build: (setting) => setting
          .addButton((btn) => btn
            .setButtonText('Open agenda')
            .setCta()
            .onClick(() => void this.host.openAgenda()))
          .addButton((btn) => btn
            .setButtonText('Forget')
            .setWarning()
            .onClick(async () => {
              await this.host.forgetPassphrase();
              this.refresh();
            })),
      }];
    }
    return [{
      name: 'Sync passphrase',
      desc: 'Your dayGLANCE database-sync passphrase. Needed once per device so the agenda view can decrypt your tasks. It is used to derive a key and then discarded.',
      build: (setting) => {
        let passphrase = '';
        const resultEl = resultLine(setting);
        const submit = async () => {
          if (this.busy) return;
          this.busy = true;
          resultEl.setText('Checking…');
          try {
            const result = await this.host.verifyPassphrase(passphrase);
            if (result.ok) {
              new Notice(`dayGLANCE bridge: ${result.message}`);
              this.refresh();
            } else {
              resultEl.setText(result.message);
            }
          } finally {
            this.busy = false;
          }
        };
        setting
          .addText((text) => {
            text.setPlaceholder('Passphrase').onChange((v) => { passphrase = v; });
            text.inputEl.type = 'password';
            text.inputEl.autocomplete = 'off';
            text.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') void submit(); });
          })
          .addButton((btn) => btn
            .setButtonText('Verify')
            .setCta()
            .onClick(() => void submit()));
      },
    }];
  }

  // Who the agenda is for. Defaults to the user of the dayGLANCE device
  // that paired this vault; the account's synced users fill the list.
  private viewerRow(): Row {
    return {
      name: 'Show tasks for',
      desc: this.host.viewerIsDefault()
        ? 'Set from the dayGLANCE device that paired this vault. Tasks, routines and calendars are filtered to this user; choose Everyone to see the whole account.'
        : 'Tasks, routines and calendars are filtered to this user; choose Everyone to see the whole account.',
      build: (setting) => setting.addDropdown((dd) => {
        const users = this.host.listUsers();
        const viewer = this.host.getViewer();
        const known = users.some((u) => u.syncId === viewer);
        dd.addOption('', 'Everyone');
        for (const u of users) dd.addOption(u.syncId, u.name);
        if (viewer && !known) dd.addOption(viewer, `Unknown user (${viewer.slice(0, 8)})`);
        dd.setValue(viewer ?? '');
        dd.onChange(async (v) => {
          await this.host.setViewer(v || null);
          this.refresh();
        });
      }),
    };
  }

  // Which notes beyond the daily notes are task sources. Folders and tags
  // are two ways to organize a vault; both are offered, neither privileged.
  //
  // These save when the field is left, not as it changes: a scope written
  // on every keystroke would take in the folder a half-typed path names.
  private scopeRows(): Row[] {
    const scope = (): VaultScope => this.host.getScope() ?? { folders: [], tags: [], completionWindowDays: SCOPE_WINDOW_DEFAULT_DAYS };
    const save = (patch: Partial<VaultScope>) => void this.host.setScope(normalizeScope({ ...scope(), ...patch }));
    return [{
      name: 'Daily notes are always task sources',
      desc: 'Add folders and/or tags to include other notes: their open tasks (and tasks completed within the window) become dayGLANCE tasks, stamped with an identity like daily-note tasks. Notes are brought in a few at a time.',
    }, {
      name: 'Folders',
      desc: 'One vault-relative folder per line, e.g. Projects. Every note under it is included.',
      build: (setting) => setting.addTextArea((ta) => {
        let folders = scope().folders.join('\n');
        ta.setPlaceholder('Projects\nAreas/Home').setValue(folders).onChange((v) => { folders = v; });
        ta.inputEl.rows = 3;
        ta.inputEl.addEventListener('blur', () => save({ folders: folders.split(/\r?\n/) }));
      }),
    }, {
      name: 'Tags',
      desc: 'One tag per line, with or without #. A note carrying the tag (or a nested tag under it) is included.',
      build: (setting) => setting.addTextArea((ta) => {
        let tags = scope().tags.join('\n');
        ta.setPlaceholder('project\nclient/acme').setValue(tags).onChange((v) => { tags = v; });
        ta.inputEl.rows = 3;
        ta.inputEl.addEventListener('blur', () => save({ tags: tags.split(/\r?\n/) }));
      }),
    }, {
      name: 'Completed-task window (days)',
      desc: `In included notes, completed tasks are tracked only when completed within this many days (${SCOPE_WINDOW_MIN_DAYS} to ${SCOPE_WINDOW_MAX_DAYS}). Open tasks are always tracked.`,
      build: (setting) => setting.addText((text) => {
        let windowDays = String(scope().completionWindowDays);
        text.setPlaceholder(String(SCOPE_WINDOW_DEFAULT_DAYS)).setValue(windowDays).onChange((v) => { windowDays = v; });
        text.inputEl.type = 'number';
        text.inputEl.min = String(SCOPE_WINDOW_MIN_DAYS);
        text.inputEl.max = String(SCOPE_WINDOW_MAX_DAYS);
        text.inputEl.addEventListener('blur', () => save({ completionWindowDays: Number(windowDays) }));
      }),
    }];
  }

  private projectNoteRows(): Row[] {
    const save = (patch: Partial<ProjectNoteSettings>) => void this.host.setProjectNotes(normalizeProjectNoteSettings({ ...this.host.getProjectNotes(), ...patch }));
    // A path field, saved when it is left.
    const pathRow = (key: 'projectsFolder' | 'goalsFolder' | 'projectTemplate' | 'goalTemplate' | 'dailyTemplate', name: string, desc: string, placeholder: string): Row => ({
      name,
      desc,
      build: (setting) => setting.addText((t) => {
        let value = this.host.getProjectNotes()[key];
        t.setPlaceholder(placeholder).setValue(value).onChange((v) => { value = v; });
        t.inputEl.addEventListener('blur', () => save({ [key]: value }));
      }),
    });
    const layoutLabels: Record<string, string> = {
      note: 'One note per project or goal',
      folder: 'A folder per project or goal, with an index note',
      nested: 'Folders nested under the goal (Goals/<goal>/<project>/)',
    };
    const rows: Row[] = [{
      name: 'How notes are created',
      desc: 'A dayGLANCE project or goal can create its own note here (from dayGLANCE, when the project is created). Linking an existing note never creates or moves anything; placement happens at creation only.',
    }, {
      name: 'Layout',
      desc: 'Where a new note goes. Nested: a goal gets a folder under the goals folder, and a project with a goal gets its folder inside it.',
      build: (setting) => setting.addDropdown((d) => {
        for (const l of PROJECT_NOTE_LAYOUTS) d.addOption(l, layoutLabels[l] ?? l);
        d.setValue(this.host.getProjectNotes().layout).onChange((v) => save({ layout: v as ProjectNoteSettings['layout'] }));
      }),
    },
    pathRow('projectsFolder', 'Projects folder', 'Vault-relative folder for new project notes (standalone projects under the nested layout too).', 'Projects'),
    pathRow('goalsFolder', 'Goals folder', 'Vault-relative folder for new goal notes.', 'Goals'),
    pathRow('projectTemplate', 'Project template', 'Optional: vault path of a template note. Rendered by Templater when it is installed and the template asks nothing interactively; otherwise {{title}}, {{date}} and {{goal}} are filled and the rest is left as is.', 'Templates/Project.md'),
    pathRow('goalTemplate', 'Goal template', 'Optional: vault path of a template note for goals, rendered the same way.', 'Templates/Goal.md'),
    pathRow('dailyTemplate', 'Daily note template', 'Optional: vault path of a template note for daily notes dayGLANCE creates (a task added to today, a completion-log entry). Rendered the same way, here, when the note is created; {{date}} and {{title}} are the note\'s date. Without it, the daily note template text from dayGLANCE settings is used.', 'Templates/Daily.md'),
    ];
    const issue = this.host.templateStatus?.() ?? null;
    if (issue) rows.push({ name: 'Template problem', desc: issue });
    return rows;
  }

  private editorRows(): Row[] {
    const save = (patch: Partial<EditorHidingSettings>) => void this.host.setEditorHiding({ ...this.host.getEditorHiding(), ...patch });
    return [{
      name: 'Hide dayGLANCE block ids',
      desc: 'In Live Preview, hide the ^dg- identity token at the end of a task line, except on the line the cursor is on. Block ids you created yourself are not affected.',
      build: (setting) => setting.addToggle((t) => t.setValue(this.host.getEditorHiding().hideBlockIds).onChange((v) => save({ hideBlockIds: v }))),
    }, {
      name: 'Hide completed tasks in project and goal notes',
      desc: 'In notes linked to a dayGLANCE project or goal, hide checked task lines in Live Preview and Reading view. The line stays in the note and shows again when the cursor is on it. Daily notes are not affected.',
      build: (setting) => setting.addToggle((t) => t.setValue(this.host.getEditorHiding().hideCompletedInLinkedNotes).onChange((v) => save({ hideCompletedInLinkedNotes: v }))),
    }, {
      name: 'Link to the exact paragraph',
      desc: 'When you add text to dayGLANCE, link the task to the paragraph or list item it starts in instead of the whole note. An ID you already have at the end of the block is reused; otherwise a short one is added there, which edits the note. A task line always links to the whole note.',
      build: (setting) => setting.addToggle((t) => t.setValue(this.host.getLinkToBlock()).onChange((v) => void this.host.setLinkToBlock(v))),
    }];
  }

  private unpairedRows(): Row[] {
    const howToPair = 'To pair: in dayGLANCE, open Settings → Obsidian Integration → Bridge plugin, click Start pairing, then enter the code here.';
    return [{
      name: 'Not paired',
      // What search reads. The row itself says which of the two applies,
      // once the vault has been asked: that check is async, a row is not.
      desc: howToPair,
      build: (setting) => {
        setting.setDesc('Checking for a pairing offer…');
        void readPairingOfferText(this.host.app).then((text) => {
          setting.setDesc(text !== null
            ? 'A pairing offer is waiting in this vault. Enter the code dayGLANCE is showing.'
            : howToPair);
        });
      },
    }, {
      name: 'Pairing code',
      desc: 'The one-time code dayGLANCE displays (xxxx-xxxx-xxxxx).',
      build: (setting) => {
        let code = '';
        const resultEl = resultLine(setting);
        setting
          .addText((text) => {
            text.setPlaceholder('xxxx-xxxx-xxxxx').onChange((v) => { code = v; });
            text.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') void this.pair(code, resultEl); });
          })
          .addButton((btn) => btn
            .setButtonText('Pair')
            .setCta()
            .onClick(() => void this.pair(code, resultEl)));
      },
    }];
  }

  private versionRow(): Row {
    const version = (this.host.plugin as Plugin & { manifest?: { version?: string } }).manifest?.version ?? '?';
    const built = buildTime();
    return {
      name: 'Version',
      desc: built ? `dayGLANCE Bridge v${version} · built ${built}` : `dayGLANCE Bridge v${version}`,
    };
  }

  private async pair(code: string, resultEl: HTMLElement): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    resultEl.setText('Checking…');
    try {
      const result = await submitPairingCode(this.host, code);
      if (result.ok) {
        new Notice(`dayGLANCE bridge: ${result.message}`);
        this.refresh(); // re-render into the paired view
      } else {
        resultEl.setText(result.message);
      }
    } finally {
      this.busy = false;
    }
  }
}
