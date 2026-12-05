import { describe, expect, it } from 'vitest';
import {
  createReview, languagesDiffer, readTranslationReply, reviewGroups, reviewReducer, selectForCommit, translationPayload,
} from './reviewModel.js';

const t = (key, over = {}) => ({
  key, title: `Task ${key}`, dest: { kind: 'inbox' }, deadline: null, duration: null, priority: 0, tags: [], notes: '',
  quote: 'q', verified: true, sure: true, duplicate: false, ticked: true, ...over,
});
const inNew = (key, project, over = {}) => t(key, { dest: { kind: 'new', key: project }, ...over });

const proposal = () => ({
  language: 'en',
  goals: [{ key: 'g1', title: 'Launch', areaId: null, targetDate: null, quote: 'q', verified: true, ticked: true }],
  projects: [
    { key: 'p1', title: 'Website', goal: { kind: 'new', key: 'g1' }, quote: 'q', verified: true, ticked: true },
    { key: 'p2', title: 'Budget', goal: { kind: 'goal', id: 'goal-1' }, quote: 'q', verified: true, ticked: true },
  ],
  tasks: [
    t('t1'),
    t('t2', { dest: { kind: 'project', id: 'proj-1' }, deadline: '2026-12-20', tags: ['work', 'home'] }),
    inNew('t3', 'p1'), inNew('t4', 'p1', { verified: false, ticked: false }),
    inNew('t5', 'p2'), inNew('t6', 'p2'),
  ],
  notices: { droppedTasks: 0, droppedProjects: 0, droppedGoals: 0 },
});
const review = (over = {}, env = {}) => createReview({ ...proposal(), ...over }, { appLanguage: 'en', ...env });
const run = (state, ...actions) => actions.reduce(reviewReducer, state);
const ticks = (state) => Object.fromEntries([...state.goals, ...state.projects, ...state.tasks].map((x) => [x.key, x.ticked]));

describe('the cascade', () => {
  it('unticks a new project\'s tasks with it, and ticks back only what nothing casts doubt on', () => {
    const off = run(review(), { type: 'project/toggle', key: 'p1' });
    expect(ticks(off)).toMatchObject({ p1: false, t3: false, t4: false, t5: true });
    const on = run(off, { type: 'project/toggle', key: 'p1' });
    expect(ticks(on)).toMatchObject({ p1: true, t3: true, t4: false });
  });

  it('ticks the project when one of its tasks is ticked', () => {
    const off = run(review(), { type: 'project/toggle', key: 'p1' });
    const on = run(off, { type: 'task/toggle', key: 't4' });
    expect(ticks(on)).toMatchObject({ p1: true, t4: true, t3: false });
  });

  it('leaves a goal\'s projects ticked when the goal is unticked, and makes them standalone on Create', () => {
    const state = run(review(), { type: 'goal/toggle', key: 'g1' });
    expect(ticks(state)).toMatchObject({ g1: false, p1: true });
    const sel = selectForCommit(state);
    expect(sel.goals).toEqual([]);
    expect(sel.projects.find((p) => p.key === 'p1').goal).toBeNull();
    expect(sel.projects.find((p) => p.key === 'p2').goal).toEqual({ kind: 'goal', id: 'goal-1' });
    expect(state.projects.find((p) => p.key === 'p1').goal).toEqual({ kind: 'new', key: 'g1' }); // the review still shows the link
  });

  it('moves a project\'s tasks to the Inbox and unticks the project', () => {
    const state = run(review(), { type: 'project/toInbox', key: 'p1' });
    expect(ticks(state)).toMatchObject({ p1: false, t3: true, t4: false });
    expect(reviewGroups(state).inbox.map((x) => x.key)).toEqual(['t1', 't3', 't4']);
    expect(selectForCommit(state).projects.map((p) => p.key)).toEqual(['p2']);
  });
});

