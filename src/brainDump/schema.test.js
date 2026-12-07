import { describe, expect, it } from 'vitest';
import { BRAIN_DUMP_NONE, BRAIN_DUMP_TASKS_NOTE, BRAIN_DUMP_TRANSLATE_SCHEMA, brainDumpSchema } from './schema.js';
import { appleSchema } from '../appleIntelligence.js';
import { brainDumpSystemPrompt, brainDumpTranslateSystemPrompt } from '../ai-prompts.js';
import { buildBrainDumpContext } from './context.js';
import { normalizeBrainDumpReply } from './proposal.js';

// What a provider is asked is its context's `structure` and `dates`
// (context.js, from limits.js): the hosted ones everything; Apple's model
// tasks alone and no dates, whatever the user's own switch says. The last
// two are no provider's today, and hold the switch for dates on its own.
const contextFor = (structure, provider = 'openai') => buildBrainDumpContext({ structure, provider, todayDate: '2026-12-06' });
const VARIANTS = [
  ['tasks alone', contextFor(false)],
  ['goals and projects', contextFor(true)],
  ['Apple\'s model', contextFor(true, 'apple')],
  ['no dates', { ...contextFor(false), dates: false }],
  ['goals and projects, no dates', { ...contextFor(true), dates: false }],
];
const schemaFor = (context) => brainDumpSchema(context.structure, context);

// The example answer the prompt ends with, which is the shape every provider
// is asked for in words.
function promptExample(context) {
  const prompt = brainDumpSystemPrompt(context);
  const block = prompt.match(/\{\n {2}"language"[\s\S]*?\n\}/);
  expect(block, 'the prompt ends with an example answer').not.toBeNull();
  return JSON.parse(block[0]);
}

// The keys of a schema node, as the example would show them: an object's
// property names, and under each list the keys of its entries.
function keysOf(node) {
  if (node.kind === 'array') return keysOf(node.items);
  if (node.kind !== 'object') return null;
  return Object.fromEntries(node.properties.map((p) => [p.name, keysOf(p.value)]));
}

function keysOfExample(value) {
  if (Array.isArray(value)) return value.length ? keysOfExample(value[0]) : null;
  if (!value || typeof value !== 'object') return null;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, keysOfExample(v)]));
}

