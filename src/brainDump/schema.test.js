import { describe, expect, it } from 'vitest';
import { BRAIN_DUMP_TRANSLATE_SCHEMA, brainDumpSchema } from './schema.js';
import { appleSchema } from '../appleIntelligence.js';
import { brainDumpSystemPrompt, brainDumpTranslateSystemPrompt } from '../ai-prompts.js';
import { buildBrainDumpContext } from './context.js';
import { normalizeBrainDumpReply } from './proposal.js';

// The example answer the prompt ends with, which is the shape every provider
// is asked for in words.
function promptExample(structure) {
  const prompt = brainDumpSystemPrompt(buildBrainDumpContext({ structure, todayDate: '2026-12-06' }));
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
  it.each([[false], [true]])('names the keys the prompt names, in its order (structure %s)', (structure) => {
    const example = promptExample(structure);
    expect(keysOf(brainDumpSchema(structure))).toEqual(keysOfExample(example));
    expect(Object.keys(keysOf(brainDumpSchema(structure)))).toEqual(Object.keys(example));
    expect(Object.keys(keysOf(brainDumpSchema(structure)).tasks)).toEqual(Object.keys(example.tasks[0]));
  });

  it('asks for goals and projects only when the user has them', () => {
    const names = (schema) => schema.properties.map((p) => p.name);
    expect(names(brainDumpSchema(false))).toEqual(['language', 'tasks']);
    expect(names(brainDumpSchema(true))).toEqual(['language', 'goals', 'projects', 'tasks']);
  });

  // What the prompt writes as null the schema lets the model leave out, and
  // nothing else: a title or a quote left out is an item that cannot be shown.
  it('lets the model leave out exactly what the prompt writes as null', () => {
    const optional = (node) => node.properties.filter((p) => p.optional).map((p) => p.name);
    const nulls = (entry) => Object.entries(entry).filter(([, v]) => v === null).map(([k]) => k);
    const example = promptExample(true);
    const schema = brainDumpSchema(true);
    const list = (name) => schema.properties.find((p) => p.name === name).value.items;
    expect(optional(list('tasks'))).toEqual(nulls(example.tasks[0]));
    expect(optional(list('goals'))).toEqual(nulls(example.goals[0]));
    expect(optional(list('projects'))).toEqual(nulls(example.projects[0]));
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
});
