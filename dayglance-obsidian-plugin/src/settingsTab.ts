// The plugin settings tab — the Obsidian-idiomatic front door for pairing.
// The command-palette entries remain (and the offer nudge points at both),
// but Settings → Community plugins → dayGLANCE Bridge is where users
// expect setup to live, and this tab is that: pairing status, code entry
// when an offer is waiting, a Sync now button, unpair (two-step), and the
// build stamp. All flow logic is shared with the modal (submitPairingCode
// in pairing.ts) and with the command-palette entries (the host callbacks),
// so the entry points cannot diverge.
//
// The tab is DECLARED, not drawn (Obsidian 1.13.0, the plugin's
// minAppVersion): getSettingDefinitions() returns its rows, Obsidian draws
// them and indexes them for settings search, and there is no display(). A
// row is one of three things:
//   - a `control`, where the setting is a plain value Obsidian can bind
//     (the toggles, the dropdowns, the day count). Nothing here is stored in
//     `plugin.settings`, so getControlValue / setControlValue map each key
//     to the host;
//   - a row drawn by hand (`row()`), where there is a flow rather than a
//     value: a button, a code or a passphrase to check, or a text field that
//     must not save while it is being typed;
//   - a name and a description, where the row only informs.
// To redraw after the SET of rows changes, call update(). The definitions
// are made again each time, so keep getSettingDefinitions() free of I/O.

import { Notice, PluginSettingTab, type App, type ButtonComponent, type Plugin, type Setting, type SettingDefinition, type SettingDefinitionGroup, type SettingDefinitionItem } from 'obsidian';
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

/** The settings Obsidian binds itself; the keys of getControlValue and setControlValue. */
type ControlKey = 'viewer' | 'completionWindowDays' | 'layout' | 'hideBlockIds' | 'hideCompletedInLinkedNotes' | 'linkToBlock';
type Definition = SettingDefinition<ControlKey>;

/**
 * A row drawn by hand. The name and the description are also what settings
 * search matches. They are set on the row here as well: Obsidian's
 * documentation does not say whether it has done so before `render` runs.
 * `build` may return what to undo when the row is taken down.
 */
const row = (name: string, desc: string, build: (setting: Setting) => void | (() => void)): Definition => ({
  name,
  desc,
  render: (setting) => {
    setting.setName(name).setDesc(desc);
    return build(setting);
  },
});

const group = (heading: string, items: Definition[]): SettingDefinitionGroup<ControlKey> => ({ type: 'group', heading, items });

const LAYOUT_LABELS: Record<ProjectNoteSettings['layout'], string> = {
  note: 'One note per project or goal',
  folder: 'A folder per project or goal, with an index note',
  nested: 'Folders nested under the goal (Goals/<goal>/<project>/)',
};

export class BridgeSettingTab extends PluginSettingTab {
  private host: BridgeSettingsHost;
  private busy = false;
  private syncing = false;

  constructor(host: BridgeSettingsHost) {
    super(host.app, host.plugin);
    this.host = host;
  }

  getSettingDefinitions(): SettingDefinitionItem<ControlKey>[] {
    const pairing = this.host.getPairing();
    return [
      ...(pairing ? this.pairedRows(pairing) : this.unpairedRows()),
      ...(pairing ? [
        group('dayGLANCE account', this.accountRows()),
        group('Vault task scope', this.scopeRows()),
        group('Project and goal notes', this.projectNoteRows()),
      ] : []),
      group('Editor', this.editorRows()),
      // Shown in BOTH states: "which main.js is this vault actually loading?"
      // is a debugging question that comes up exactly when things are broken,
      // so it must not depend on pairing state.
      group('About', [this.versionRow()]),
    ];
  }