describe('the shape the on-device model is held to', () => {
  it.each([[false], [true]])('is a schema the native side takes whole (structure %s)', (structure) => {
    const schema = brainDumpSchema(structure);
    expect(appleSchema(schema)).toEqual(schema);
  });

  it('is a schema for Translate too', () => {
    expect(appleSchema(BRAIN_DUMP_TRANSLATE_SCHEMA)).toEqual(BRAIN_DUMP_TRANSLATE_SCHEMA);
    expect(brainDumpTranslateSystemPrompt()).toContain('{ "titles": [{ "id": "t1", "title": "..." }] }');
    expect(keysOf(BRAIN_DUMP_TRANSLATE_SCHEMA)).toEqual({ titles: { id: null, title: null } });
  });

  // A key in one and not the other is a field the on-device model can never
  // return, or one no other provider is asked for.
  it.each(VARIANTS)('names the keys the prompt names, in its order (%s)', (_name, context) => {
    const example = promptExample(context);
    const schema = schemaFor(context);
    expect(keysOf(schema)).toEqual(keysOfExample(example));
    expect(Object.keys(keysOf(schema))).toEqual(Object.keys(example));
    expect(Object.keys(keysOf(schema).tasks)).toEqual(Object.keys(example.tasks[0]));
    if (context.structure) {
      expect(Object.keys(keysOf(schema).goals)).toEqual(Object.keys(example.goals[0]));
      expect(Object.keys(keysOf(schema).projects)).toEqual(Object.keys(example.projects[0]));
    }
  });

  // Apple's model dated every task at random, filed tasks under the user's
  // projects in the order they were listed, and made a project up to hold
  // nine unrelated tasks. A field that is not in the shape is one it cannot
  // fill.
  // MUTATION: leave "deadline" in for it, and every task has a date again.
  it('has tasks alone, with no date and no project to fill, for Apple\'s model', () => {
    const schema = schemaFor(contextFor(true, 'apple'));
    expect(schema.properties.map((p) => p.name)).toEqual(['language', 'tasks']);
    expect(Object.keys(keysOf(schema).tasks)).toEqual(['title', 'duration', 'priority', 'tags', 'notes', 'quote', 'sure']);
    const described = JSON.stringify(schema);
    expect(described).not.toMatch(/alias|existing|project|goal/i);
    expect(described).not.toContain('YYYY');
    // Everyone else's is the whole shape, and it is the default.
    expect(keysOf(brainDumpSchema(true)).tasks).toHaveProperty('deadline');
    expect(keysOf(brainDumpSchema(true)).tasks).toHaveProperty('project');
    expect(keysOf(brainDumpSchema(true)).goals).toEqual({ key: null, title: null, area: null, targetDate: null, quote: null });
    expect(schemaFor(contextFor(true))).toEqual(brainDumpSchema(true));
    // And the switch for dates alone takes the dates alone.
    expect(keysOf(brainDumpSchema(true, { dates: false })).goals).toEqual({ key: null, title: null, area: null, quote: null });
    expect(keysOf(brainDumpSchema(true, { dates: false })).tasks).toHaveProperty('project');
  });

  it('states a priority of 0 before the scale', () => {
    const priority = brainDumpSchema(false).properties.find((p) => p.name === 'tasks').value.items.properties.find((p) => p.name === 'priority');
    expect(priority.description.startsWith('0 unless the text itself rates this item')).toBe(true);
    expect(priority.value).toEqual({ kind: 'integer', min: 0, max: 3 });
  });

  // The model copied titles out of the text as they stood: no capital, and
  // a goal as long as the sentence it came from.
  it('says what a title is: short, and starting with a capital', () => {
    const schema = brainDumpSchema(true);
    const title = (list) => schema.properties.find((p) => p.name === list).value.items.properties.find((p) => p.name === 'title').description;
    for (const list of ['goals', 'projects']) expect(title(list)).toContain('starting with a capital letter');
    expect(title('tasks')).toContain('starts with a capital letter');
    expect(title('goals')).toContain('six words at most');
    expect(title('goals')).toContain('Not the sentence it came from');
  });

  // Asked for "a few words", the model wrote "Call dentist" for "call the
  // dentist Tuesday at 3pm". With no date field, the title is the only place
  // the day can be.
  // MUTATION: one description for both, and a provider that is asked for no
  // dates loses the day the text gave.
  it('tells a provider that is asked for no dates to keep the day in the title', () => {
    const title = (schema) => schema.properties.find((p) => p.name === 'tasks').value.items.properties.find((p) => p.name === 'title').description;
    expect(title(schemaFor(contextFor(true, 'apple')))).toContain('Keep a number, a day or a time the text gives for it');
    expect(title(schemaFor(contextFor(true, 'apple')))).not.toMatch(/a few words/i);
    expect(title(brainDumpSchema(true))).not.toContain('Keep a number');
  });

  it('asks for goals and projects only when the user has them', () => {
    const names = (schema) => schema.properties.map((p) => p.name);
    expect(names(brainDumpSchema(false))).toEqual(['language', 'tasks']);
    expect(names(brainDumpSchema(true))).toEqual(['language', 'goals', 'projects', 'tasks']);
  });

  // What the prompt writes as null the schema gives the model a way to say,
  // and nothing else: a title or a quote left out is an item that cannot be
  // shown. The way is to leave the field out, or, for a task's project and
  // deadline, a word: this model fills a field it may leave out.
  it.each([
    ['asked for dates', contextFor(true), ['project', 'deadline']],
    ['asked for none', { ...contextFor(true), dates: false }, ['project']],
  ])('gives the model a way to say none for exactly what the prompt writes as null (%s)', (_name, context, words) => {
    const optional = (node) => node.properties.filter((p) => p.optional).map((p) => p.name);
    const worded = (node) => node.properties.filter((p) => !p.optional && Object.hasOwn(BRAIN_DUMP_NONE, p.name)).map((p) => p.name);
    const nulls = (entry) => Object.entries(entry).filter(([, v]) => v === null).map(([k]) => k);
    const example = promptExample(context);
    const schema = schemaFor(context);
    const list = (name) => schema.properties.find((p) => p.name === name).value.items;
    expect([...worded(list('tasks')), ...optional(list('tasks'))]).toEqual(nulls(example.tasks[0]));
    expect(worded(list('tasks'))).toEqual(words);
    expect(optional(list('goals'))).toEqual(nulls(example.goals[0]));
    expect(optional(list('projects'))).toEqual(nulls(example.projects[0]));
  });

  // The word comes first: a description that opens with what to copy is one
  // this model copies from.
  it('tells the model the word for none before anything else', () => {
    const property = (name) => brainDumpSchema(true).properties.find((p) => p.name === 'tasks').value.items.properties.find((p) => p.name === name);
    expect(property('project').description.startsWith('"inbox" unless')).toBe(true);
    expect(property('deadline').description.startsWith('"none" unless')).toBe(true);
    expect(brainDumpSchema(false).properties.find((p) => p.name === 'tasks').value.items.properties.map((p) => p.name)).not.toContain('project');
  });

  it('an answer with the optional fields left out reads as one with nulls', () => {
    const text = 'Book the hall by Friday and send the invitations.';
    const context = buildBrainDumpContext({ structure: false, todayDate: '2026-12-06' });
    const full = { language: 'en', tasks: [{ title: 'Book the hall', deadline: null, duration: null, priority: 0, tags: [], notes: '', quote: 'Book the hall', sure: true }] };
    const lean = { language: 'en', tasks: [{ title: 'Book the hall', priority: 0, tags: [], notes: '', quote: 'Book the hall', sure: true }] };
    const read = (raw) => normalizeBrainDumpReply(raw, { text, context, openTasks: [], todayDate: '2026-12-06' });
    expect(read(lean)).toEqual(read(full));
    expect(read(lean).tasks).toHaveLength(1);
  });

  // The model stopped at the note's paragraphs and never reached its list.
  // The note reaches the native side: `appleSchema` keeps a description.
  it.each([[false], [true]])('tells the model to read the whole text (structure %s)', (structure) => {
    const tasks = appleSchema(brainDumpSchema(structure)).properties.find((p) => p.name === 'tasks');
    expect(tasks.description).toBe(BRAIN_DUMP_TASKS_NOTE);
    expect(tasks.description).toContain('Read to the last line of the text');
  });

  // Told to "go through each list item by item", the model returned the
  // list's four items and dropped the nine in the paragraphs. So no kind of
  // place is given an instruction of its own: they are named together, once.
  it('names every place a task can be together, and singles none out', () => {
    expect(BRAIN_DUMP_TASKS_NOTE).toContain('in a sentence, in a paragraph or in a list');
    for (const place of ['sentence', 'paragraph', 'list']) {
      expect(BRAIN_DUMP_TASKS_NOTE.split(place)).toHaveLength(2);
    }
    expect(BRAIN_DUMP_TASKS_NOTE).not.toMatch(/item by item|each list|every list/i);
  });

  // The two words are read by rules the proposal already had: a reference
  // that resolves to nothing is the Inbox, and a deadline has to be a date.
  it('an answer with the words for none reads as one with nulls', () => {
    const text = 'Book the hall by Friday and send the invitations.';
    const context = buildBrainDumpContext({
      structure: true,
      todayDate: '2026-12-06',
      projects: [{ id: 'proj-1', title: 'Summer party', status: 'active' }],
    });
    const task = { title: 'Book the hall', duration: null, priority: 0, tags: [], notes: '', quote: 'Book the hall', sure: true };
    const read = (fields) => normalizeBrainDumpReply(
      { language: 'en', goals: [], projects: [], tasks: [{ ...task, ...fields }] },
      { text, context, openTasks: [], todayDate: '2026-12-06' },
    );
    const nulls = read({ project: null, deadline: null });
    expect(read({ project: BRAIN_DUMP_NONE.project, deadline: BRAIN_DUMP_NONE.deadline })).toEqual(nulls);
    expect(read({ project: 'Inbox', deadline: 'None' })).toEqual(nulls);
    expect(nulls.tasks[0].dest).toEqual({ kind: 'inbox' });
    expect(nulls.tasks[0].deadline).toBeNull();
    // And a real answer is still read as one.
    const filed = read({ project: context.projects[0].alias, deadline: '2026-12-11' });
    expect(filed.tasks[0].dest).toEqual({ kind: 'project', id: 'proj-1' });
    expect(filed.tasks[0].deadline).toBe('2026-12-11');
  });
});