describe('selectForCommit', () => {
  it('counts what Create will make', () => {
    expect(selectForCommit(review()).counts).toEqual({ goals: 1, projects: 2, tasks: 5 });
  });

  // MUTATION: create a ticked project whose tasks were all unticked, and
  // Create leaves an empty project behind.
  it('makes a new project only with at least one of its tasks', () => {
    const state = run(review(), { type: 'task/toggle', key: 't5' }, { type: 'task/toggle', key: 't6' });
    expect(ticks(state).p2).toBe(true);
    const sel = selectForCommit(state);
    expect(sel.projects.map((p) => p.key)).toEqual(['p1']);
    expect(sel.counts).toEqual({ goals: 1, projects: 1, tasks: 3 });
  });

  it('leaves out a row whose title was emptied', () => {
    const state = run(review(), { type: 'task/title', key: 't1', title: '   ' }, { type: 'project/title', key: 'p1', title: '' });
    const sel = selectForCommit(state);
    expect(sel.tasks.map((x) => x.key)).toEqual(['t2', 't5', 't6']);
    expect(sel.projects.map((p) => p.key)).toEqual(['p2']);
  });
});

describe('edits', () => {
  it('moves a task between destinations, and refuses one that does not exist', () => {
    const moved = run(review(), { type: 'task/dest', key: 't1', dest: { kind: 'new', key: 'p2' } });
    expect(moved.tasks[0].dest).toEqual({ kind: 'new', key: 'p2' });
    const back = run(moved, { type: 'task/dest', key: 't1', dest: null });
    expect(back.tasks[0].dest).toEqual({ kind: 'inbox' });
    const bad = review();
    expect(run(bad, { type: 'task/dest', key: 't1', dest: { kind: 'new', key: 'p9' } })).toBe(bad);
  });

  it('ticks an unticked project when a ticked task is moved into it', () => {
    const off = run(review(), { type: 'project/toggle', key: 'p2' });
    expect(ticks(run(off, { type: 'task/dest', key: 't1', dest: { kind: 'new', key: 'p2' } })).p2).toBe(true);
  });

  it('checks for a duplicate again when the title or the destination changes', () => {
    const openTasks = [{ title: 'Call the bank', scheduled: false, projectId: 'proj-1' }];
    let state = review({}, { openTasks });
    state = run(state, { type: 'task/title', key: 't2', title: 'Call the bank' });
    expect(state.tasks[1].duplicate).toBe(true);
    state = run(state, { type: 'task/dest', key: 't2', dest: { kind: 'inbox' } });
    expect(state.tasks[1].duplicate).toBe(false);
  });

  it('drops a deadline or one tag, and changes a project\'s goal', () => {
    const state = run(review(),
      { type: 'task/dropDeadline', key: 't2' }, { type: 'task/dropTag', key: 't2', tag: 'work' },
      { type: 'project/goal', key: 'p1', goal: { kind: 'goal', id: 'goal-1' } },
      { type: 'project/goal', key: 'p2', goal: null },
      { type: 'goal/title', key: 'g1', title: 'Launch it' });
    expect(state.tasks[1]).toMatchObject({ deadline: null, tags: ['home'] });
    expect(state.projects.map((p) => p.goal)).toEqual([{ kind: 'goal', id: 'goal-1' }, null]);
    expect(state.goals[0].title).toBe('Launch it');
    const before = review();
    expect(run(before, { type: 'project/goal', key: 'p1', goal: { kind: 'new', key: 'g9' } })).toBe(before);
  });

  it('ignores an action it does not know', () => {
    const state = review();
    expect(reviewReducer(state, { type: 'nope' })).toBe(state);
  });
});

describe('a refused Create', () => {
  it('moves each row where it can still go, and says so', () => {
    const state = run(review({ goals: [{ ...proposal().goals[0], areaId: 'area-1' }] }), { type: 'refused', refusals: [
      { kind: 'task', key: 't2', reason: 'VALIDATION' },
      { kind: 'project', key: 'p2', reason: 'NOT_FOUND' },
      { kind: 'goal', key: 'g1', reason: 'NOT_FOUND' },
    ] });
    expect(state.tasks[1].dest).toEqual({ kind: 'inbox' });
    expect(state.projects[1].goal).toBeNull();
    expect(state.goals[0].areaId).toBeNull();
    expect(state.refusal).toEqual({ tasks: 1, projects: 1, goals: 1 });
    expect(state.tasks[1].ticked).toBe(true); // moved, not dropped
  });
});

