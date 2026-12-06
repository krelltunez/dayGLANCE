// The shape of Brain Dump's two answers, for a provider that can be held to
// one while it writes (the on-device model: `schema` in ai.js, the notation
// in appleIntelligence.js). The prompt describes the same shape in words for
// every provider; these are that shape as data. `schema.test.js` holds the
// two together: a key added to the prompt's example has to be added here.
//
// Asked in plain words, the on-device model closed a list with the wrong
// bracket in an answer of one item. This answer nests three lists.
//
// What the prompt writes as null ("deadline": null) is an optional property
// here: the model leaves it out, and the proposal reads a missing value as
// none (proposal.js reads every field for itself and trusts none of them).

const text = { kind: 'string' };
const optionalText = (name, description) => ({ name, optional: true, description, value: text });

function task(structure) {
  return {
    kind: 'object',
    properties: [
      { name: 'title', value: text },
      ...(structure ? [optionalText('project', 'The alias of an existing project, the key of a new one from this answer, or left out for the Inbox')] : []),
      optionalText('deadline', 'Leave out unless the text names a date or a day for this very item. YYYY-MM-DD'),
      { name: 'duration', optional: true, description: 'Estimated minutes: 15, 30, 45, 60, 90, 120, 180 or 240', value: { kind: 'integer', min: 15, max: 240 } },
      { name: 'priority', description: '0 none, 1 low, 2 medium, 3 high', value: { kind: 'integer', min: 0, max: 3 } },
      { name: 'tags', value: { kind: 'array', max: 2, items: text } },
      { name: 'notes', value: text },
      { name: 'quote', description: 'Words copied verbatim from the text', value: text },
      { name: 'sure', description: 'true for something the user plainly has to do; false only when in doubt whether it is theirs to do', value: { kind: 'boolean' } },
    ],
  };
}

const goal = {
  kind: 'object',
  properties: [
    { name: 'key', value: text },
    { name: 'title', value: text },
    optionalText('area', 'The alias of an existing area'),
    optionalText('targetDate', 'YYYY-MM-DD, only when the text gives one'),
    { name: 'quote', description: 'Words copied verbatim from the text', value: text },
  ],
};

const project = {
  kind: 'object',
  properties: [
    { name: 'key', value: text },
    { name: 'title', value: text },
    optionalText('goal', 'The alias of an existing goal, or the key of a new one from this answer'),
    { name: 'quote', description: 'Words copied verbatim from the text', value: text },
  ],
};

/** The proposal: tasks alone, or with goals and projects when the user has them switched on. */
export function brainDumpSchema(structure) {
  return {
    kind: 'object',
    properties: [
      { name: 'language', description: 'The language of the text, as a tag: en, de, ja', value: text },
      ...(structure ? [
        { name: 'goals', value: { kind: 'array', items: goal } },
        { name: 'projects', value: { kind: 'array', items: project } },
      ] : []),
      { name: 'tasks', value: { kind: 'array', items: task(structure) } },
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
