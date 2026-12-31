// Bridge scenario harness: project and goal notes (companion §4.3), the
// 2026-09-04 rulings. Real plugin transport and map writer, real sync hook.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const effects: Array<{ fn: () => unknown; deps?: unknown[] }> = [];
vi.mock('react', () => ({
  useEffect: (fn: () => unknown, deps?: unknown[]) => { effects.push({ fn, deps }); },
  useCallback: (fn: unknown) => fn,
  useRef: (init: unknown) => ({ current: init }),
}));
vi.mock('../../src/obsidian.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    tryRestoreVaultAccess: vi.fn(async () => null),
    getVaultAccess: vi.fn(async () => null),
    syncObsidianVault: vi.fn(async () => ({ dailyNotes: {}, scheduledTasks: [], inboxTasks: [] })),
    syncObsidianVaultNative: vi.fn(async () => null),
    writeTaskStateToFile: vi.fn(async () => true),
    writeTaskStateNative: vi.fn(() => false),
    readWikiNote: vi.fn(async () => null),
    writeWikiNote: vi.fn(async () => {}),
    scanVaultNotes: vi.fn(async () => ({ names: [], unportable: [] })),
    vaultHasTasksPlugin: vi.fn(async () => false),
    detectTasksPluginNative: vi.fn(() => null),
    detectTasksPluginNativeAsync: vi.fn(async () => null),
    readVaultHeartbeat: vi.fn(async () => ({ paired: true, tsMs: Date.now(), accountId: 'acc-1', deviceId: 'plugin-dev' })),
    readVaultHeartbeatNative: vi.fn(() => null),
    readVaultHeartbeatNativeAsync: vi.fn(async () => null),
  };
});
vi.mock('../../src/native.js', () => ({
  isNativeAndroid: () => false, isNativeApp: () => false,
  nativeGetVaultConfig: vi.fn(() => null), nativeGetNote: vi.fn(() => null), nativeWriteNote: vi.fn(), nativeOpenNote: vi.fn(),
  nativeListNotes: vi.fn(() => []), nativeSetVaultSettings: vi.fn(), nativeSetLaunchOnWrite: vi.fn(),
}));
vi.mock('../../src/utils/obsidianBridgeMode.js', () => ({ recordBridgeMode: vi.fn(), reconcileArchivedBaseline: vi.fn(() => null) }));

const { createScenario, VAULT_URL, ACCOUNT_ID, until, advanceFake } = await import('./harness');
const { default: useObsidianSync } = await import('../../src/hooks/useObsidianSync.js');
const { flushBridgeOutbox, emitBridgeIntent, __resetBridgeStreamForTests } = await import('../../src/utils/obsidianBridgeStream.js');
const { NoteBlockWriter } = await import('../src/noteBlocks');
const { parseYaml } = await import('obsidian');
const { noteTextHash, bridgeNoteDescriptionLoader, importBridgeSubkey, openBridgeEnvelope, BRIDGE_VAULT_APP, BRIDGE_INTENT_PREFIX } = await import('@glance-apps/obsidian-format');
const { readWikiNote, readVaultHeartbeat, vaultHasTasksPlugin } = await import('../../src/obsidian.js');
const { topProjectOrder, sendToBottomIds, applyProjectReorder, sortByProjectOrder } = await import('../../src/utils/projectOrder.js');
const { readRetiredTaskIds } = await import('../../src/utils/retiredTaskIds.js');
const { applyRemoteEntity, makeEntityId, reconcileCrossList } = await import('@glance-apps/dayglance-vault');
const { preserveStickyFields } = await import('../../src/utils/preserveStickyFields.js');
const { stampTimestamps } = await import('../../src/utils/stampTimestamps.js');
const { buildMcpReadState, handleMcpRequest } = await import('@glance-apps/dayglance-mcp/model');
const { enrichGoalTreeDescriptions, splitDescriptionWrite, writeLinkedDescription } = await import('../../src/utils/mcpNoteDescriptions.js');

type Row = Record<string, any>;

/** `folder: false` is a device that cannot read the vault folder: no handle, so no Obsidian cycle runs and no posture is recorded (a phone paired through GLANCEvault). */
function mountDevice(name: string, lists: { projects?: Row[]; goals?: Row[] } = {}, { folder = true }: { folder?: boolean } = {}) {
  const store = new Map<string, string>();
  const ls = { getItem: (k: string) => (store.has(k) ? store.get(k)! : null), setItem: (k: string, v: string) => { store.set(k, String(v)); }, removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear() };
  const activate = () => { (globalThis as any).localStorage = ls; };
  const run = async <T,>(fn: () => Promise<T> | T): Promise<T> => { activate(); const out = await fn(); await advanceFake(300); return out; };
  ls.setItem('dayglance-vault-config', JSON.stringify({ enabled: true, vaultUrl: VAULT_URL, vaultToken: `token-${name}`, accountId: ACCOUNT_ID }));
  const state = { tasks: [] as Row[], inbox: [] as Row[], recycleBin: [] as Row[], projects: lists.projects ?? [], goals: lists.goals ?? [] };
  const tasksRef = { current: state.tasks };
  const inboxRef = { current: state.inbox };
  const replace = (arr: Row[], next: Row[]) => { arr.splice(0, arr.length, ...next); };
  const setTasks = (up: Row[] | ((p: Row[]) => Row[])) => { replace(state.tasks, typeof up === 'function' ? up([...state.tasks]) : up); };
  const setUnscheduledTasks = (up: Row[] | ((p: Row[]) => Row[])) => { replace(state.inbox, typeof up === 'function' ? up([...state.inbox]) : up); };
  const updateProject = (id: string, updates: Row) => { for (const p of state.projects) if (p.id === id) Object.assign(p, updates); };
  const updateGoal = (id: string, updates: Row) => { for (const g of state.goals) if (g.id === id) Object.assign(g, updates); };
  effects.length = 0;
  activate();
  const api = useObsidianSync({
    isTrayMode: false, dataLoaded: true,
    tasks: state.tasks, setTasks, unscheduledTasks: state.inbox, setUnscheduledTasks,
    setDailyNotes: vi.fn(), setWikilinkCandidates: vi.fn(), setUnportableVaultFiles: vi.fn(),
    obsidianConfig: { enabled: true, dailyNotesPath: 'Daily', dailyNotePattern: 'yyyy-MM-dd', taskHeading: '## Tasks' },
    setObsidianConfig: vi.fn(), obsidianLaunchOnWrite: null, obsidianCompletionDates: false, obsidianSyncError: null,
    setObsidianSyncStatus: vi.fn(), setObsidianSyncError: vi.fn(), setObsidianLastSynced: vi.fn(), setObsidianSyncNotice: vi.fn(),
    obsidianVaultHandleRef: { current: folder ? {} : null }, obsidianSyncInProgressRef: { current: false }, obsidianPrevTaskStateRef: { current: {} },
    obsidianTasksRef: tasksRef, obsidianInboxRef: inboxRef,
    recycleBin: state.recycleBin, setRecycleBin: vi.fn(),
    projects: state.projects, goals: state.goals, updateProject, updateGoal,
  });
  const myEffects = [...effects];
  if (folder) api.bridgeHeartbeatRef.current = { obsidianRunning: true, pluginAuthoritative: true };
  return {
    name, state, api, store, run,
    sync: () => run(() => until(api.performObsidianSync())),
    /** Push everything the app has queued: emitBridgeIntent's own flush is fire-and-forget and may have read the outbox before a later emit. */
    flush: () => run(async () => {
      for (let i = 0; i < 4; i++) {
        await until(flushBridgeOutbox());
        if (JSON.parse(store.get('dayglance-bridge-outbox') ?? '[]').length === 0) break;
      }
    }),
    /** Run the writeback effect, then push EVERYTHING it queued (a pass can emit several intents; the first emit's own flush may read the outbox before the rest land). */
    writeback: () => run(async () => {
      for (const e of myEffects) if (e.deps?.length === 3) e.fn();
      await advanceFake(50);
      for (let i = 0; i < 6; i++) {
        await until(flushBridgeOutbox());
        if (JSON.parse(store.get('dayglance-bridge-outbox') ?? '[]').length === 0) break;
      }
    }),
    patch: (id: string, fields: Row) => {
      const bump = (list: Row[]) => list.map((x) => (x.id === id ? { ...x, ...fields, lastModified: new Date().toISOString() } : x));
      setTasks(bump); setUnscheduledTasks(bump);
    },
    all: () => [...state.tasks, ...state.inbox],
    /** Emit one raw intent from this device and push it to the vault. */
    emit: (type: string, fields: Record<string, unknown>) => run(async () => {
      if (!emitBridgeIntent(type, fields)) throw new Error(`emit ${type} refused`);
      await until(flushBridgeOutbox());
    }),
    /** A task born in dayGLANCE (random id, no vault fields), scheduled or in the inbox. */
    add: (task: Row) => {
      const t = { id: `t-${Math.random().toString(36).slice(2, 10)}`, completed: false, lastModified: new Date().toISOString(), ...task };
      if (t.date) setTasks((prev) => [...prev, t]); else setUnscheduledTasks((prev) => [...prev, t]);
      return t.id;
    },
  };
}

let s: Awaited<ReturnType<typeof createScenario>>;
let A: ReturnType<typeof mountDevice>;
let blocks: InstanceType<typeof NoteBlockWriter>;

const frontmatterOf = (path: string) => { const t = s.text(path) ?? ''; const end = t.indexOf('\n---', 4); return parseYaml(t.slice(4, end + 1)); };