describe('translation (D12)', () => {
  it('asks only when the text is in another language than the app', () => {
    expect(languagesDiffer('de', 'en')).toBe(true);
    expect(languagesDiffer('pt', 'pt-BR')).toBe(false);
    expect(languagesDiffer('zh-TW', 'zh-CN')).toBe(false);
    expect(languagesDiffer(null, 'en')).toBe(false);
    expect(review({ language: 'de' }).translation.status).toBe('ask');
    expect(review({ language: 'en-GB' }).translation.status).toBe('none');
    expect(review({ language: null }).translation.status).toBe('none');
  });

  it('keeps the titles when the answer is no', () => {
    const state = run(review({ language: 'de' }), { type: 'translation/keep' });
    expect(state.translation.status).toBe('kept');
    expect(state.tasks[0].title).toBe('Task t1');
  });

  it('sends every title as edited, and nothing else', () => {
    const state = run(review({ language: 'de' }), { type: 'task/title', key: 't1', title: 'Bank anrufen' });
    const payload = translationPayload(state);
    expect(payload).toHaveLength(9);
    expect(payload.find((p) => p.id === 't1')).toEqual({ id: 't1', title: 'Bank anrufen' });
    expect(Object.keys(payload[0])).toEqual(['id', 'title']);
  });

  it('swaps the titles and switches back without another call', () => {
    const state = run(review({ language: 'de' }), { type: 'translation/apply', titles: { t1: 'Call the bank', p1: 'Site', g1: 'Go live' } });
    expect(state.translation).toEqual({ status: 'translated', showing: 'translated' });
    expect(state.tasks[0].title).toBe('Call the bank');
    expect(state.tasks[1].title).toBe('Task t2'); // not in the reply: unchanged
    const original = run(state, { type: 'translation/show', showing: 'original' });
    expect([original.tasks[0].title, original.projects[0].title, original.goals[0].title]).toEqual(['Task t1', 'Website', 'Launch']);
    const again = run(original, { type: 'translation/show', showing: 'translated' });
    expect(again.tasks[0].title).toBe('Call the bank');
    expect(run(again, { type: 'translation/show', showing: 'translated' })).toBe(again);
  });

  // MUTATION: skip the re-check, and a title that only matches an open task
  // once it is in the app's language is created ticked.
  it('unticks a row the translation has made a duplicate', () => {
    const openTasks = [{ title: 'Call the bank', scheduled: true }];
    const state = run(review({ language: 'de' }, { openTasks }), { type: 'translation/apply', titles: { t1: 'Call the bank' } });
    expect(state.tasks[0]).toMatchObject({ duplicate: true, ticked: false });
  });

  it('cleans a translated title like any title a model writes', () => {
    const state = run(review({ language: 'de' }), { type: 'translation/apply', titles: { t1: 'Call [[the bank]] #obsidian' } });
    expect(state.tasks[0].title).toBe('Call the bank');
  });
});

describe('readTranslationReply', () => {
  const payload = [{ id: 't1', title: 'Eins' }, { id: 't2', title: 'Zwei' }];
  it('reads the object the prompt asks for, or a bare array', () => {
    const titles = [{ id: 't1', title: 'One' }, { id: 't2', title: 'Two' }];
    expect(readTranslationReply({ titles }, payload)).toEqual({ t1: 'One', t2: 'Two' });
    expect(readTranslationReply(titles, payload)).toEqual({ t1: 'One', t2: 'Two' });
  });

  // MUTATION: accept a partial reply, and half the review is in one language
  // and half in the other.
  it('uses nothing unless every title comes back once', () => {
    expect(readTranslationReply({ titles: [{ id: 't1', title: 'One' }] }, payload)).toBeNull();
    expect(readTranslationReply({ titles: [{ id: 't1', title: 'One' }, { id: 't1', title: 'Uno' }] }, payload)).toBeNull();
    expect(readTranslationReply({ titles: [{ id: 't1', title: 'One' }, { id: 't9', title: 'Nine' }] }, payload)).toBeNull();
    expect(readTranslationReply({ titles: [{ id: 't1', title: 'One' }, { id: 't2', title: '  ' }] }, payload)).toBeNull();
    expect(readTranslationReply({ text: 'One, Two' }, payload)).toBeNull();
    expect(readTranslationReply(null, payload)).toBeNull();
  });
});

describe('reviewGroups', () => {
  it('lists the Inbox, each existing project that receives tasks, each new project', () => {
    const g = reviewGroups(review());
    expect(g.inbox.map((x) => x.key)).toEqual(['t1']);
    expect(g.existing).toEqual([{ id: 'proj-1', tasks: [expect.objectContaining({ key: 't2' })] }]);
    expect(g.created.map((c) => [c.project.key, c.tasks.map((x) => x.key)])).toEqual([['p1', ['t3', 't4']], ['p2', ['t5', 't6']]]);
  });
});
