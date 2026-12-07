// The shape of Brain Dump's two answers, for a provider that can be held to
// one while it writes (the on-device model: `schema` in ai.js, the notation
// in appleIntelligence.js). The prompt describes the same shape in words for
// every provider; these are that shape as data. `schema.test.js` holds the
// two together: a key added to the prompt's example has to be added here.
//
// Asked in plain words, the on-device model closed a list with the wrong
// bracket in an answer of one item. This answer nests three lists.
//
// What the prompt writes as null ("duration": null) is an optional property
// here: the model leaves it out, and the proposal reads a missing value as
// none (proposal.js reads every field for itself and trusts none of them).
//
// Two of a task's fields are not optional, though the prompt writes them as
// null: its project and its deadline. An optional field is one this model
// fills. Over three runs of one note it gave all nine tasks a date, one of
// them right, and filed eight under an existing project that had nothing to
// do with them. Leaving a field out is not something it does, so each of the
// two has a word that says "none" (BRAIN_DUMP_NONE), stated first in its
// description. The proposal needs no change to read them: a project that is
// no alias and no key is the Inbox, and a deadline that is no date is none.
//
// The word did nothing for that model's dates, and it is now asked for none
// (`dates`, below): the shape it is held to has no deadline. The word stays
// for a provider that is held to a shape and asked for dates.
export const BRAIN_DUMP_NONE = Object.freeze({ project: 'inbox', deadline: 'none' });

// This model stops early. Held to "three to eight" subtasks it gave three,
// and in Brain Dump it found the same nine of thirteen things over three runs
// of one note: the ones in the two paragraphs, never the four loose items in
// the list the note ends with. So the list of tasks says how far to read.
//
// It names every place a task can be, and none of them more than the others.
// The first wording ended "go through each list in the text item by item",
// and the model then returned the list's four items and none of the nine: it
// does what the note says last, and only that.
export const BRAIN_DUMP_TASKS_NOTE = 'Every thing the user has to do, wherever the text says it: in a sentence, in a paragraph or in a list. Read to the last line of the text';

const text = { kind: 'string' };
const optionalText = (name, description) => ({ name, optional: true, description, value: text });

// A title is what the user reads, and this model copies it out of the text
// as it stands: no capital, and for a goal the whole sentence ("have the
// kitchen renovation completely finished"). It follows a field's description
// closely, so each title says what a title is. The capital is also put there
// by the proposal, whatever the model does (capitalizeTitle).
// Asked for "a few words", it wrote "Call dentist" for "call the dentist
// Tuesday at 3pm" and "Get quotes" for "get three quotes from contractors".
// A provider that is asked for no dates has nowhere else to keep the day, so
// the title's description says to keep it.
const TASK_TITLE = 'What to do, in a short phrase that starts with a capital letter';
const TASK_TITLE_KEEPS = `${TASK_TITLE}. Keep a number, a day or a time the text gives for it`;
const PROJECT_TITLE = 'A short name of a few words, starting with a capital letter';
const GOAL_TITLE = 'A short name for the outcome, six words at most, starting with a capital letter. Not the sentence it came from';

// `dates` is the context's (context.js, from limits.js): a provider that is
// asked for no dates has no date field to fill.
function task(structure, { dates }) {
  return {
    kind: 'object',
    properties: [
      { name: 'title', description: dates ? TASK_TITLE : TASK_TITLE_KEEPS, value: text },
      ...(structure ? [{
        name: 'project',
        description: `"${BRAIN_DUMP_NONE.project}" unless the task plainly belongs to a project: then the alias of that existing project, or the key of a new one from this answer`,
        value: text,
      }] : []),
      ...(dates ? [{
        name: 'deadline',
        description: `"${BRAIN_DUMP_NONE.deadline}" unless the text names a date or a day for this very item: then that day as YYYY-MM-DD`,
        value: text,
      }] : []),
      { name: 'duration', optional: true, description: 'Estimated minutes: 15, 30, 45, 60, 90, 120, 180 or 240', value: { kind: 'integer', min: 15, max: 240 } },
      { name: 'priority', description: '0 unless the text itself rates this item: 3 urgent, 2 important, 1 only when it says the item can wait', value: { kind: 'integer', min: 0, max: 3 } },
      { name: 'tags', value: { kind: 'array', max: 2, items: text } },
      { name: 'notes', value: text },
      { name: 'quote', description: 'Words copied verbatim from the text', value: text },
      { name: 'sure', description: 'true for something the user plainly has to do; false only when in doubt whether it is theirs to do', value: { kind: 'boolean' } },
    ],
  };
}

const goal = ({ dates }) => ({
  kind: 'object',
  properties: [
    { name: 'key', value: text },
    { name: 'title', description: GOAL_TITLE, value: text },
    optionalText('area', 'The alias of an existing area'),
    ...(dates ? [optionalText('targetDate', 'YYYY-MM-DD, only when the text gives one')] : []),
    { name: 'quote', description: 'Words copied verbatim from the text', value: text },
  ],
});

const project = () => ({
  kind: 'object',
  properties: [
    { name: 'key', value: text },
    { name: 'title', description: PROJECT_TITLE, value: text },
    optionalText('goal', 'The alias of an existing goal, or the key of a new one from this answer'),
    { name: 'quote', description: 'Words copied verbatim from the text', value: text },
  ],
});

/**
 * The proposal: tasks alone, or with goals and projects when the user has
 * them switched on (the context's `structure`). `asked` is the context, or
 * its `dates`: whether this provider is asked for dates, yes unless it says
 * otherwise.
 */
export function brainDumpSchema(structure, asked = {}) {
  const shape = { dates: asked?.dates !== false };
  return {
    kind: 'object',
    properties: [
      { name: 'language', description: 'The language of the text, as a tag: en, de, ja', value: text },
      ...(structure ? [
        { name: 'goals', value: { kind: 'array', items: goal(shape) } },
        { name: 'projects', value: { kind: 'array', items: project() } },
      ] : []),
      { name: 'tasks', description: BRAIN_DUMP_TASKS_NOTE, value: { kind: 'array', items: task(structure, shape) } },
    ],
  };
}

/** The review's Translate: one title back for each id sent. */
export const BRAIN_DUMP_TRANSLATE_SCHEMA = Object.freeze({
  kind: 'object',
  properties: [{
    name: 'titles',
    value: { kind: 'array', items: { kind: 'object', properties: [{ name: 'id', value: text }, { name: 'title', value: text }] } },
  }],
});