  // Where the controls' values live: with the host, which owns data.json's
  // shape and what a change sets off (a scope change starts a rescan, an
  // editor setting is applied to the open windows).
  getControlValue(key: string): unknown {
    switch (key as ControlKey) {
      case 'viewer': return this.host.getViewer() ?? '';
      case 'completionWindowDays': return this.scope().completionWindowDays;
      case 'layout': return this.host.getProjectNotes().layout;
      case 'hideBlockIds': return this.host.getEditorHiding().hideBlockIds;
      case 'hideCompletedInLinkedNotes': return this.host.getEditorHiding().hideCompletedInLinkedNotes;
      case 'linkToBlock': return this.host.getLinkToBlock();
      default: return undefined;
    }
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key as ControlKey) {
      case 'viewer':
        await this.host.setViewer(typeof value === 'string' && value !== '' ? value : null);
        // The row's description says whether this is still the pairing's default.
        this.update();
        return;
      case 'completionWindowDays': return this.saveScope({ completionWindowDays: Number(value) });
      case 'layout': return this.saveProjectNotes({ layout: value as ProjectNoteSettings['layout'] });
      case 'hideBlockIds': return this.host.setEditorHiding({ ...this.host.getEditorHiding(), hideBlockIds: value === true });
      case 'hideCompletedInLinkedNotes': return this.host.setEditorHiding({ ...this.host.getEditorHiding(), hideCompletedInLinkedNotes: value === true });
      case 'linkToBlock': return this.host.setLinkToBlock(value === true);
      default:
    }
  }

  /**
   * The pairing changed somewhere other than this tab (the command-palette
   * dialog, the Unpair command, settings synced from another copy). The rows
   * depend on it, and so does the search index, which Obsidian otherwise
   * builds once, when the plugin loads. Safe while Settings is closed.
   */
  pairingChanged(): void {
    this.update();
  }

  // Each save writes ONE field onto the settings as they are at that moment,
  // never onto a copy taken when the tab was drawn: settings synced from
  // another copy of the vault can change under an open tab.
  private scope(): VaultScope {
    return this.host.getScope() ?? { folders: [], tags: [], completionWindowDays: SCOPE_WINDOW_DEFAULT_DAYS };
  }

  private saveScope(patch: Partial<VaultScope>): Promise<void> {
    return this.host.setScope(normalizeScope({ ...this.scope(), ...patch }));
  }

  private saveProjectNotes(patch: Partial<ProjectNoteSettings>): Promise<void> {
    return this.host.setProjectNotes(normalizeProjectNoteSettings({ ...this.host.getProjectNotes(), ...patch }));
  }

  /**
   * A code or a passphrase, checked: one at a time, the button busy while it
   * runs, a refusal on the row's own error line. An accepted one changes
   * which rows there are.
   */
  private async check(setting: Setting, button: ButtonComponent, label: string, run: () => Promise<{ ok: boolean; message: string }>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    setting.setErrorMessage(null);
    button.setButtonText('Checking…').setDisabled(true);
    try {
      const result = await run();
      if (result.ok) {
        new Notice(`dayGLANCE bridge: ${result.message}`);
        this.update();
      } else {
        setting.setErrorMessage(result.message);
      }
    } finally {
      this.busy = false;
      button.setButtonText(label).setDisabled(false);
    }
  }

  private pairedRows(pairing: BridgePairing): Definition[] {
    const rows: Definition[] = [{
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
      rows.push(row(
        'This copy is behind the vault\'s pairing',
        `The vault was paired again on ${when}, and this copy still holds the pairing from ${pairedSince(pairing)}. Until it catches up it applies no dayGLANCE changes and reports none of its own; another copy of the vault handles both. Restart Obsidian here if plugin settings sync is on (the pairing arrives with it), or start pairing again in dayGLANCE and enter the code here.`,
        (setting) => { setting.setClass('mod-warning'); },
      ));
    }

    rows.push(row(
      'Sync now',
      'Drain pending dayGLANCE changes into this vault and refresh the heartbeat. The same action as the command-palette entry; syncing also runs on its own every 30 seconds while Obsidian is open.',
      (setting) => {
        setting.addButton((btn) => btn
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
          }));
      },
    ));

    rows.push(row(
      'Unpair dayGLANCE',
      'Forget this vault’s pairing credentials and stop the bridge. dayGLANCE reverts to direct vault access on its next sync. Also revoke the device token on your GLANCEvault server. Unpairing only forgets the local half.',
      (setting) => {
        // Two-step unpair: a single stray click on a settings page must not
        // tear down the pairing. The first click arms the button; the second
        // (within the timeout) unpairs; anything else disarms.
        let armed = false;
        let disarmTimer: number | null = null;
        const disarm = () => {
          if (disarmTimer !== null) window.clearTimeout(disarmTimer);
          disarmTimer = null;
        };
        setting.addButton((btn) => btn
          .setButtonText('Unpair')
          .setDestructive()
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
            disarm();
            await this.host.unpair();
            this.update();
          }));
        return disarm;
      },
    ));
    return rows;
  }

  // The sidebar view reads the account's task rows directly from
  // GLANCEvault, which needs the account root key on this device. The
  // passphrase field is transient: it derives the key (PBKDF2, the same
  // derivation dayGLANCE runs) into the plugin's own IndexedDB store and is
  // discarded. Nothing here is written to data.json, which Obsidian Sync
  // would carry to every copy of the vault.
  private accountRows(): Definition[] {
    if (this.host.agendaKeyState() === 'ready') {
      return [this.viewerRow(), row(
        'Sync passphrase verified on this device',
        'The dayGLANCE agenda view can read your tasks. The key is stored only on this device; the passphrase itself was not kept.',
        (setting) => {
          setting
            .addButton((btn) => btn
              .setButtonText('Open agenda')
              .setCta()
              .onClick(() => void this.host.openAgenda()))
            .addButton((btn) => btn
              .setButtonText('Forget')
              .setDestructive()
              .onClick(async () => {
                await this.host.forgetPassphrase();
                this.update();
              }));
        },
      )];
    }
    return [row(
      'Sync passphrase',
      'Your dayGLANCE database-sync passphrase. Needed once per device so the agenda view can decrypt your tasks. It is used to derive a key and then discarded.',
      (setting) => {
        let passphrase = '';
        let submit = (): void => {};
        setting
          .addText((text) => {
            text.setPlaceholder('Passphrase').onChange((v) => { passphrase = v; });
            text.inputEl.type = 'password';
            text.inputEl.autocomplete = 'off';
            text.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
          })
          .addButton((btn) => {
            submit = () => void this.check(setting, btn, 'Verify', () => this.host.verifyPassphrase(passphrase));
            btn.setButtonText('Verify').setCta().onClick(submit);
          });
      },
    )];
  }

  // Who the agenda is for. Defaults to the user of the dayGLANCE device
  // that paired this vault; the account's synced users fill the list.
  private viewerRow(): Definition {
    const users = this.host.listUsers();
    const viewer = this.host.getViewer();
    const options: Record<string, string> = { '': 'Everyone' };
    for (const u of users) options[u.syncId] = u.name;
    if (viewer && !(viewer in options)) options[viewer] = `Unknown user (${viewer.slice(0, 8)})`;
    return {
      name: 'Show tasks for',
      desc: this.host.viewerIsDefault()
        ? 'Set from the dayGLANCE device that paired this vault. Tasks, routines and calendars are filtered to this user; choose Everyone to see the whole account.'
        : 'Tasks, routines and calendars are filtered to this user; choose Everyone to see the whole account.',
      control: { type: 'dropdown', key: 'viewer', options },
    };
  }

  // Which notes beyond the daily notes are task sources. Folders and tags
  // are two ways to organize a vault; both are offered, neither privileged.
  //
  // The two lists are drawn by hand because they must save when the field
  // is LEFT: a scope written while it is typed would take in the folder a
  // half-typed path names, and stamp its notes. The day count is a `number`
  // control, which commits on blur or Enter.
  private scopeRows(): Definition[] {
    const listRow = (key: 'folders' | 'tags', name: string, desc: string, placeholder: string): Definition => row(name, desc, (setting) => {
      setting.addTextArea((ta) => {
        let typed = this.scope()[key].join('\n');
        ta.setPlaceholder(placeholder).setValue(typed).onChange((v) => { typed = v; });
        ta.inputEl.rows = 3;
        ta.inputEl.addEventListener('blur', () => void this.saveScope({ [key]: typed.split(/\r?\n/) }));
      });
    });
    return [{
      name: 'Daily notes are always task sources',
      desc: 'Add folders and/or tags to include other notes: their open tasks (and tasks completed within the window) become dayGLANCE tasks, stamped with an identity like daily-note tasks. Notes are brought in a few at a time.',
    },
    listRow('folders', 'Folders', 'One vault-relative folder per line, e.g. Projects. Every note under it is included.', 'Projects\nAreas/Home'),
    listRow('tags', 'Tags', 'One tag per line, with or without #. A note carrying the tag (or a nested tag under it) is included.', 'project\nclient/acme'),
    {
      name: 'Completed-task window (days)',
      desc: `In included notes, completed tasks are tracked only when completed within this many days (${SCOPE_WINDOW_MIN_DAYS} to ${SCOPE_WINDOW_MAX_DAYS}). Open tasks are always tracked.`,
      control: {
        type: 'number',
        key: 'completionWindowDays',
        placeholder: String(SCOPE_WINDOW_DEFAULT_DAYS),
        defaultValue: SCOPE_WINDOW_DEFAULT_DAYS,
        min: SCOPE_WINDOW_MIN_DAYS,
        max: SCOPE_WINDOW_MAX_DAYS,
        step: 1,
        validate: (days) => (Number.isFinite(days) && days >= SCOPE_WINDOW_MIN_DAYS && days <= SCOPE_WINDOW_MAX_DAYS
          ? undefined
          : `Enter a number of days from ${SCOPE_WINDOW_MIN_DAYS} to ${SCOPE_WINDOW_MAX_DAYS}.`),
      },
    }];
  }

  private projectNoteRows(): Definition[] {
    // A path, saved when the field is left: saving trims it and puts the
    // default back in an empty folder field, which must not happen under
    // the cursor of someone clearing the field to type another.
    const pathRow = (key: 'projectsFolder' | 'goalsFolder' | 'projectTemplate' | 'goalTemplate' | 'dailyTemplate', name: string, desc: string, placeholder: string): Definition => row(name, desc, (setting) => {
      setting.addText((t) => {
        let typed = this.host.getProjectNotes()[key];
        t.setPlaceholder(placeholder).setValue(typed).onChange((v) => { typed = v; });
        t.inputEl.addEventListener('blur', () => void this.saveProjectNotes({ [key]: typed }));
      });
    });
    const rows: Definition[] = [{
      name: 'How notes are created',
      desc: 'A dayGLANCE project or goal can create its own note here (from dayGLANCE, when the project is created). Linking an existing note never creates or moves anything; placement happens at creation only.',
    }, {
      name: 'Layout',
      desc: 'Where a new note goes. Nested: a goal gets a folder under the goals folder, and a project with a goal gets its folder inside it.',
      control: {
        type: 'dropdown',
        key: 'layout',
        options: Object.fromEntries(PROJECT_NOTE_LAYOUTS.map((l) => [l, LAYOUT_LABELS[l] ?? l])),
      },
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

  private editorRows(): Definition[] {
    return [{
      name: 'Hide dayGLANCE block ids',
      desc: 'In Live Preview, hide the ^dg- identity token at the end of a task line, except on the line the cursor is on. Block ids you created yourself are not affected.',
      control: { type: 'toggle', key: 'hideBlockIds' },
    }, {
      name: 'Hide completed tasks in project and goal notes',
      desc: 'In notes linked to a dayGLANCE project or goal, hide checked task lines in Live Preview and Reading view. The line stays in the note and shows again when the cursor is on it. Daily notes are not affected.',
      control: { type: 'toggle', key: 'hideCompletedInLinkedNotes' },
    }, {
      name: 'Link to the exact paragraph',
      desc: 'When you add text to dayGLANCE, link the task to the paragraph or list item it starts in instead of the whole note. An ID you already have at the end of the block is reused; otherwise a short one is added there, which edits the note. A task line always links to the whole note.',
      control: { type: 'toggle', key: 'linkToBlock' },
    }];
  }

  private unpairedRows(): Definition[] {
    // What search reads, and what the row says once the vault has been
    // asked and holds no offer. That check is async; drawing a row is not.
    const howToPair = 'To pair: in dayGLANCE, open Settings → Obsidian Integration → Bridge plugin, click Start pairing, then enter the code here.';
    return [row('Not paired', howToPair, (setting) => {
      setting.setDesc('Checking for a pairing offer…');
      void readPairingOfferText(this.host.app).then((text) => {
        setting.setDesc(text !== null
          ? 'A pairing offer is waiting in this vault. Enter the code dayGLANCE is showing.'
          : howToPair);
      });
    }), row('Pairing code', 'The one-time code dayGLANCE displays (xxxx-xxxx-xxxxx).', (setting) => {
      let code = '';
      let submit = (): void => {};
      setting
        .addText((text) => {
          text.setPlaceholder('xxxx-xxxx-xxxxx').onChange((v) => { code = v; });
          text.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        })
        .addButton((btn) => {
          submit = () => void this.check(setting, btn, 'Pair', () => submitPairingCode(this.host, code));
          btn.setButtonText('Pair').setCta().onClick(submit);
        });
    })];
  }

  private versionRow(): Definition {
    const version = (this.host.plugin as Plugin & { manifest?: { version?: string } }).manifest?.version ?? '?';
    const built = buildTime();
    return {
      name: 'Version',
      desc: built ? `dayGLANCE Bridge v${version} · built ${built}` : `dayGLANCE Bridge v${version}`,
    };
  }
}