async function boot(lists: { projects?: Row[]; goals?: Row[] }): Promise<void> {
  await s.plugin.transport.drain();
  A = mountDevice('A', lists);
  await A.sync();
  for (let i = 0; i < 5 && s.plugin.transport.stampingState() !== 'armed'; i++) { await s.advance(1000); await s.plugin.transport.drain(); }
  if (s.plugin.transport.stampingState() !== 'armed') throw new Error('boot: plugin not armed');
  // The applier lease claimed on the first drain settles before any scenario
  // emits (ONE APPLIER PER VAULT, scope scenario 22).
  await s.advance(2500);
  // The map writer, wired as main.ts wires it, fed by the app's lists in place of the mirror.
  blocks = new NoteBlockWriter({
    app: s.plugin.app,
    paired: () => true,
    linkedNotes: () => s.plugin.transport.linkedNotes(),
    blockInputs: () => ({ projects: A.state.projects, goals: A.state.goals }),
    bufferDirty: (p) => s.plugin.transport.bufferDirty(p),
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-09-04T12:00:00.000Z') });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { cb(); return 1; });
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  __resetBridgeStreamForTests();
  s = await createScenario();
});
afterEach(() => { blocks?.dispose(); s.plugin.shutdown(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('project and goal notes: creation, the maintained map, the project field', () => {
  it('1. a project born in dayGLANCE gets the default note (no Dataview: sentences, no fences), the id key, and a three-key map that task changes never touch', async () => {
    const goal = { id: 'g1', title: 'Home', status: 'active' };
    const project = { id: 'p1', title: 'House', status: 'active', goalId: 'g1' };
    await boot({ projects: [project], goals: [goal] });
    expect(A.api.createProjectNote('project', 'p1', { title: 'House', goalId: 'g1' })).toBe(true);
    await A.flush();
    await s.plugin.transport.drain();
    await s.advance(3000);
    await A.sync();
    expect(project.obsidianNotePath).toBe('Projects/House.md');
    const text = s.text('Projects/House.md')!;
    expect(text).toContain('# House\n');
    expect(text).toContain('## Tasks\n- [ ] \n');
    expect(text).toContain('## Done\nWith the Dataview plugin installed');
    expect(text).not.toContain('```');
    expect(text).toContain('## Log\n- 2026-09-04 Created\n');
    expect(frontmatterOf('Projects/House.md')['dayglance-id']).toBe('p1');

    await blocks.tick();
    const writes = s.plugin.app.vault.writes;
    expect(frontmatterOf('Projects/House.md').dayglance).toEqual({ kind: 'project', status: 'active', goal: 'Home' });
    // No counts: neither a tick nor a task change writes again.
    await blocks.tick();
    await s.advance(6 * 60_000);
    await blocks.tick();
    expect(s.plugin.app.vault.writes).toBe(writes);
  });

  it('2. with Dataview installed the note carries exactly one query section; the goal note two', async () => {
    (s.plugin.app as any).plugins.plugins.dataview = {};
    await boot({ projects: [{ id: 'p1', title: 'House', status: 'active' }], goals: [{ id: 'g1', title: 'Home', status: 'active' }] });
    const q1 = A.api.createProjectNote('project', 'p1', { title: 'House' });
    const q2 = A.api.createProjectNote('goal', 'g1', { title: 'Home' });
    expect(q1 && q2).toBe(true);
    await A.flush();
    await s.plugin.transport.drain();
    const house = s.text('Projects/House.md')!;
    expect((house.match(/```dataview/g) || []).length).toBe(1);
    expect(house).toContain('FROM "Daily"\nFLATTEN file.lists AS item\nWHERE item.project = this.file.link');
    const home = s.text('Goals/Home.md')!;
    expect((home.match(/```dataview/g) || []).length).toBe(2);
    expect(home).toContain('WHERE dayglance.goal = this.file.link');
    expect(home).toContain('item.project.dayglance.goal = this.file.link');
  });

  it('3. the goal key is a wikilink once the goal note exists, and a goal reassignment is the one thing that rewrites the map', async () => {
    const goals = [{ id: 'g1', title: 'Home', status: 'active', obsidianNotePath: 'Goals/Home.md' }, { id: 'g2', title: 'Work', status: 'active' }];
    const projects = [{ id: 'p1', title: 'House', status: 'active', goalId: 'g1' }];
    await boot({ projects, goals });
    await s.write('Goals/Home.md', '---\ndayglance-id: g1\n---\n# Home\n');
    await s.write('Projects/House.md', '---\ndayglance-id: p1\n---\n# House\n');
    s.plugin.transport.linkTick();
    await s.advance(10_500); // the note was just changed by hand: the plugin waits (scope 22b)
    await blocks.tick();
    expect(frontmatterOf('Projects/House.md').dayglance).toEqual({ kind: 'project', status: 'active', goal: '[[Goals/Home]]' });
    expect(frontmatterOf('Goals/Home.md').dayglance).toEqual({ kind: 'goal', status: 'active' });
    const writes = s.plugin.app.vault.writes;
    projects[0].goalId = 'g2';
    await s.advance(6 * 60_000);
    await blocks.tick();
    expect(frontmatterOf('Projects/House.md').dayglance).toEqual({ kind: 'project', status: 'active', goal: 'Work' });
    expect(s.plugin.app.vault.writes).toBe(writes + 1);
  });

  it('4. a daily-note task reassigned to an UNLINKED project gets the project field on its line; an Obsidian edit of the field reassigns it back', async () => {
    const projects = [{ id: 'p2', title: 'Garden', status: 'active' }, { id: 'p3', title: 'Attic', status: 'active' }];
    await boot({ projects });
    await s.write('Daily/2026-09-04.md', '## Tasks\n- [ ] Call the plumber\n');
    for (let i = 0; i < 40; i++) await s.advance(1000);
    await A.sync();
    const task = A.all()[0];
    expect(task.id).toMatch(/^obsidian-dg-/);
    expect(task.projectId).toBeUndefined();

    A.patch(task.id, { projectId: 'p2' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text('Daily/2026-09-04.md')).toMatch(/- \[ \] Call the plumber \[project:: Garden\] \^dg-/);
    for (let i = 0; i < 40; i++) await s.advance(1000);
    await A.sync();
    expect(A.all()[0].projectId).toBe('p2');
    expect(A.all()[0].title).toBe('Call the plumber #obsidian');

    const edited = s.text('Daily/2026-09-04.md')!.replace('[project:: Garden]', '[project:: Attic]');
    await s.write('Daily/2026-09-04.md', edited);
    for (let i = 0; i < 40; i++) await s.advance(1000);
    await A.sync();
    expect(A.all()[0].projectId).toBe('p3');
  });

  // ── Project routing (owner, 2026-09-05): a task assigned to a linked
  // project LIVES in that note. No folder scope is set in any of these:
  // the link is the scope.
  const NOTE = 'Projects/House.md';
  async function bootLinked(extraProjects: Row[] = []): Promise<Row> {
    const project = { id: 'p1', title: 'House', status: 'active' };
    await boot({ projects: [project, ...extraProjects] });
    expect(A.api.createProjectNote('project', 'p1', { title: 'House' })).toBe(true);
    await A.flush();
    await s.plugin.transport.drain();
    await s.advance(3000);
    await A.sync();
    expect(project.obsidianNotePath).toBe(NOTE);
    expect(s.plugin.transport.linkedNotes().has(NOTE)).toBe(true);
    return project;
  }
  const lineFor = (title: string) => new RegExp(`- \\[ \\] ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\^dg-[a-z0-9]{8}`);

  it('5. a task born in dayGLANCE under a linked project lands in the note under a derived token, the schedule as metadata, and round-trips under that id', async () => {
    await bootLinked();
    const before = A.all().length;
    const scheduledId = A.add({ title: 'Buy hinges', projectId: 'p1', date: '2026-09-06', startTime: '10:00', duration: 30 });
    const inboxId = A.add({ title: 'Price the gate', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    const text = s.text(NOTE)!;
    expect(text).toMatch(/- \[ \] 10:00-10:30 Buy hinges \[scheduled:: 2026-09-06\] \^dg-[a-z0-9]{8}/);
    expect(text).toMatch(lineFor('Price the gate'));
    // Under ## Tasks, at the section's end, before ## Done.
    expect(text.indexOf('## Tasks')).toBeLessThan(text.indexOf('Buy hinges'));
    expect(text.indexOf('Buy hinges')).toBeLessThan(text.indexOf('## Done'));
    // Identity moved on enqueue: the app task now carries the derived id and its home.
    const bound = A.all().filter((t) => t.projectId === 'p1');
    expect(bound).toHaveLength(2);
    for (const t of bound) {
      expect(t.id).toMatch(/^obsidian-dg-/);
      expect(t.obsidianNotePath).toBe(NOTE);
      expect(t.importSource).toBe('obsidian');
      expect(t.title).toMatch(/ #obsidian$/);
    }
    expect(A.all().find((t) => t.id === scheduledId)).toBeUndefined();
    expect(A.all().find((t) => t.id === inboxId)).toBeUndefined();
    const ids = bound.map((t) => t.id).sort();
    // The observation round trip keeps ONE task per line, same ids, same assignment and schedule.
    await s.settle();
    await A.sync();
    expect(A.all().length).toBe(before + 2);
    expect(A.all().filter((t) => t.projectId === 'p1').map((t) => t.id).sort()).toEqual(ids);
    expect(A.state.tasks.find((t) => t.title.startsWith('Buy hinges'))).toMatchObject({ date: '2026-09-06', startTime: '10:00', projectId: 'p1' });
    expect(A.state.inbox.find((t) => t.title.startsWith('Price the gate'))).toMatchObject({ projectId: 'p1' });
    // A second writeback pass writes nothing more.
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
  });

  it('5a. ONE TASK, TWO DEVICES, ONE LINE (2026-12-31): a task scheduled before it reached the note, placed by two devices that write the date differently, gets one token and one line; and one placed undated by the other keeps its time', async () => {
    const project = await bootLinked();
    const B = mountDevice('B', { projects: [{ ...project }] });
    vi.mocked(vaultHasTasksPlugin).mockImplementation(async () => localStorage.getItem('dayglance-vault-config')!.includes('token-B'));
    await B.sync();
    const both = { projectId: 'p1', date: '2026-09-04', startTime: '11:00', duration: 30 };
    for (const d of [A, B]) d.add({ id: 'uuid-1', title: 'Oil the lock', ...both });
    // The other device still has it as it was in the Inbox.
    B.add({ id: 'uuid-2', title: 'Sand the door', projectId: 'p1' });
    A.add({ id: 'uuid-2', title: 'Sand the door', ...both });
    for (const d of [B, A]) { await d.writeback(); await s.plugin.transport.drain(); }
    const lines = s.text(NOTE)!.split('\n').filter((l) => /Oil the lock|Sand the door/.test(l));
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l).toMatch(/- \[ \] 11:00-11:30 .*2026-09-04.* \^dg-/);
    const ids = (d: typeof A) => d.all().filter((t) => /Oil the lock|Sand the door/.test(t.title)).map((t) => t.id).sort();
    expect(ids(A)).toEqual(ids(B));
  });

  it('5c. THE LINE BEFORE THE RENAME (2026-12-31): a device that reads another\'s line for a task before the sync brings the rename knows it for its own, keeps its newer edit, and writes no second line', async () => {
    const project = await bootLinked();
    const B = mountDevice('B', { projects: [{ ...project }] });
    A.add({ id: 'uuid-1', title: 'Oil the lock', projectId: 'p1' });
    B.add({ id: 'uuid-1', title: 'Oil the lock', projectId: 'p1', date: '2026-09-04', startTime: '11:00', duration: 30 });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await B.sync();
    await B.writeback();
    await s.plugin.transport.drain();
    const lines = s.text(NOTE)!.split('\n').filter((l) => l.includes('Oil the lock'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/- \[ \] 11:00-11:30 Oil the lock/);
    const mine = B.all().filter((t) => t.title.startsWith('Oil the lock'));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: A.all().find((t) => t.title.startsWith('Oil the lock'))!.id, startTime: '11:00', projectId: 'p1' });
  });

  it('5d. two tasks with one title placed in the same pass get a line each', async () => {
    await bootLinked();
    A.add({ id: 'uuid-1', title: 'Oil the lock', projectId: 'p1' });
    A.add({ id: 'uuid-2', title: 'Oil the lock', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text(NOTE)!.split('\n').filter((l) => l.includes('Oil the lock'))).toHaveLength(2);
    expect(new Set(A.all().filter((t) => t.projectId === 'p1').map((t) => t.id)).size).toBe(2);
  });

  it('5e. ONE NAME, THREE PROJECTS, TWO DEVICES: three tasks, one line in each project\'s note, and none of them waits', async () => {
    const title = 'Provide ASC compliance details';
    const P = [{ id: 'p2', title: 'Two', status: 'active', obsidianNotePath: 'Projects/Two.md' }, { id: 'p3', title: 'Three', status: 'active', obsidianNotePath: 'Projects/Three.md' }];
    for (const p of P) s.write(p.obsidianNotePath, `# ${p.title}\n\n## Tasks\n\n## Done\n`);
    const project = await bootLinked(P);
    const B = mountDevice('B', { projects: [{ ...project }, ...P.map((p) => ({ ...p }))] });
    await B.sync();
    ['p1', 'p2', 'p3'].forEach((projectId, i) => { for (const d of [A, B]) d.add({ id: `same-${i}`, title, projectId, date: '2026-09-04', startTime: '11:00', duration: 30 }); });
    for (const d of [A, B]) { await d.writeback(); await s.plugin.transport.drain(); }
    const lines = [NOTE, 'Projects/Two.md', 'Projects/Three.md'].map((n) => s.text(n)!.split('\n').filter((l) => l.includes(title)));
    expect(lines.map((l) => l.length)).toEqual([1, 1, 1]);
    expect(new Set(lines.map(([l]) => l.match(/\^dg-\w+/)![0])).size).toBe(3);
    for (const d of [A, B]) expect(new Set(d.all().filter((t) => t.title.startsWith(title)).map((t) => t.id)).size).toBe(3);
  });

  it('5f. A NAME USED AGAIN: a new task named as one typed in the note and since finished gets a line of its own', async () => {
    await bootLinked();
    const { deriveBlockId } = await import('../../packages/obsidian-format/src/identity.js');
    const token = deriveBlockId(NOTE, 'Oil the lock');
    s.write(NOTE, s.text(NOTE)!.replace('## Tasks', `## Tasks\n- [x] Oil the lock \u2705 2026-01-05 ^dg-${token}`));
    await s.settle();
    await A.sync();
    A.add({ id: 'uuid-new', title: 'Oil the lock', projectId: 'p1', date: '2026-09-04', startTime: '11:00', duration: 30 });
    await A.writeback();
    await s.plugin.transport.drain();
    const lines = s.text(NOTE)!.split('\n').filter((l) => l.includes('Oil the lock'));
    expect(lines).toHaveLength(2);
    expect(lines.filter((l) => l.startsWith('- [ ] 11:00-11:30'))).toHaveLength(1);
  });

  it.each([
    ['the link reaches the note first', ['B', 'A']],
    ['the drag reaches the note first', ['A', 'B']],
    ['the drag is made on a phone that writes no note', ['B']],
  ])('5g. A DRAG HERE, A NOTE LINK THERE (2026-12-31), %s: a device that links a task to its note before it hears the task was scheduled elsewhere does not take the time away; both devices end with the time and the link, on one line', async (_order, order) => {
    const project = await bootLinked();
    const B = mountDevice('B', { projects: [{ ...project }] });
    await B.sync();
    const D: Record<string, typeof A> = { A, B };
    A.add({ id: 'uuid-1', title: 'Oil the lock', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    await B.sync();

    // Each device's save pass, and a pull of the other's rows as the vault tier does it.
    const saved: Record<string, Row[]> = { A: [], B: [] };
    const lists = ['tasks', 'inbox'] as const;
    const save = (d: typeof A) => {
      for (const l of lists) d.state[l].splice(0, d.state[l].length, ...stampTimestamps(d.state[l], saved[d.name], new Date().toISOString()));
      saved[d.name] = JSON.parse(JSON.stringify(d.all()));
    };
    const pull = (to: typeof A, from: typeof A) => {
      const data: Row = JSON.parse(JSON.stringify({ tasks: to.state.tasks, unscheduledTasks: to.state.inbox }));
      for (const [kind, l] of [['tasks', 'tasks'], ['unscheduledTasks', 'inbox']] as const) for (const row of from.state[l]) {
        const mine = data[kind].find((t: Row) => t.id === row.id);
        if (mine && Date.parse(mine.lastModified) >= Date.parse(row.lastModified)) continue;
        applyRemoteEntity(data, { entityId: makeEntityId(kind, row.id), _kind: kind, value: JSON.parse(JSON.stringify(row)) });
      }
      reconcileCrossList(data);
      const before = to.all();
      to.state.tasks.splice(0, to.state.tasks.length, ...preserveStickyFields(data.tasks, before));
      to.state.inbox.splice(0, to.state.inbox.length, ...preserveStickyFields(data.unscheduledTasks, before));
    };
    const mine = (d: typeof A) => d.all().filter((t) => t.title.startsWith('Oil the lock'));
    const { id } = mine(A)[0];
    // The same row on both, with notes typed where nothing could write them.
    for (const l of lists) for (const t of A.state[l]) if (t.id === id) Object.assign(t, { notes: 'Use the graphite', lastModified: '2026-09-04T12:00:00.000Z' });
    B.state.tasks.splice(0); B.state.inbox.splice(0, B.state.inbox.length, ...JSON.parse(JSON.stringify(A.state.inbox)));
    save(A); save(B);
    await s.advance(5_000);

    // Dragged on A. B, which has not heard, links the notes it holds.
    const task = A.state.inbox.find((t) => t.id === id)!;
    A.state.inbox.splice(A.state.inbox.indexOf(task), 1);
    A.state.tasks.push({ ...task, date: '2026-09-05', startTime: '11:00', duration: 30, lastModified: new Date().toISOString() });
    save(A);
    await s.advance(5_000);
    for (const n of order) { await D[n].writeback(); save(D[n]); await s.plugin.transport.drain(); }
    expect(mine(B)[0].title).toContain('[[Projects/Oil the lock]]');

    for (let i = 0; i < 4; i++) {
      pull(A, B); pull(B, A);
      await s.settle();
      for (const n of [...order].sort()) { await D[n].sync(); await D[n].writeback(); save(D[n]); await s.plugin.transport.drain(); }
    }
    pull(A, B); pull(B, A);
    for (const d of [A, B]) {
      expect(mine(d)).toHaveLength(1);
      expect(d.state.tasks.find((t) => t.id === id)).toMatchObject({ title: 'Oil the lock [[Projects/Oil the lock]] #obsidian', date: '2026-09-05', startTime: '11:00', duration: 30 });
    }
    const lines = s.text(NOTE)!.split('\n').filter((l) => l.includes('Oil the lock'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^- \[ \] 11:00-11:30 Oil the lock \[\[Projects\/Oil the lock\]\] .*2026-09-05/);
    expect(s.text('Projects/Oil the lock.md')!.match(/Use the graphite/g)).toHaveLength(1);
  });

  it('5h. A LINK WRITE LEAVES A TICK ALONE (2026-12-31): a task completed elsewhere, linked to its note by a device that has not heard, stays ticked in the note', async () => {
    await bootLinked();
    A.add({ id: 'uuid-1', title: 'Oil the lock', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const done = s.text(NOTE)!.replace('- [ ] Oil the lock', '- [x] 11:00-11:30 Oil the lock');
    await s.write(NOTE, done);
    A.patch(A.all().find((t) => t.title.startsWith('Oil the lock'))!.id, { notes: 'Use the graphite' });
    await A.writeback();
    await s.advance(12_000); // the note was just changed by someone else
    await s.plugin.transport.drain();
    expect(s.text(NOTE)).toMatch(/- \[x\] 11:00-11:30 Oil the lock \[\[Projects\/Oil the lock\]\] /);
  });

  it('5b. PLANNER "Send to bottom" (2026-10-11): a quick-add to a linked project is re-ided by the writeback; the offer still finds it through the retired-id record and moves it last, and the order survives the round trip', async () => {
    await bootLinked();
    const inboxOf = () => A.state.inbox.filter((t) => t.projectId === 'p1' && !t.archived);
    A.add({ title: 'First', projectId: 'p1', projectOrder: 0 });
    A.add({ title: 'Second', projectId: 'p1', projectOrder: 10 });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    // The planner's quick-add: a random id, at the top.
    const addedId = A.add({ title: 'Fresh', projectId: 'p1', projectOrder: topProjectOrder(inboxOf()) });
    expect(sortByProjectOrder(inboxOf())[0].id).toBe(addedId);
    // The writeback lands it in the note and swaps its id while the offer is showing.
    await A.writeback();
    await s.plugin.transport.drain();
    expect(A.all().find((t) => t.id === addedId)).toBeUndefined();
    const fresh = A.all().find((t) => t.title.startsWith('Fresh'))!;
    expect(fresh.id).toMatch(/^obsidian-dg-/);
    // The click, as the planner makes it.
    (globalThis as any).localStorage = { getItem: (k: string) => A.store.get(k) ?? null };
    const ids = sendToBottomIds(inboxOf(), addedId, readRetiredTaskIds());
    expect(ids).not.toBeNull();
    A.state.inbox.splice(0, A.state.inbox.length, ...applyProjectReorder(A.state.inbox, ids!));
    const order = () => sortByProjectOrder(inboxOf()).map((t) => t.title.replace(/ #obsidian$/, ''));
    expect(order()).toEqual(['First', 'Second', 'Fresh']);
    // The order is the app's: the next observation round trip keeps it.
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    expect(order()).toEqual(['First', 'Second', 'Fresh']);
  });

  // ── Writes the app has sent and not yet seen back, and moves the vault
  // decides (2026-11-15, the durations that "kept reverting to 30"). An
  // assistant scheduling several tasks of one project note over MCP, seconds
  // apart, is what made these routine.
  const p1Tasks = () => A.all().filter((t) => t.projectId === 'p1');
  const byTitle = (title: string) => A.all().find((t) => String(t.title).startsWith(title))!;
  const listOf = (t: Row) => (A.state.tasks.includes(t) ? 'scheduled' : 'inbox');
  /** A schedule as dayglance_schedule_task makes it (applyScheduleTask): out of the inbox, onto a time, with a length. */
  const mcpSchedule = (title: string, startTime: string, duration: number) => {
    const t = A.state.inbox.find((x) => String(x.title).startsWith(title))!;
    const { priority: _p, deadline: _d, ...preserved } = t;
    A.state.inbox.splice(A.state.inbox.indexOf(t), 1);
    A.state.tasks.push({ ...preserved, date: '2026-09-10', startTime, duration, isAllDay: false, lastModified: new Date().toISOString() });
  };
  const settleInNote = async () => { await A.writeback(); await s.plugin.transport.drain(); await s.settle(); await A.sync(); };

  it('26. AN ASSISTANT\'S BATCH (2026-11-15): two tasks of one note scheduled seconds apart; the report the first write produced, read after the second was queued, changes nothing on the second', async () => {
    await bootLinked();
    A.add({ title: 'One', projectId: 'p1', duration: 30, priority: 0, color: 'bg-orange-500' });
    A.add({ title: 'Two', projectId: 'p1', duration: 30, priority: 0, color: 'bg-orange-500' });
    await settleInNote();
    const twoId = byTitle('Two').id;

    mcpSchedule('One', '14:00', 90);
    await A.writeback();
    await s.plugin.transport.drain();   // the plugin applies One's schedule; its report of the note is waiting
    await s.settle();
    mcpSchedule('Two', '16:00', 120);   // the next call, before the app has read that report
    await A.writeback();
    const queued = JSON.parse(JSON.stringify(byTitle('Two')));
    expect(queued).toMatchObject({ startTime: '16:00', duration: 120, obsidianRawTitle: 'Two [scheduled:: 2026-09-10]' });

    // That report shows Two's line as it was before our write. It used to read
    // as Obsidian removing the schedule: Two went back to the inbox, lost its
    // project, and its line was then taken out of the note.
    await A.sync();
    expect(listOf(byTitle('Two'))).toBe('scheduled');
    expect(byTitle('Two')).toEqual(queued);

    await s.plugin.transport.drain(); await s.settle(); await A.sync();
    await settleInNote();
    expect(byTitle('One')).toMatchObject({ id: expect.stringMatching(/^obsidian-dg-/), projectId: 'p1', date: '2026-09-10', startTime: '14:00', duration: 90 });
    expect(byTitle('Two')).toMatchObject({ id: twoId, projectId: 'p1', date: '2026-09-10', startTime: '16:00', duration: 120, color: 'bg-orange-500', obsidianNotePath: NOTE });
    expect(p1Tasks()).toHaveLength(2);
    const text = s.text(NOTE)!;
    expect(text).toMatch(/- \[ \] 14:00-15:30 One \[scheduled:: 2026-09-10\] \^dg-/);
    expect(text).toMatch(/- \[ \] 16:00-18:00 Two \[scheduled:: 2026-09-10\] \^dg-/);
  });

  it('26b. the same for a retitle: a report of the old title, read while the retitle is on its way, does not put the old title back; once the write has been seen, an Obsidian edit of the line wins as before', async () => {
    await bootLinked();
    A.add({ title: 'Beta', projectId: 'p1', duration: 30, priority: 0 });
    A.add({ title: 'Other', projectId: 'p1', duration: 30, priority: 0 });
    await settleInNote();
    A.patch(byTitle('Beta').id, { title: 'Beta, revised #obsidian' });
    await A.writeback();
    expect(byTitle('Beta, revised').obsidianRawTitle).toBe('Beta, revised');
    // Another line of the note is edited in Obsidian before the plugin applies the retitle.
    await s.write(NOTE, s.text(NOTE)!.replace('Other ^dg-', 'Other thing ^dg-'));
    await s.settle();
    await A.sync();
    expect(A.all().some((t) => String(t.title).startsWith('Beta, revised'))).toBe(true);
    expect(byTitle('Other')).toMatchObject({ title: 'Other thing #obsidian' });

    await s.plugin.transport.drain(); await s.settle(); await A.sync();
    expect(s.text(NOTE)).toMatch(/- \[ \] Beta, revised \^dg-/);
    // Seen back: from here a different line is Obsidian's own edit.
    await s.advance(5000);
    await s.write(NOTE, s.text(NOTE)!.replace('Beta, revised ^dg-', 'Beta ^dg-'));
    await s.settle();
    await A.sync();
    expect(byTitle('Beta')).toMatchObject({ title: 'Beta #obsidian', obsidianRawTitle: 'Beta' });
  });

  it('26c. and for a task that is already scheduled: the report of its timed line under the old title does not put the old title back', async () => {
    await bootLinked();
    A.add({ title: 'Gamma', projectId: 'p1', date: '2026-09-06', startTime: '10:00', duration: 45 });
    A.add({ title: 'Other', projectId: 'p1', duration: 30, priority: 0 });
    await settleInNote();
    expect(s.text(NOTE)).toMatch(/- \[ \] 10:00-10:45 Gamma \[scheduled:: 2026-09-06\] \^dg-/);
    A.patch(byTitle('Gamma').id, { title: 'Gamma, revised #obsidian' });
    await A.writeback();
    await s.write(NOTE, s.text(NOTE)!.replace('Other ^dg-', 'Other thing ^dg-'));
    await s.settle();
    await A.sync();
    expect(byTitle('Gamma')).toMatchObject({ title: 'Gamma, revised #obsidian', date: '2026-09-06', startTime: '10:00', duration: 45, projectId: 'p1' });
    await s.plugin.transport.drain(); await s.settle(); await A.sync();
    expect(s.text(NOTE)).toMatch(/- \[ \] 10:00-10:45 Gamma, revised \[scheduled:: 2026-09-06\] \^dg-/);
    expect(byTitle('Gamma')).toMatchObject({ title: 'Gamma, revised #obsidian', startTime: '10:00', duration: 45 });
  });

  it('27. A SCHEDULE TYPED IN OBSIDIAN (2026-11-15): a linked-note task scheduled or unscheduled on its line stays in its project, keeps what the line does not carry, and its line stays in the note', async () => {
    await bootLinked();
    A.add({ title: 'Solo', projectId: 'p1', duration: 45, priority: 2, color: 'bg-orange-500', projectOrder: 30, createdAt: '2026-09-01T08:00:00.000Z' });
    await settleInNote();
    const id = byTitle('Solo').id;
    const kept = { id, projectId: 'p1', duration: 45, color: 'bg-orange-500', projectOrder: 30, createdAt: '2026-09-01T08:00:00.000Z', obsidianNotePath: NOTE, importSource: 'obsidian' };

    await s.write(NOTE, s.text(NOTE)!.replace('Solo ^dg-', 'Solo [scheduled:: 2026-09-10] ^dg-'));
    await s.settle(); await A.sync();
    expect(listOf(byTitle('Solo'))).toBe('scheduled');
    expect(byTitle('Solo')).toMatchObject({ ...kept, date: '2026-09-10', isAllDay: true });
    // It used to arrive in the scheduled list as the bare line: no project,
    // and the next pass removed its line from the project's note.
    await settleInNote();
    expect(byTitle('Solo')).toMatchObject({ ...kept, date: '2026-09-10' });
    expect(s.text(NOTE)).toMatch(/- \[ \] Solo \[scheduled:: 2026-09-10\] \^dg-/);

    await s.write(NOTE, s.text(NOTE)!.replace(' [scheduled:: 2026-09-10]', ''));
    await s.settle(); await A.sync();
    expect(listOf(byTitle('Solo'))).toBe('inbox');
    expect(byTitle('Solo')).toMatchObject(kept);
    expect(byTitle('Solo').date).toBeUndefined();
    await settleInNote();
    expect(byTitle('Solo')).toMatchObject(kept);
    expect(s.text(NOTE)).toMatch(/- \[ \] Solo \^dg-/);
  });

  it('6. assigning an existing daily-note task moves its line into the note under the SAME id; unassigning removes the line and the task stays in dayGLANCE, app-only', async () => {
    await bootLinked();
    await s.write('Daily/2026-09-04.md', '## Tasks\n- [ ] Call the plumber\n');
    await s.settle();
    await A.sync();
    const task = A.all().find((t) => t.title.startsWith('Call the plumber'))!;
    const id = task.id;
    expect(task.obsidianFileDate).toBe('2026-09-04');

    A.patch(id, { projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text('Daily/2026-09-04.md')).not.toContain('Call the plumber');
    expect(s.text(NOTE)).toMatch(new RegExp(`- \\[ \\] Call the plumber \\^dg-${id.slice('obsidian-dg-'.length)}`));
    expect(A.all().find((t) => t.id === id)).toMatchObject({ obsidianNotePath: NOTE, projectId: 'p1' });
    // Both notes re-observed, in whatever order: still one task, same id.
    await s.settle();
    await A.sync();
    await s.advance(100_000);
    await A.sync();
    expect(A.all().filter((t) => t.title.startsWith('Call the plumber')).map((t) => t.id)).toEqual([id]);
    expect(A.all().find((t) => t.id === id)).toMatchObject({ obsidianNotePath: NOTE, projectId: 'p1' });

    A.patch(id, { projectId: undefined });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text(NOTE)).not.toContain('Call the plumber');
    expect(s.text('Daily/2026-09-04.md')).not.toContain('Call the plumber');
    const gone = A.all().find((t) => t.id === id)!;
    expect(gone).toBeDefined();
    expect(gone.importSource).toBeNull();
    expect(gone.obsidianNotePath).toBeNull();
    expect(gone.obsidianBlockId).toBe(id.slice('obsidian-dg-'.length)); // the token is for life
    // The note's next observation (line absent) tombstones nothing: no task claims it.
    await s.settle();
    await A.sync();
    await s.advance(100_000);
    await A.sync();
    expect(A.all().filter((t) => t.id === id)).toHaveLength(1);
  });

  it('7. a line typed in the linked note imports assigned (the link is the scope); reassigning to another linked project moves it between notes', async () => {
    await bootLinked([{ id: 'p2', title: 'Garden', status: 'active' }]);
    expect(A.api.createProjectNote('project', 'p2', { title: 'Garden' })).toBe(true);
    await A.flush();
    await s.plugin.transport.drain();
    await s.advance(3000);
    await A.sync();
    const GARDEN = 'Projects/Garden.md';
    expect(s.plugin.transport.linkedNotes().has(GARDEN)).toBe(true);

    await s.write(NOTE, s.text(NOTE)!.replace('## Tasks\n', '## Tasks\n- [ ] Fix the gate\n'));
    await s.settle();
    await A.sync();
    const task = A.all().find((t) => t.title.startsWith('Fix the gate'))!;
    expect(task).toMatchObject({ projectId: 'p1', obsidianNotePath: NOTE });
    expect(task.id).toMatch(/^obsidian-dg-/);

    A.patch(task.id, { projectId: 'p2' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text(NOTE)).not.toContain('Fix the gate');
    expect(s.text(GARDEN)).toMatch(new RegExp(`- \\[ \\] Fix the gate \\^dg-${task.id.slice('obsidian-dg-'.length)}`));
    await s.settle();
    await A.sync();
    await s.advance(100_000);
    await A.sync();
    expect(A.all().filter((t) => t.title.startsWith('Fix the gate')).map((t) => t.id)).toEqual([task.id]);
    expect(A.all().find((t) => t.id === task.id)).toMatchObject({ projectId: 'p2', obsidianNotePath: GARDEN });
  });

  it('7b. AN ARCHIVED PROJECT\'S NOTE (2026-11-27): an open line typed there imports standalone and its line stays put; a completed line imports into the project; further passes change nothing and write nothing', async () => {
    const project = await bootLinked();
    project.status = 'archived';
    await s.write(NOTE, s.text(NOTE)!.replace('## Tasks\n', '## Tasks\n- [ ] Draft the letter\n- [x] Paid the deposit\n'));
    await s.settle();
    await A.sync();
    const open = A.all().find((t) => t.title.startsWith('Draft the letter'))!;
    const done = A.all().find((t) => t.title.startsWith('Paid the deposit'))!;
    expect(open.projectId).toBeUndefined();
    expect(open.obsidianNotePath).toBe(NOTE);
    expect(done.projectId).toBe('p1');

    // Placement routes nothing out of an archived project's note, and the
    // attach is decided once: passes after the import are no-ops.
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const text = s.text(NOTE);
    const writes = s.plugin.app.vault.writes;
    const records = JSON.parse(JSON.stringify(A.all()));
    for (let i = 0; i < 3; i++) {
      await A.writeback();
      await s.plugin.transport.drain();
      await s.advance(100_000);
      await s.settle();
      await A.sync();
    }
    expect(s.text(NOTE)).toBe(text);
    expect(s.text(NOTE)).toContain('Draft the letter');
    expect(s.plugin.app.vault.writes).toBe(writes);
    expect(JSON.parse(JSON.stringify(A.all()))).toEqual(records);
  });

  it('7c. A TICK RACED BY AN OLDER DEVICE (2026-11-27 device test): a line typed in an active project\'s note, ticked in Obsidian with no done date, is stamped here; a newer copy from a device that recorded no stamp arrives through sync and the stamp survives it, and later passes', async () => {
    await bootLinked();
    await s.write(NOTE, s.text(NOTE)!.replace('## Tasks\n', '## Tasks\n- [ ] ZZ bridge tick test\n'));
    await s.settle();
    await A.sync();
    const id = A.all().find((t) => t.title.startsWith('ZZ bridge tick test'))!.id;
    expect(A.all().find((t) => t.id === id)).toMatchObject({ projectId: 'p1', completed: false });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    await s.advance(60_000);

    // Ticked by hand: no ✅ date, no [completion::], the Tasks plugin off.
    await s.write(NOTE, s.text(NOTE)!.replace('- [ ] ZZ bridge tick test', '- [x] ZZ bridge tick test'));
    await s.settle();
    await A.sync();
    const stamped = A.all().find((t) => t.id === id)!;
    expect(stamped.completed).toBe(true);
    expect(stamped.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);

    // The other device applied the same tick on a build without the stamp: its
    // copy is done, has no completedAt, and is newer, so it wins the pull.
    await s.advance(6_000);
    const { completedAt: _dropped, ...rest } = stamped;
    const older: Row = { ...rest, lastModified: new Date().toISOString() };
    // The vault tier's apply, then the app's apply step, as useSyncEngineData runs them.
    const data = { unscheduledTasks: JSON.parse(JSON.stringify(A.state.inbox)) };
    applyRemoteEntity(data, { entityId: makeEntityId('unscheduledTasks', id), _kind: 'unscheduledTasks', value: older });
    const applied = preserveStickyFields(data.unscheduledTasks, A.state.inbox);
    A.state.inbox.splice(0, A.state.inbox.length, ...applied);
    const pulled = A.all().find((t) => t.id === id)!;
    expect(pulled.lastModified).toBe(older.lastModified);
    expect(pulled.completedAt).toBe(stamped.completedAt);

    // The bridge sees the line again: nothing changes, nothing is written.
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    expect(A.all().find((t) => t.id === id)).toMatchObject({ completed: true, completedAt: stamped.completedAt });
    expect(s.plugin.app.vault.writes).toBe(writes);
  });

  it('8. a fresh link fills the note over passes, not in one burst', async () => {
    await bootLinked();
    for (let i = 0; i < 30; i++) A.add({ title: `Chore ${String(i).padStart(2, '0')}`, projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect((s.text(NOTE)!.match(/- \[ \] Chore /g) ?? []).length).toBe(25);
    await A.writeback();
    await s.plugin.transport.drain();
    expect((s.text(NOTE)!.match(/- \[ \] Chore /g) ?? []).length).toBe(30);
  });
  it('8b. A BARE NAME ON A LINK REQUEST (2026-10-04): [[House]] typed on a device without the plugin is stored folder-less; the plugin resolves it as Obsidian resolves a link, keys the note in its folder, and the report moves the locator to the real path; a bare name nothing matches, and a folder path to nothing, come back as missing', async () => {
    const house = { id: 'p1', title: 'House', status: 'active' };
    const attic = { id: 'p2', title: 'Attic', status: 'active' };
    const shed = { id: 'p3', title: 'Shed', status: 'active' };
    await boot({ projects: [house, attic, shed] });
    await s.write(NOTE, '---\ntags: [hub]\n---\n# House\nMy own hub paragraph.\n');
    await s.settle();
    expect(A.api.linkProjectNote('project', 'p1', '[[House]]')).toBe(true);
    expect(house.obsidianNotePath).toBe('House.md');
    expect(A.api.linkProjectNote('project', 'p2', '[[Attic]]')).toBe(true);
    expect(A.api.linkProjectNote('project', 'p3', '[[Projects/Shed]]')).toBe(true);
    await A.flush();
    await s.plugin.transport.drain();
    await s.advance(3000);
    await A.sync();
    expect(frontmatterOf(NOTE)['dayglance-id']).toBe('p1');
    expect(frontmatterOf(NOTE).tags).toEqual(['hub']);
    expect(s.text('House.md')).toBeNull();
    expect(s.plugin.transport.linkedNotes().get(NOTE)).toBe('p1');
    expect(house.obsidianNotePath).toBe(NOTE);
    expect(house.obsidianNoteMissingAt ?? null).toBeNull();
    // Nothing anywhere is called Attic; Projects/Shed does not exist: ruling F for both, paths kept for a relink.
    expect(attic.obsidianNotePath).toBe('Attic.md');
    expect(attic.obsidianNoteMissingAt).toBeTruthy();
    expect(shed.obsidianNotePath).toBe('Projects/Shed.md');
    expect(shed.obsidianNoteMissingAt).toBeTruthy();
    // MUTATION: drop the resolution in applyLinkIntent and House is marked
    // missing like the others, the key written nowhere.
  });

  it('12. notes typed on a placed project task become a note in the project folder, linked from the line; the record empties; a same-title task gets its own suffixed note; a second pass writes nothing', async () => {
    await bootLinked();
    A.add({ title: 'Fix the gutter', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    const first = A.all().find((t) => t.title.startsWith('Fix the gutter'))!;
    expect(first.id).toMatch(/^obsidian-dg-/);
    // The notes, typed in dayGLANCE (the panel's save), migrate on the next pass.
    A.patch(first.id, { notes: 'Call the roofer first' });
    await A.writeback();
    await s.plugin.transport.drain();
    const TASK_NOTE = 'Projects/Fix the gutter.md';
    expect(s.text(TASK_NOTE)).toMatch(/^---\n/);
    expect(s.text(TASK_NOTE)).toContain('Call the roofer first');
    expect(s.text(NOTE)).toMatch(/- \[ \] Fix the gutter \[\[Projects\/Fix the gutter\]\] \^dg-[a-z0-9]{8}/);
    const migrated = A.all().find((t) => t.id === first.id)!;
    expect(migrated.title).toBe('Fix the gutter [[Projects/Fix the gutter]] #obsidian');
    expect(migrated.notes).toBe('');
    // The observation round trip keeps the link in the title and the record empty.
    await s.settle();
    await A.sync();
    const observed = A.all().find((t) => t.id === first.id)!;
    expect(observed.title).toBe('Fix the gutter [[Projects/Fix the gutter]] #obsidian');
    expect(observed.notes ?? '').toBe('');
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
    // A second task with the same title: its own note, suffixed, never appended to the first.
    A.add({ title: 'Fix the gutter', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    const second = A.all().find((t) => t.id !== first.id && t.title.startsWith('Fix the gutter'))!;
    A.patch(second.id, { notes: 'The other gutter' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text('Projects/Fix the gutter 2.md')).toContain('The other gutter');
    expect(s.text(TASK_NOTE)).not.toContain('The other gutter');
    expect(A.all().find((t) => t.id === second.id)!.title).toBe('Fix the gutter [[Projects/Fix the gutter 2]] #obsidian');
  });
  it('13. THE RE-APPEND (owner ruling 2026-09-16): a line wiped from the note comes back for a task whose record is newer than the wipe; an untouched task follows the vault and is dropped', async () => {
    await bootLinked();
    A.add({ title: 'Survivor', projectId: 'p1' });
    A.add({ title: 'Follower', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const survivor = A.all().find((t) => t.title.startsWith('Survivor'))!;
    const follower = A.all().find((t) => t.title.startsWith('Follower'))!;
    expect(s.text(NOTE)).toMatch(lineFor('Survivor'));
    // The 2026-09-13 shape: a merge on another machine replaced the section body; both lines are gone.
    await s.write(NOTE, s.text(NOTE)!.split('\n').filter((l) => !l.includes('Survivor') && !l.includes('Follower')).join('\n'));
    await s.settle();
    await A.sync(); // candidates pended, the wall-clock hold running
    expect(A.all().map((t) => t.id).sort()).toEqual([follower.id, survivor.id].sort());
    await s.advance(5_000);
    A.patch(survivor.id, { color: 'bg-orange-500' }); // an app edit newer than the wipe
    await s.advance(95_000);
    await A.sync(); // the hold commits: tombstones stamped at the note's mtime
    expect(A.all().find((t) => t.id === follower.id)).toBeUndefined(); // the vault owns existence
    expect(A.all().find((t) => t.id === survivor.id)).toBeDefined();   // the record won
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text(NOTE)).toMatch(lineFor('Survivor'));
    expect(s.text(NOTE)).toContain(`^dg-${survivor.obsidianBlockId}`);
    expect(s.text(NOTE)).not.toContain('Follower');
    // Once per wipe: a second pass writes nothing.
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
    // The line's observation re-admits it under the same id, app fields intact, and settles.
    await s.settle();
    await A.sync();
    expect(A.all().filter((t) => t.title.startsWith('Survivor')).map((t) => t.id)).toEqual([survivor.id]);
    expect(A.all().find((t) => t.id === survivor.id)).toMatchObject({ color: 'bg-orange-500', projectId: 'p1', obsidianNotePath: NOTE });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
  });
  it('14. LINKED-TASK NOTES (option B, 2026-09-17): notes on a task whose own note is linked are appended to it, the field clears, the body is journaled; a second pass writes nothing; the same body again is not appended twice', async () => {
    await bootLinked();
    A.add({ title: 'Gutter', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const id = A.all().find((t) => t.title.startsWith('Gutter'))!.id;
    A.patch(id, { notes: 'first' });
    await A.writeback();
    await s.plugin.transport.drain(); // the fresh migration: note created, link in the title, target stored
    expect(A.all().find((t) => t.id === id)).toMatchObject({ obsidianNoteTarget: 'Projects/Gutter', notes: '' });
    await s.settle();
    await A.sync(); // the line observed carrying the link
    expect(A.all().find((t) => t.id === id)).toMatchObject({ obsidianNoteLinkSeen: true, title: 'Gutter [[Projects/Gutter]] #obsidian' });
    A.patch(id, { notes: 'second' });
    await A.writeback();
    await s.plugin.transport.drain(); // the append
    expect(s.text('Projects/Gutter.md')).toContain('first');
    expect(s.text('Projects/Gutter.md')).toContain('second');
    expect(A.all().find((t) => t.id === id)!.notes).toBe('');
    expect(JSON.parse(A.store.get('day-planner-obsidian-notes-sent')!)[id]).toMatchObject({ target: 'Projects/Gutter', body: 'second' });
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
    // The same body again: the block guard skips it, the field still clears.
    A.patch(id, { notes: 'second' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect((s.text('Projects/Gutter.md')!.match(/second/g) ?? []).length).toBe(1);
    expect(A.all().find((t) => t.id === id)!.notes).toBe('');
  });

  it('15. a hand-linked task keeps its notes local: nothing is written, the shared note is untouched', async () => {
    await bootLinked();
    await s.write('Shared doc.md', 'shared body\n');
    A.add({ title: 'Setup [[Shared doc]]', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const id = A.all().find((t) => t.title.startsWith('Setup'))!.id;
    A.patch(id, { notes: 'local text' });
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
    expect(s.text('Shared doc.md')).toBe('shared body\n');
    const t = A.all().find((x) => x.id === id)!;
    expect(t.notes).toBe('local text');
    expect(t.obsidianNoteTarget).toBeUndefined();
  });

  it('16. a fresh migration whose derived-name file already exists appends into it (option D), adds the link and stores the target', async () => {
    await bootLinked();
    await s.write('Projects/Fence.md', '# Fence\n\nOwner text.\n');
    await s.advance(10_500); // the note was just changed by hand: the plugin waits (scope 22b)
    A.add({ title: 'Fence', projectId: 'p1', notes: 'gate hinge' });
    await A.writeback();
    await s.plugin.transport.drain(); // placement
    await A.writeback();
    await s.plugin.transport.drain(); // migration
    expect(s.text('Projects/Fence.md')).toBe('# Fence\n\nOwner text.\n\ngate hinge\n');
    expect(A.all().find((x) => x.title.startsWith('Fence'))).toMatchObject({ title: 'Fence [[Projects/Fence]] #obsidian', notes: '', obsidianNoteTarget: 'Projects/Fence' });
  });

  it('17. THE RE-ASSERT: a retitle the line guard refused (an Obsidian edit before the line was observed) is put back once from the stored target; the next observation marks the link seen', async () => {
    await bootLinked();
    A.add({ title: 'Epsilon', projectId: 'p1', notes: 'eps notes' });
    await A.writeback();
    await s.plugin.transport.drain(); // placement, not yet observed
    await s.write(NOTE, s.text(NOTE)!.replace('Epsilon ^', 'Epsilon edited ^'));
    await A.writeback();
    await s.plugin.transport.drain(); // migration: the note is written, the retitle is refused by the guard
    expect(s.text('Projects/Epsilon.md')).toContain('eps notes');
    expect(s.text(NOTE)).not.toContain('[[Projects/Epsilon]]');
    await s.settle();
    await A.sync(); // the vault's title wins: the link is gone from the app, the target stays
    const mid = A.all().find((x) => x.title.startsWith('Epsilon'))!;
    expect(mid).toMatchObject({ title: 'Epsilon edited #obsidian', obsidianNoteTarget: 'Projects/Epsilon', notes: '' });
    expect(mid.obsidianNoteLinkSeen).toBeFalsy();
    await A.writeback();
    await s.plugin.transport.drain(); // the re-assert, on the line's own base
    expect(s.text(NOTE)).toMatch(/- \[ \] Epsilon edited \[\[Projects\/Epsilon\]\] \^dg-/);
    await s.settle();
    await A.sync();
    expect(A.all().find((x) => x.title.startsWith('Epsilon'))).toMatchObject({ title: 'Epsilon edited [[Projects/Epsilon]] #obsidian', obsidianNoteLinkSeen: true });
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
  });

  it('18. the user removes the link in Obsidian after it was seen: the record forgets its note and nothing re-asserts', async () => {
    await bootLinked();
    A.add({ title: 'Hedge', projectId: 'p1', notes: 'trim' });
    await A.writeback();
    await s.plugin.transport.drain();
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const id = A.all().find((x) => x.title.startsWith('Hedge'))!.id;
    expect(A.all().find((x) => x.id === id)).toMatchObject({ obsidianNoteLinkSeen: true });
    await s.write(NOTE, s.text(NOTE)!.replace(' [[Projects/Hedge]]', ''));
    await s.settle();
    await A.sync();
    const t = A.all().find((x) => x.id === id)!;
    expect(t.title).toBe('Hedge #obsidian');
    expect(t.obsidianNoteTarget).toBeNull();
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
    expect(s.text(NOTE)).not.toContain('[[Projects/Hedge]]');
  });

  it('19. the user removes the link in dayGLANCE: the record forgets its note and the line follows', async () => {
    await bootLinked();
    A.add({ title: 'Path', projectId: 'p1', notes: 'gravel' });
    await A.writeback();
    await s.plugin.transport.drain();
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const id = A.all().find((x) => x.title.startsWith('Path'))!.id;
    A.patch(id, { title: 'Path #obsidian' });
    await A.writeback();
    await s.plugin.transport.drain();
    expect(A.all().find((x) => x.id === id)!.obsidianNoteTarget).toBeNull();
    expect(s.text(NOTE)).toMatch(/- \[ \] Path \^dg-/);
  });

  it('20. create with notes in one call, inbox and scheduled: the note is created, the link lands on the line, the target is stored and seen', async () => {
    await bootLinked();
    A.add({ title: 'Iota', projectId: 'p1', notes: 'iota notes' });
    A.add({ title: 'Kappa', projectId: 'p1', notes: 'kappa notes', date: '2026-09-06', startTime: '10:00', duration: 30 });
    await A.writeback();
    await s.plugin.transport.drain();
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    expect(s.text(NOTE)).toMatch(/- \[ \] Iota \[\[Projects\/Iota\]\] \^dg-/);
    expect(s.text(NOTE)).toMatch(/- \[ \] 10:00-10:30 Kappa \[\[Projects\/Kappa\]\] \[scheduled:: 2026-09-06\] \^dg-/);
    expect(s.text('Projects/Iota.md')).toContain('iota notes');
    expect(s.text('Projects/Kappa.md')).toContain('kappa notes');
    for (const name of ['Iota', 'Kappa']) {
      expect(A.all().find((x) => x.title.startsWith(name))).toMatchObject({ notes: '', obsidianNoteTarget: `Projects/${name}`, obsidianNoteLinkSeen: true });
    }
  });
  it('21. THE LATE-OBSERVATION GATE FOR PROJECT NOTES (2026-09-17): a stale follower report with the old title does not revert a dayGLANCE retitle; a genuinely newer Obsidian edit still wins', async () => {
    await bootLinked();
    A.add({ title: 'Lawn', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const id = A.all().find((t) => t.title.startsWith('Lawn'))!.id;
    A.patch(id, { title: 'Lawn mowed #obsidian' });
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    expect(A.all().find((t) => t.id === id)!.title).toBe('Lawn mowed #obsidian');
    const applied = JSON.parse(A.store.get('dayglance-obsidian-last-applied-mtime')!)[NOTE];
    expect(typeof applied).toBe('string');
    // A lagging plugin copy reports the OLD line under the old version's mtime.
    await s.write(NOTE, s.text(NOTE)!.replace('Lawn mowed ^', 'Lawn ^'));
    s.file(NOTE).stat.mtime = Date.parse(applied) - 60_000;
    const info = vi.spyOn(console, 'info');
    await s.settle();
    await A.sync();
    expect(info.mock.calls.some((c) => String(c[0]).includes('late observation skipped'))).toBe(true);
    info.mockRestore();
    expect(A.all().find((t) => t.id === id)!.title).toBe('Lawn mowed #obsidian');
    expect(JSON.parse(A.store.get('dayglance-obsidian-last-applied-mtime')!)[NOTE]).toBe(applied);
    // A genuinely newer edit in Obsidian still wins the title.
    await s.advance(5_000);
    await s.write(NOTE, s.text(NOTE)!.replace('Lawn ^', 'Lawn trimmed ^'));
    await s.settle();
    await A.sync();
    expect(A.all().find((t) => t.id === id)!.title).toBe('Lawn trimmed #obsidian');
  });

  it('21b. A DAMAGED LINE (2026-11-27 device test): a newer report whose line carries a stray ^dg- token does not take the title and does not advance the gate; a clean report with an older mtime then applies and its title wins', async () => {
    await bootLinked();
    await s.write(NOTE, s.text(NOTE)!.replace('## Tasks\n', '## Tasks\n- [ ] ZZ bridge tick test 3\n- [x] ZZ bridge tick test\n'));
    await s.settle();
    await A.sync();
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const three = A.all().find((t) => t.title.startsWith('ZZ bridge tick test 3'))!;
    const done = A.all().find((t) => t.title === 'ZZ bridge tick test #obsidian')!;
    const tokenOf = (t: Row) => String(t.id).slice('obsidian-dg-'.length);
    const clean = s.text(NOTE)!;
    expect(clean).toContain(`- [ ] ZZ bridge tick test 3 ^dg-${tokenOf(three)}`);
    const before = JSON.parse(A.store.get('dayglance-obsidian-last-applied-mtime')!)[NOTE];

    // A merge ran the two lines together: the line keeps its own trailing
    // token, and the neighbour's token sits inside the title.
    await s.advance(30_000);
    await s.write(NOTE, clean.replace(`- [ ] ZZ bridge tick test 3 ^dg-${tokenOf(three)}`,
      `- [ ] ZZ bridge tick test ^dg-${tokenOf(done)}3 ^dg-${tokenOf(three)}`));
    const damagedMtime = s.file(NOTE).stat.mtime;
    await s.settle();
    await A.sync();
    expect(A.all().find((t) => t.id === three.id)!.title).toBe('ZZ bridge tick test 3 #obsidian');
    expect(A.all().find((t) => t.id === three.id)!.obsidianRawTitle).toBe('ZZ bridge tick test 3');
    expect(JSON.parse(A.store.get('dayglance-obsidian-last-applied-mtime')!)[NOTE]).toBe(before);

    // The clean version comes back under an OLDER mtime than the damaged one
    // (a copy restored with its own mtime), renamed in Obsidian: it applies
    // with no re-save, and the rename is taken.
    await s.advance(5_000);
    await s.write(NOTE, clean.replace(`- [ ] ZZ bridge tick test 3 ^dg-${tokenOf(three)}`, `- [ ] ZZ bridge tick test three ^dg-${tokenOf(three)}`));
    s.file(NOTE).stat.mtime = damagedMtime - 12_000;
    await s.settle();
    await A.sync();
    expect(A.all().find((t) => t.id === three.id)!.title).toBe('ZZ bridge tick test three #obsidian');
    expect(A.all().filter((t) => String(t.title).includes('^dg-'))).toEqual([]);
  });

  it('21c. A DAMAGED TITLE FROM AN OLDER DEVICE (2026-11-28 device test): a device without the damaged-line guard takes the line\'s text and stamps it; its newer copy arrives through sync and the clean title survives it, and later passes', async () => {
    await bootLinked();
    await s.write(NOTE, s.text(NOTE)!.replace('## Tasks\n', '## Tasks\n- [ ] ZZ tick test five\n'));
    await s.settle();
    await A.sync();
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    const id = A.all().find((t) => t.title.startsWith('ZZ tick test five'))!.id;
    const token = String(id).slice('obsidian-dg-'.length);
    await s.advance(60_000);

    // Text typed into the middle of the line: this device keeps the title.
    await s.write(NOTE, s.text(NOTE)!.replace(`- [ ] ZZ tick test five ^dg-${token}`, `- [x] ZZ tick test five ^dg-abcd1234 extra ^dg-${token}`));
    await s.settle();
    await A.sync();
    const here = A.all().find((t) => t.id === id)!;
    expect(here).toMatchObject({ title: 'ZZ tick test five #obsidian', obsidianRawTitle: 'ZZ tick test five', completed: true });

    // The older device took the line's text and stamped it as an edit: its
    // copy is newer and wins the pull, the vault tier's apply and then the
    // app's apply step, as useSyncEngineData runs them.
    await s.advance(3_000);
    const older: Row = { ...here, title: 'ZZ tick test five ^dg-abcd1234 extra #obsidian', obsidianRawTitle: 'ZZ tick test five ^dg-abcd1234 extra', lastModified: new Date().toISOString() };
    const data = { unscheduledTasks: JSON.parse(JSON.stringify(A.state.inbox)) };
    const repush = applyRemoteEntity(data, { entityId: makeEntityId('unscheduledTasks', id), _kind: 'unscheduledTasks', value: older });
    expect(repush).toEqual([makeEntityId('unscheduledTasks', id)]);
    const applied = preserveStickyFields(data.unscheduledTasks, A.state.inbox);
    A.state.inbox.splice(0, A.state.inbox.length, ...applied);
    expect(A.all().find((t) => t.id === id)).toMatchObject({ title: 'ZZ tick test five #obsidian', obsidianRawTitle: 'ZZ tick test five', lastModified: older.lastModified });

    // The bridge sees the line again: nothing changes, nothing is written.
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    await s.settle();
    await A.sync();
    expect(A.all().find((t) => t.id === id)).toMatchObject({ title: 'ZZ tick test five #obsidian', obsidianRawTitle: 'ZZ tick test five' });
    expect(s.plugin.app.vault.writes).toBe(writes);
  });

  it('22. THE NOTES BOX AT CREATION (owner ruling 2026-10-03): the box rides the create intent into the description slot; the record empties on enqueue; the journal holds the text', async () => {
    const project = { id: 'p1', title: 'House', status: 'active', description: 'Dry roof by spring.' };
    await boot({ projects: [project] });
    expect(A.api.createProjectNote('project', 'p1', { title: 'House', description: project.description })).toBe(true);
    expect(project.description).toBe('');
    expect(JSON.parse(A.store.get('day-planner-obsidian-notes-sent')!)['project:p1']).toMatchObject({ body: 'Dry roof by spring.' });
    await A.flush();
    await s.plugin.transport.drain();
    await s.advance(3000);
    await A.sync();
    expect(project.obsidianNotePath).toBe(NOTE);
    const text = s.text(NOTE)!;
    expect(text).toContain('# House\nDry roof by spring.\n\n## Tasks\n');
    expect(text).not.toContain('One line on what done looks like.');
  });

  it('23. THE MIGRATION ON LINK: a box filled on a linked project moves into the section below the note\'s own text, once; the record empties; a second pass writes nothing', async () => {
    const project = await bootLinked();
    // The user wrote their own hub paragraph in Obsidian, and typed a summary in the box.
    await s.write(NOTE, s.text(NOTE)!.replace('One line on what done looks like.', 'My own hub paragraph.'));
    await s.settle();
    project.description = 'Purpose: keep the house dry.';
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.text(NOTE)).toContain('# House\nMy own hub paragraph.\n\nPurpose: keep the house dry.\n\n## Tasks\n');
    expect(project.description).toBe('');
    expect(JSON.parse(A.store.get('day-planner-obsidian-notes-sent')!)['project:p1']).toMatchObject({ target: NOTE, body: 'Purpose: keep the house dry.' });
    // MUTATION: drop the record clear and every pass re-sends the box; drop
    // the block guard in mergeNoteDescription and a re-send doubles it.
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
    expect(s.text(NOTE)!.split('Purpose: keep the house dry.').length).toBe(2);
  });

  it('24. THE EDITOR OVER THE SECTION: a save with the section\'s base replaces exactly the section; one whose base the section no longer matches keeps the vault\'s text and adds the dayGLANCE text as a dated callout; the task list is never touched', async () => {
    await bootLinked();
    A.add({ title: 'Fix the gutter', projectId: 'p1' });
    await A.writeback();
    await s.plugin.transport.drain();
    const line = s.text(NOTE)!.match(lineFor('Fix the gutter'))![0];
    const base = noteTextHash('One line on what done looks like.');
    // This device's folder read finds nothing (readWikiNote is stubbed), so
    // the app-side re-read is the plugin's report of the note (#2291), and
    // the intent goes out with the base; the applier's check decides.
    await A.api.saveNoteDescription('project', 'p1', NOTE, 'Dry roof, and gutters.', { base });
    await A.flush();
    await s.plugin.transport.drain();
    expect(s.text(NOTE)).toContain('# House\nDry roof, and gutters.\n\n## Tasks\n');
    expect(s.text(NOTE)).toContain(line);
    await s.settle();
    // Obsidian edits the section and dayGLANCE saves against the old base
    // before the plugin has reported the edit (the race of seconds): the
    // app-side check passes on the last report, the applier's refuses.
    // (Scenario 27 has the app-side refusal, once the edit is reported.)
    await s.write(NOTE, s.text(NOTE)!.replace('Dry roof, and gutters.', 'Edited in Obsidian.'));
    await A.api.saveNoteDescription('project', 'p1', NOTE, 'Typed in dayGLANCE.', { base: noteTextHash('Dry roof, and gutters.') });
    await A.flush();
    await s.advance(10_500); // the note was just changed by hand: the plugin waits (scope 22b)
    await s.plugin.transport.drain();
    const text = s.text(NOTE)!;
    expect(text).toContain('# House\nEdited in Obsidian.\n\n> [!note] Edited in dayGLANCE ');
    expect(text).toContain('\n> Typed in dayGLANCE.\n\n## Tasks\n');
    expect(text).not.toContain('Dry roof, and gutters.');
    expect(text).toContain(line);
    // MUTATION: drop the base check in the applier and 'Edited in Obsidian.'
    // is overwritten; drop the callout and the dayGLANCE text is gone.
  });

  it('25. THE LINK TAKEN WITHOUT THE PLUGIN (owner 2026-10-03: a wikilink in the title): the record names its note, marked pending; the first authoritative pass asks for the key, the note gains it, the mark clears, the box moves in; a pending link to a note that is not there comes back as missing', async () => {
    // Daniel's case: a hub note he wrote himself, a project linked to it by
    // typing its wikilink into the title on a device with no plugin, and a
    // summary in the notes box. Then he installs the plugin.
    await s.write(NOTE, '---\ntags: [hub]\n---\n# House\nMy own hub paragraph.\n\n## Links\n- [[Roof quotes]]\n');
    const house = { id: 'p1', title: 'House', status: 'active', obsidianNotePath: NOTE, obsidianNoteLinkPending: '2026-10-01T09:00:00.000Z', description: 'Purpose: keep the house dry.' };
    const attic = { id: 'p2', title: 'Attic', status: 'active', obsidianNotePath: 'Projects/Attic.md', obsidianNoteLinkPending: '2026-10-01T09:00:00.000Z' };
    await boot({ projects: [house, attic] });
    expect(frontmatterOf(NOTE)['dayglance-id']).toBeUndefined();
    await A.writeback();
    // The mark clears on enqueue, before any word comes back from the vault.
    expect(house.obsidianNoteLinkPending).toBe(null);
    expect(attic.obsidianNoteLinkPending).toBe(null);
    await s.plugin.transport.drain();
    await s.advance(3000);
    await A.sync();
    // The key is in the note; the user's own frontmatter and text survive; the box sits below the paragraph.
    expect(frontmatterOf(NOTE)['dayglance-id']).toBe('p1');
    expect(frontmatterOf(NOTE).tags).toEqual(['hub']);
    expect(s.text(NOTE)).toContain('# House\nMy own hub paragraph.\n\nPurpose: keep the house dry.\n\n## Links\n- [[Roof quotes]]\n');
    expect(s.plugin.transport.linkedNotes().get(NOTE)).toBe('p1');
    expect(house.obsidianNoteLinkPending).toBe(null);
    expect(house.obsidianNotePath).toBe(NOTE);
    expect(house.description).toBe('');
    // The note Attic named does not exist: ruling F, the record learns it is missing and keeps the path for a relink.
    expect(attic.obsidianNoteLinkPending).toBe(null);
    expect(attic.obsidianNotePath).toBe('Projects/Attic.md');
    expect(attic.obsidianNoteMissingAt).toBeTruthy();
    // A second pass asks for nothing again.
    const writes = s.plugin.app.vault.writes;
    await A.writeback();
    await s.plugin.transport.drain();
    expect(s.plugin.app.vault.writes).toBe(writes);
    // MUTATION: drop the pending branch and the key never arrives; drop the
    // clear on enqueue and the mark outlives the enqueue (the plugin's own
    // report clears it later, so the second-pass check alone would not see
    // it).
  });

  it('26. THE SECTION FROM THE STREAM (#2280, #2291): a reader with no vault folder reads a linked note\'s description from the plugin\'s own report of it and gets what the app\'s file loader gets, text and base; an edit reaches it when the plugin reports; a deletion reads as not found', async () => {
    const project = await bootLinked();
    await s.write(NOTE, s.text(NOTE)!.replace('One line on what done looks like.', 'Keep the roof dry.'));
    await s.settle();
    const subkey = await importBridgeSubkey(s.pairing.subkeyB64);
    const fromStream = async (path: string): Promise<any> => (await bridgeNoteDescriptionLoader(s.vault.all(BRIDGE_VAULT_APP), { subkey }))(path);
    // The app's loader over the file itself: the harness stubs readWikiNote,
    // so this one read is fed the vault's text.
    vi.mocked(readWikiNote).mockImplementationOnce(async (_handle: unknown, name: string) => ({ text: s.text(`${name}.md`), lastModified: null }) as any);
    const fromFile: any = await A.api.loadNoteDescription(project.obsidianNotePath);
    const streamed = await fromStream(project.obsidianNotePath);
    expect(fromFile.text).toBe('Keep the roof dry.');
    expect({ text: streamed.text, base: streamed.base }).toEqual({ text: fromFile.text, base: fromFile.base });
    // As current as the plugin's last report: an edit not yet reported is not seen, and is once it is.
    await s.write(NOTE, s.text(NOTE)!.replace('Keep the roof dry.', 'Gutters first.'));
    expect((await fromStream(NOTE)).text).toBe('Keep the roof dry.');
    await s.settle();
    expect(await fromStream(NOTE)).toMatchObject({ text: 'Gutters first.', base: noteTextHash('Gutters first.') });
    // Deleted in Obsidian: the plugin's report replaces the row, and the reader says not found.
    await s.plugin.app.vault.delete(s.file(NOTE));
    await s.settle();
    expect(await fromStream(NOTE)).toEqual({ notFound: true });
    // MUTATION: ignore the deleted flag and the last expectation fails. (The
    // plugin upserts one row per path, so latest-wins across several copies
    // is pinned in noteObservations.test.js, where a reader holds more.)
  });

  it('27. THE PLANNER WITHOUT THE FOLDER (#2291): a device that cannot read the vault shows the section the plugin reported, with its age; an edit in Obsidian reaches it when reported; its save goes out as the replace intent under the base of the text it showed and the plugin applies it; a reported edit since is refused here; a copy that is behind gives way to a newer report; a deletion is not found; a note never reported stays no information', async () => {
    const project = await bootLinked();
    await s.write(NOTE, s.text(NOTE)!.replace('One line on what done looks like.', 'Keep the roof dry.'));
    await s.settle();
    // The phone: paired through GLANCEvault, no vault folder, no Obsidian cycle.
    const B = mountDevice('B', { projects: [{ ...project }] }, { folder: false });
    // Reads of the report are awaited in real time, not through `until`: the
    // read has a time budget (REPORTED_NOTE_READ_BUDGET_MS), and fake time
    // stepped ahead of the real crypto would spend it.
    const load = (path = NOTE): Promise<any> => B.run(() => B.api.loadNoteDescription(path));
    const shown = await load();
    expect(shown).toMatchObject({ text: 'Keep the roof dry.', base: noteTextHash('Keep the roof dry.'), source: 'report' });
    // Its age, for the box: when the plugin reported it, and the file's own time.
    expect(Date.parse(shown.observedAt)).toBeGreaterThan(0);
    expect(Date.parse(shown.lastModified)).toBeGreaterThan(0);

    // An edit in Obsidian reaches the phone when the plugin reports it, not before.
    await s.write(NOTE, s.text(NOTE)!.replace('Keep the roof dry.', 'Gutters first.'));
    expect((await load()).text).toBe('Keep the roof dry.');
    await s.settle();
    const reported = await load();
    expect(reported).toMatchObject({ text: 'Gutters first.', base: noteTextHash('Gutters first.'), source: 'report' });

    // The save: a replace intent under the base of the SHOWN text, applied by the plugin.
    const subkey = await importBridgeSubkey(s.pairing.subkeyB64);
    const saved = await B.run(() => B.api.saveNoteDescription('project', 'p1', NOTE, 'Typed on the phone.', { base: reported.base }));
    expect(saved).toEqual({ ok: true, mode: 'queued' });
    await B.flush();
    const intents: any[] = [];
    for (const row of s.vault.live(BRIDGE_VAULT_APP)) {
      if (!row.entityId.startsWith(BRIDGE_INTENT_PREFIX) || !row.envelope) continue;
      const payload: any = await openBridgeEnvelope(subkey, row.envelope);
      if (payload?.type === 'project_note_description') intents.push(payload);
    }
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ path: NOTE, targetId: 'p1', content: 'Typed on the phone.', mode: 'replace', base: noteTextHash('Gutters first.') });
    await s.plugin.transport.drain();
    expect(s.text(NOTE)).toContain('# House\nTyped on the phone.\n\n## Tasks\n');
    expect(s.text(NOTE)).not.toContain('[!note] Edited in dayGLANCE');
    await s.settle();
    expect((await load()).text).toBe('Typed on the phone.');

    // Edited in Obsidian and reported since the phone loaded it: refused here, nothing queued, the newer text handed back.
    await s.write(NOTE, s.text(NOTE)!.replace('Typed on the phone.', 'Edited again in Obsidian.'));
    await s.settle();
    const before = s.vault.maxSeq;
    const refused = await B.run(() => B.api.saveNoteDescription('project', 'p1', NOTE, 'Stale edit.', { base: noteTextHash('Typed on the phone.') }));
    expect(refused).toMatchObject({ refused: 'changed', text: 'Edited again in Obsidian.', source: 'report' });
    await B.flush();
    expect(s.vault.maxSeq).toBe(before);

    // A device WITH a folder whose copy is behind (holding: Obsidian is not
    // running there): the report is newer, file mtime to file mtime, so it wins.
    const reportNow: any = await load();
    const reportMs = Date.parse(reportNow.lastModified);
    const staleCopy = (lastModifiedMs: number) => vi.mocked(readWikiNote).mockImplementationOnce(async () => ({ text: '# House\nStale copy here.\n\n## Tasks\n', lastModified: new Date(lastModifiedMs).toISOString() }) as any);
    // A's own cycle recorded the 'plugin' posture (its Obsidian runs here):
    // there the folder IS the live note, so a readable copy answers alone and
    // GLANCEvault is not asked (no request burst from an MCP goal tree).
    const recorded = A.api.bridgeHeartbeatRef.current;
    staleCopy(reportMs - 60_000);
    const live: any = await A.run(() => A.api.loadNoteDescription(NOTE));
    expect(live).toMatchObject({ text: 'Stale copy here.' });
    expect(live.source).toBeUndefined();
    // Holding (Obsidian not running on this device): both are read.
    A.api.bridgeHeartbeatRef.current = { ...recorded, vaultPosture: 'holding' };
    staleCopy(reportMs - 60_000);
    expect(await A.run(() => A.api.loadNoteDescription(NOTE))).toMatchObject({ text: 'Edited again in Obsidian.', source: 'report' });
    // A copy newer than the report (edited here since) is the one shown.
    staleCopy(reportMs + 60_000);
    const fromFile: any = await A.run(() => A.api.loadNoteDescription(NOTE));
    expect(fromFile).toMatchObject({ text: 'Stale copy here.' });
    expect(fromFile.source).toBeUndefined();

    // Deleted in Obsidian: not found on the phone, and over a copy that still has the note.
    await s.plugin.app.vault.delete(s.file(NOTE));
    await s.settle();
    expect(await load()).toEqual({ notFound: true });
    staleCopy(Date.now() + 60_000);
    expect(await A.run(() => A.api.loadNoteDescription(NOTE))).toEqual({ notFound: true });

    // A note the plugin never reported: no information, never "not found".
    expect(await load('Projects/Never reported.md')).toBeNull();
    // MUTATION (each checked): compare the report's mtime the wrong way and
    // the holding copy shows its stale text; ignore the deleted flag and the
    // phone shows old text; read a missing report as not found and the last
    // expectation fails; carry the user's base instead of checking it against
    // the shown text and the stale edit is queued.
  });

  it('28. THE MCP WITHOUT THE FOLDER (#2291): the desktop server fills a linked goal\'s description through the app\'s loader, so a computer that cannot read the vault answers with the plugin\'s report, its base and when it was reported; a description write through it is queued as the replace intent and the plugin applies it', async () => {
    const GOAL_NOTE = 'Goals/Home.md';
    await boot({ goals: [{ id: 'g1', title: 'Home', status: 'active' }] });
    expect(A.api.createProjectNote('goal', 'g1', { title: 'Home' })).toBe(true);
    await A.flush();
    await s.plugin.transport.drain();
    await s.advance(3000);
    await A.sync();
    const goal = A.state.goals[0];
    expect(goal.obsidianNotePath).toBe(GOAL_NOTE);
    await s.write(GOAL_NOTE, s.text(GOAL_NOTE)!.replace(/^# Home\n[^#]*/m, '# Home\nA dry, warm house.\n\n'));
    await s.settle();

    const B = mountDevice('B', { goals: [{ ...goal }] }, { folder: false });
    const notes = { loadNoteDescription: B.api.loadNoteDescription, saveNoteDescription: B.api.saveNoteDescription, noteWriteMode: () => 'written' };
    const state = buildMcpReadState({ goals: B.state.goals, projects: [] }, { now: Date.now(), timeZone: 'UTC' });
    const tree = handleMcpRequest(state, { method: 'goal_progress', params: { window: 'all' } });
    expect(tree.ok).toBe(true);
    const out: any = await B.run(() => enrichGoalTreeDescriptions(tree.data, notes));
    const home = out.goals.find((g: Row) => g.id === 'g1');
    expect(home).toMatchObject({ description: 'A dry, warm house.', description_source: 'obsidian_note', description_base: noteTextHash('A dry, warm house.') });
    expect(Date.parse(home.description_reported_at)).toBeGreaterThan(0);

    // The write tool's note half, with the base the read returned.
    const split = splitDescriptionWrite({ goals: B.state.goals, projects: [] }, 'update_goal', { goalId: 'g1', set: { description: 'Warm by winter.', descriptionBase: home.description_base } });
    const wrote: any = await B.run(() => writeLinkedDescription(split, notes));
    expect(wrote).toEqual({ ok: true, text: 'Warm by winter.', mode: 'queued' });
    await B.flush();
    await s.plugin.transport.drain();
    expect(s.text(GOAL_NOTE)).toContain('# Home\nWarm by winter.\n');
    expect(s.text(GOAL_NOTE)).not.toContain('[!note] Edited in dayGLANCE');
  });

  it('29. A TASK\'S NOTE WITHOUT THE FOLDER (#2291 follow-up): a phone finds a task\'s [[linked note]] in the plugin\'s scope by name and shows it whole, with its age; an Obsidian edit reaches it when reported; its save goes out as wiki_note_write under the reported path and the shown text\'s base and the plugin applies it; a reported edit since is refused here, and an unreported one is refused by the plugin; two notes of one name are ambiguous; a note outside the scope is not shared; a deletion reads as deleted', async () => {
    const TASK_NOTE = 'Projects/Gutter repair.md';
    await boot({});
    await s.plugin.setScope({ folders: ['Projects', 'Areas'] });
    await s.write(TASK_NOTE, 'Call the roofer.\nQuotes: two so far.\n');
    await s.write('Archive/Old idea.md', 'Not in the scope.\n');
    await s.settle();

    // The phone: paired through GLANCEvault, no vault folder, no Obsidian cycle.
    const B = mountDevice('B', {}, { folder: false });
    // Report reads are awaited in real time (their budget, scenario 27).
    const load = (name = 'Gutter repair'): Promise<any> => B.run(() => B.api.loadTaskNote(name));
    const shown = await load();
    expect(shown).toMatchObject({ text: 'Call the roofer.\nQuotes: two so far.\n', path: TASK_NOTE, source: 'report' });
    expect(shown.base).toBe(noteTextHash(shown.text));
    expect(Date.parse(shown.observedAt)).toBeGreaterThan(0);
    // The panel asks for it through the context's loader.
    expect(await B.run(() => B.api.loadWikiNote('Gutter repair', { taskPanel: true }))).toMatchObject({ path: TASK_NOTE, source: 'report' });

    // An edit in Obsidian reaches the phone when the plugin reports it, not before.
    await s.write(TASK_NOTE, 'Call the roofer.\nQuotes: three now.\n');
    expect((await load()).text).toBe('Call the roofer.\nQuotes: two so far.\n');
    await s.settle();
    const reported = await load();
    expect(reported.text).toBe('Call the roofer.\nQuotes: three now.\n');

    // The save: wiki_note_write under the REPORTED PATH and the base of the SHOWN text; the plugin applies it.
    const subkey = await importBridgeSubkey(s.pairing.subkeyB64);
    const wikiIntents = async (): Promise<any[]> => {
      const out: any[] = [];
      for (const row of s.vault.live(BRIDGE_VAULT_APP)) {
        if (!row.entityId.startsWith(BRIDGE_INTENT_PREFIX) || !row.envelope) continue;
        const payload: any = await openBridgeEnvelope(subkey, row.envelope);
        if (payload?.type === 'wiki_note_write') out.push(payload);
      }
      return out;
    };
    const typed = `${reported.text}Typed on the phone.\n`;
    expect(await B.run(() => B.api.saveWikiNote('Gutter repair', typed, { base: reported.base, taskPanel: true }))).toEqual({ ok: true, mode: 'queued' });
    await B.flush();
    const intents = await wikiIntents();
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ noteName: 'Projects/Gutter repair', content: typed, base: noteTextHash(reported.text) });
    await s.plugin.transport.drain();
    expect(s.text(TASK_NOTE)).toBe(typed);
    await s.settle();
    expect((await load()).text).toBe(typed);

    // Edited in Obsidian and REPORTED since the phone loaded it: refused here, nothing queued, the newer text handed back.
    await s.write(TASK_NOTE, 'Edited again in Obsidian.\n');
    await s.settle();
    const before = s.vault.maxSeq;
    const refused = await B.run(() => B.api.saveTaskNote('Gutter repair', 'Stale edit.', { base: noteTextHash(typed) }));
    expect(refused).toMatchObject({ refused: 'changed', text: 'Edited again in Obsidian.\n', source: 'report' });
    await B.flush();
    expect(s.vault.maxSeq).toBe(before);

    // Edited in Obsidian and NOT yet reported: the phone's check passes, the plugin refuses inside Obsidian.
    const current = await load();
    expect(await B.run(() => B.api.saveTaskNote('Gutter repair', 'Racing edit.', { base: current.base }))).toEqual({ ok: true, mode: 'queued' });
    await B.flush();
    await s.write(TASK_NOTE, 'Edited in Obsidian a moment ago.\n');
    await s.plugin.transport.drain();
    expect(s.text(TASK_NOTE)).toBe('Edited in Obsidian a moment ago.\n');
    await s.settle();

    // Two notes of one name, both shared: neither is shown.
    await s.write('Areas/Gutter repair.md', 'Another note of the same name.\n');
    await s.settle();
    expect(await load()).toEqual({ unavailable: 'ambiguous' });
    // Its folder disambiguates.
    expect(await load('Areas/Gutter repair')).toMatchObject({ text: 'Another note of the same name.\n', source: 'report' });
    await s.plugin.app.vault.delete(s.file('Areas/Gutter repair.md'));
    await s.settle();

    // A note outside the plugin's scope: not shared, and the new-notes folder is outside it too.
    expect(await load('Old idea')).toEqual({ unavailable: 'not_shared', newNotesFolderOutsideScope: true, newNotesFolder: 'dayGLANCE' });

    // Deleted in Obsidian: deleted, not "not shared", and not old text.
    await s.plugin.app.vault.delete(s.file(TASK_NOTE));
    await s.settle();
    expect(await load()).toEqual({ unavailable: 'deleted' });
    expect(await load('Projects/Gutter repair')).toEqual({ unavailable: 'deleted' });
  });

  // The index of reported note paths (src/utils/reportedNotePaths.js), kept
  // per device in its own storage: IndexedDB in the app, localStorage here.
  const NOTE_INDEX = 'dayglance-bridge-note-paths';
  const OBS_CURSOR = 'dayglance-bridge-obs-hwm';
  const pathIndexOf = (dev: ReturnType<typeof mountDevice>): any => JSON.parse(dev.store.get(NOTE_INDEX) ?? 'null');

  it('30. THE INDEX OF REPORTED NOTE PATHS (#2291 follow-up): a phone without the folder resolves a task\'s link among EVERY note the plugin reports, as Obsidian resolves it: a note shared by a scope TAG in an unrelated folder by its bare name, a PARTIAL path by suffix on segment boundaries (its save goes out under the full path), a DAILY note by its date; two same-named shared notes are ambiguous and one deleted leaves the other; a renamed note is found at its new path, and one moved out of the scope is not shared', async () => {
    await boot({});
    await s.plugin.setScope({ folders: ['Projects'], tags: ['share'] });
    const B = mountDevice('B', {}, { folder: false });
    const load = (name: string): Promise<any> => B.run(() => B.api.loadTaskNote(name));
    // Nothing of the name yet: the first read builds the index from zero, and finds nothing.
    expect(await load('Gutter repair')).toEqual({ unavailable: 'not_shared', newNotesFolderOutsideScope: true, newNotesFolder: 'dayGLANCE' });
    expect(pathIndexOf(B)).toMatchObject({ complete: true });

    await s.write('Random/Deep/Gutter repair.md', 'Call the roofer. #share\n');
    await s.write('Clients/Acme/Alpha/Plan.md', 'Ship it. #share\n');
    await s.write('Daily/2026-09-04.md', 'Morning pages.\n');
    await s.settle();

    // (a) Shared by a TAG, in a folder no likely home names: found by its bare name.
    expect(await load('Gutter repair')).toMatchObject({ path: 'Random/Deep/Gutter repair.md', text: 'Call the roofer. #share\n', source: 'report' });
    // (b) A PARTIAL path, by suffix on segment boundaries, in any case.
    expect(await load('Alpha/Plan')).toMatchObject({ path: 'Clients/Acme/Alpha/Plan.md', text: 'Ship it. #share\n', source: 'report' });
    expect(await load('acme/alpha/PLAN')).toMatchObject({ path: 'Clients/Acme/Alpha/Plan.md' });
    expect(await load('lpha/Plan')).toEqual({ unavailable: 'not_shared' });
    // Its save goes out under the FULL path the report named, and lands on that note.
    const plan = await load('Alpha/Plan');
    const typed = 'Ship it. #share\nTyped on the phone.\n';
    expect(await B.run(() => B.api.saveTaskNote('Alpha/Plan', typed, { base: plan.base }))).toEqual({ ok: true, mode: 'queued' });
    await B.flush();
    await s.plugin.transport.drain();
    expect(s.text('Clients/Acme/Alpha/Plan.md')).toBe(typed);
    expect(s.text('Alpha/Plan.md')).toBe(null);
    // (c) A DAILY note, linked by its date.
    expect(await load('2026-09-04')).toMatchObject({ path: 'Daily/2026-09-04.md', text: 'Morning pages.\n', source: 'report' });

    // (d) Two shared notes of one name, neither in a likely home: ambiguous, never one of them.
    await s.write('Elsewhere/Gutter repair.md', 'Another of the same name. #share\n');
    await s.settle();
    expect(await load('Gutter repair')).toEqual({ unavailable: 'ambiguous' });
    expect(await load('Elsewhere/Gutter repair')).toMatchObject({ text: 'Another of the same name. #share\n', source: 'report' });
    // One deleted: the other is the one note of the name again; the deleted one reads as deleted.
    await s.plugin.app.vault.delete(s.file('Elsewhere/Gutter repair.md'));
    await s.settle();
    expect(await load('Gutter repair')).toMatchObject({ path: 'Random/Deep/Gutter repair.md', source: 'report' });
    expect(await load('Elsewhere/Gutter repair')).toEqual({ unavailable: 'deleted' });
    // A RENAME is the old path deleted and the new one reported: the name follows the note.
    await s.write('Projects/Budget.md', 'Numbers.\n');
    await s.settle();
    expect(await load('Budget')).toMatchObject({ path: 'Projects/Budget.md', source: 'report' });
    await s.plugin.app.vault.rename(s.file('Projects/Budget.md'), 'Projects/2027/Budget.md');
    await s.settle();
    expect(await load('Budget')).toMatchObject({ path: 'Projects/2027/Budget.md', text: 'Numbers.\n', source: 'report' });
    // The plugin reports the old path gone (a move within the scope), so it is not a second note of the name.
    expect(await load('Projects/Budget')).toEqual({ unavailable: 'deleted' });
    // Moved OUT of the scope: withdrawn. The note exists, and is not shared (never "deleted").
    await s.plugin.app.vault.rename(s.file('Projects/2027/Budget.md'), 'Archive/Budget.md');
    await s.settle();
    expect(await load('Budget')).toEqual({ unavailable: 'not_shared', newNotesFolderOutsideScope: true, newNotesFolder: 'dayGLANCE' });
    expect(await load('Projects/2027/Budget')).toEqual({ unavailable: 'not_shared' });
    // The phone runs no cycle: the index kept a cursor of its own, never the cycle's.
    expect(B.store.has(OBS_CURSOR)).toBe(false);
  });

  it('31. THE BOOTSTRAP (#2291 follow-up): a phone mounted after the notes were reported builds the index by one listing from zero and finds them, with no cycle cursor of its own; a desktop HOLDING (Obsidian not running there) whose cycle cursor passed those rows long ago bootstraps it in the background and its cursor stays where its cycle put it; the desktop that ran from cursor zero has it from its own pull', async () => {
    await boot({});
    await s.plugin.setScope({ tags: ['share'] });
    await s.write('Random/Deep/Gutter repair.md', 'Call the roofer. #share\n');
    await s.settle();
    await A.sync();
    // The plugin-posture desktop: its first pull ran from cursor zero, so it completed the index.
    expect(pathIndexOf(A)).toMatchObject({ complete: true });
    expect(pathIndexOf(A).paths['Random/Deep/Gutter repair.md']).toEqual([expect.any(Number), 'n']);

    // A fresh phone: rows written before it ran. One listing from zero finds the note.
    const B = mountDevice('B', {}, { folder: false });
    expect(pathIndexOf(B)).toBe(null);
    expect(await B.run(() => B.api.loadTaskNote('Gutter repair'))).toMatchObject({ path: 'Random/Deep/Gutter repair.md', text: 'Call the roofer. #share\n', source: 'report' });
    expect(pathIndexOf(B)).toMatchObject({ complete: true });
    expect(B.store.has(OBS_CURSOR)).toBe(false);

    // A desktop holding, its cycle long past these rows (it synced before the index existed).
    const C = mountDevice('C');
    const passed = s.vault.maxSeq;
    C.store.set(OBS_CURSOR, String(passed));
    const heartbeat = vi.mocked(readVaultHeartbeat);
    const fresh = heartbeat.getMockImplementation();
    heartbeat.mockImplementation(async () => ({ paired: true, tsMs: Date.now() - 3_600_000, accountId: ACCOUNT_ID, deviceId: 'plugin-dev' }));
    try {
      await C.sync();
      expect(C.api.bridgeHeartbeatRef.current.vaultPosture).toBe('holding');
      for (let i = 0; i < 200 && !pathIndexOf(C)?.complete; i++) await C.run(() => Promise.resolve());
      expect(pathIndexOf(C)).toMatchObject({ complete: true });
      expect(pathIndexOf(C).paths['Random/Deep/Gutter repair.md']).toEqual([expect.any(Number), 'n']);
      expect(Number(C.store.get(OBS_CURSOR))).toBeGreaterThanOrEqual(passed);
      // Its folder lacks the note (the copy is not current): the report, found through the index.
      expect(await C.run(() => C.api.loadTaskNote('Gutter repair'))).toMatchObject({ path: 'Random/Deep/Gutter repair.md', source: 'report' });
    } finally {
      heartbeat.mockImplementation(fresh!);
    }
  });

  it('32. NOT LOADED IS NOT EMPTY (#2291 follow-up): while the index cannot be built (the listing fails), the phone resolves a name as it did before the index, from the likely homes, and a note only the index could find is not shared; once a listing succeeds the index is complete and finds it; when it cannot catch up later, a link naming a newly reported path is still read there directly', async () => {
    await boot({});
    await s.plugin.setScope({ folders: ['Projects'], tags: ['share'] });
    await s.write('Projects/Plan.md', 'In a scope folder.\n');
    await s.write('Random/Deep/Gutter repair.md', 'Call the roofer. #share\n');
    await s.write('Daily/2026-09-04.md', 'Morning pages.\n');
    await s.settle();
    const B = mountDevice('B', {}, { folder: false });
    const load = (name: string): Promise<any> => B.run(() => B.api.loadTaskNote(name));
    // Every listing fails; row reads still work.
    vi.stubGlobal('fetch', async (url: string, init?: any) => (String(url).includes('/list')
      ? { ok: false, status: 502, json: async () => ({ error: 'bad gateway' }), text: async () => 'bad gateway' }
      : s.vault.fetch(url, init)));
    expect(await load('Plan')).toMatchObject({ path: 'Projects/Plan.md', source: 'report' });
    // The daily-notes folder is a likely home too.
    expect(await load('2026-09-04')).toMatchObject({ path: 'Daily/2026-09-04.md', source: 'report' });
    expect(await load('Gutter repair')).toEqual({ unavailable: 'not_shared', newNotesFolderOutsideScope: true, newNotesFolder: 'dayGLANCE' });
    expect(pathIndexOf(B)).toBe(null);
    // A stored value that cannot be read is no index either: still guessing, never "no notes".
    B.store.set(NOTE_INDEX, '{not json');
    expect(await load('Plan')).toMatchObject({ path: 'Projects/Plan.md', source: 'report' });
    // The listing works again: one from zero completes the index, and the tag-shared note is found.
    vi.stubGlobal('fetch', s.vault.fetch);
    expect(await load('Gutter repair')).toMatchObject({ path: 'Random/Deep/Gutter repair.md', source: 'report' });
    expect(pathIndexOf(B)).toMatchObject({ complete: true });
    // A note reported since, while the index cannot catch up: a link naming its path is read there directly; a bare name the index lacks is not shared until it can.
    await s.write('Projects/New idea.md', 'Just reported.\n');
    await s.settle();
    vi.stubGlobal('fetch', async (url: string, init?: any) => (String(url).includes('/list')
      ? { ok: false, status: 502, json: async () => ({ error: 'bad gateway' }), text: async () => 'bad gateway' }
      : s.vault.fetch(url, init)));
    expect(await load('Projects/New idea')).toMatchObject({ path: 'Projects/New idea.md', text: 'Just reported.\n', source: 'report' });
    expect(await load('New idea')).toEqual({ unavailable: 'not_shared', newNotesFolderOutsideScope: true, newNotesFolder: 'dayGLANCE' });
    vi.stubGlobal('fetch', s.vault.fetch);
    expect(await load('New idea')).toMatchObject({ path: 'Projects/New idea.md', source: 'report' });
  });
});

// ── Daily-note templates (companion §4.4 build record, 2026-09-06) ──────────
// A daily note is created because dayGLANCE needed somewhere to write, and
// since the posture ruling that creation always happens HERE, in a running
// Obsidian, at apply time — so the plugin's creation point is where a
// template note renders through the ladder. The stub has no Templater, so
// the ladder's subset rung is what runs unless a scenario installs a fake.
describe('daily-note templates: the ladder at the plugin\'s creation point', () => {
  const DAILY = 'Daily/2026-09-10.md';
  const TEMPLATE = 'Templates/Daily.md';
  const appendFields = {
    path: DAILY, date: '2026-09-10', heading: '## Tasks', template: '## Fallback\n',
    task: { title: 'Water the plants #obsidian', startTime: null, duration: null, isAllDay: true, date: '2026-09-10', blockId: 'abc12345' },
  };
  const templaterFake = () => ({
    templater: {
      create_running_config: vi.fn((tf: unknown, target: { basename: string }, mode: number) => ({ tf, target, mode })),
      read_and_parse_template: vi.fn(async (cfg: { target: { basename: string } }) => `# Rendered by Templater for ${cfg.target.basename}\n\n## Tasks\n`),
    },
  });

  it('9. a task append that finds no note creates it from the configured template note (subset here), with the line under its heading, not from the text fallback', async () => {
    await boot({});
    await s.write(TEMPLATE, '# {{title}}\n\nToday is {{date}}.\n\n## Journal\n\n## Tasks\n');
    s.plugin.data.projectNotes = { dailyTemplate: TEMPLATE };
    await A.emit('task_append', appendFields);
    await s.plugin.transport.drain();
    const text = s.text(DAILY)!;
    expect(text.startsWith('---\n')).toBe(true);
    expect(text).toContain('# 2026-09-10');
    expect(text).toContain('Today is 2026-09-10.');
    expect(text).toContain('## Journal');
    expect(text).toMatch(/## Tasks\n- \[ \] Water the plants #obsidian \^dg-abc12345/);
    expect(text).not.toContain('## Fallback');
    expect(s.plugin.transport.templateStatus()).toBeNull();
    // Replay is a no-op: the note exists now and already carries the line.
    await A.emit('task_append', appendFields);
    await s.plugin.transport.drain();
    expect(s.text(DAILY)).toBe(text);
  });

  it('9b. a completion-log entry creates the day\'s note from the same template; without a template note the text fallback stands', async () => {
    await boot({});
    await s.write(TEMPLATE, '# {{date}}\n\n## Done\n');
    s.plugin.data.projectNotes = { dailyTemplate: TEMPLATE };
    await A.emit('completion_log_append', { path: DAILY, date: '2026-09-10', heading: '## Done', entry: '- 10:00 Did the thing', template: '## Fallback\n' });
    await s.plugin.transport.drain();
    expect(s.text(DAILY)).toContain('# 2026-09-10');
    expect(s.text(DAILY)).toContain('## Done\n- 10:00 Did the thing');
    // No template note configured: the app's text template, subset filled.
    s.plugin.data.projectNotes = {};
    const OTHER = 'Daily/2026-09-11.md';
    await A.emit('completion_log_append', { path: OTHER, date: '2026-09-11', heading: '## Done', entry: '- 11:00 Another', template: '# {{date}} fallback\n' });
    await s.plugin.transport.drain();
    expect(s.text(OTHER)).toContain('# 2026-09-11 fallback');
  });

  it('10. an INTERACTIVE template: without Templater\'s on-create trigger the subset leaves the call visible; with the trigger on it is refused, the fallback stands, and the settings tab says why', async () => {
    await boot({});
    await s.write(TEMPLATE, '# {{date}}\n<% tp.system.prompt("Mood?") %>\n\n## Tasks\n');
    s.plugin.data.projectNotes = { dailyTemplate: TEMPLATE };
    await A.emit('task_append', appendFields);
    await s.plugin.transport.drain();
    expect(s.text(DAILY)).toContain('<% tp.system.prompt("Mood?") %>'); // inert residue, Templater\'s own on-create behavior
    expect(s.plugin.transport.templateStatus()).toBeNull();

    // THE SECOND DOOR: the trigger renders every new file itself.
    s.plugin.app.localStorageData.set('templater-local-settings', JSON.stringify({ trigger_on_file_creation: true }));
    const D2 = 'Daily/2026-09-12.md';
    await A.emit('task_append', { ...appendFields, path: D2, date: '2026-09-12', task: { ...appendFields.task, date: '2026-09-12' } });
    await s.plugin.transport.drain();
    const text = s.text(D2)!;
    expect(text).not.toContain('tp.system');
    expect(text).toContain('## Fallback');
    expect(text).toMatch(/- \[ \] Water the plants #obsidian \^dg-abc12345/);
    expect(s.plugin.transport.templateStatus()).toMatch(/asks for input/);

    // The fallback text gets the same pre-scan under the trigger.
    const D3 = 'Daily/2026-09-13.md';
    await A.emit('task_append', { ...appendFields, path: D3, date: '2026-09-13', task: { ...appendFields.task, date: '2026-09-13' }, template: '<% tp.system.suggester(["a"],["a"]) %>\n' });
    await s.plugin.transport.drain();
    expect(s.text(D3)).not.toContain('tp.system');
    expect(s.text(D3)).toMatch(/- \[ \] Water the plants/);
  });

  it('11. Templater installed: a non-interactive template is delegated (with the trigger on too: the second pass has nothing left to render); an interactive one never reaches it', async () => {
    await boot({});
    const fake = templaterFake();
    s.plugin.app.plugins.plugins['templater-obsidian'] = fake;
    await s.write(TEMPLATE, '# <% tp.date.now() %>\n\n## Tasks\n');
    s.plugin.data.projectNotes = { dailyTemplate: TEMPLATE };
    await A.emit('task_append', appendFields);
    await s.plugin.transport.drain();
    expect(fake.templater.read_and_parse_template).toHaveBeenCalledTimes(1);
    expect(fake.templater.create_running_config.mock.calls[0][2]).toBe(0); // RunMode.CreateNewFromTemplate
    expect(s.text(DAILY)).toContain('# Rendered by Templater for 2026-09-10');
    expect(s.text(DAILY)).toMatch(/## Tasks\n- \[ \] Water the plants #obsidian \^dg-abc12345/);

    (fake as { settings?: Record<string, unknown> }).settings = { trigger_on_file_creation: true }; // the pre-2.21 synced form of the trigger
    const D2 = 'Daily/2026-09-12.md';
    await A.emit('task_append', { ...appendFields, path: D2, date: '2026-09-12', task: { ...appendFields.task, date: '2026-09-12' } });
    await s.plugin.transport.drain();
    expect(fake.templater.read_and_parse_template).toHaveBeenCalledTimes(2);
    expect(s.text(D2)).toContain('# Rendered by Templater for 2026-09-12');

    await s.write(TEMPLATE, '<% tp.system.prompt("x") %>\n');
    const D3 = 'Daily/2026-09-13.md';
    await A.emit('task_append', { ...appendFields, path: D3, date: '2026-09-13', task: { ...appendFields.task, date: '2026-09-13' } });
    await s.plugin.transport.drain();
    expect(fake.templater.read_and_parse_template).toHaveBeenCalledTimes(2); // never delegated
    expect(s.text(D3)).toContain('## Fallback');
  });
});
