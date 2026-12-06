import { describe, expect, it } from 'vitest';
import { AI_SUBTASKS_SCHEMA, aiAnswerExcerpt, aiSubtasksFailure, readAiSubtasks } from './aiSubtasks.js';
import { appleSchema } from '../appleIntelligence.js';
import { aiSubtasksSystemPrompt } from '../ai-prompts.js';

describe('the answer the prompt asks for', () => {
  it('is read as it is', () => {
    expect(readAiSubtasks({ subtasks: [{ title: 'Book the hall', duration: 30 }, { title: ' Send invitations ' }] }))
      .toEqual([{ title: 'Book the hall', duration: 30 }, { title: 'Send invitations' }]);
  });

  it('drops an entry with no title, and keeps the order of the rest', () => {
    expect(readAiSubtasks({ subtasks: [{ title: 'a' }, { duration: 15 }, { title: '   ' }, null, 7, { title: 'b' }] }))
      .toEqual([{ title: 'a' }, { title: 'b' }]);
  });

  it('holds nothing when the answer holds nothing', () => {
    for (const answer of [null, undefined, 'text', 42, {}, { subtasks: [] }, { subtasks: 'a, b' }, { note: 'sorry' }]) {
      expect(readAiSubtasks(answer), JSON.stringify(answer)).toEqual([]);
    }
  });
});

describe('the same list in another wrapping', () => {
  it('takes a bare list', () => {
    expect(readAiSubtasks([{ title: 'a', duration: 20 }, { title: 'b' }])).toEqual([{ title: 'a', duration: 20 }, { title: 'b' }]);
  });

  it('takes entries that are just their titles', () => {
    expect(readAiSubtasks({ subtasks: ['Book the hall', 'Send invitations'] }))
      .toEqual([{ title: 'Book the hall' }, { title: 'Send invitations' }]);
  });

  it.each(['tasks', 'steps', 'items'])('takes the list under "%s"', (key) => {
    expect(readAiSubtasks({ [key]: [{ title: 'a' }] })).toEqual([{ title: 'a' }]);
  });

  it('prefers the key the prompt names', () => {
    expect(readAiSubtasks({ tasks: [{ title: 'wrong' }], subtasks: [{ title: 'right' }] })).toEqual([{ title: 'right' }]);
  });

  it.each(['name', 'task', 'step', 'text'])('takes a title given as "%s"', (key) => {
    expect(readAiSubtasks({ subtasks: [{ [key]: 'Book the hall', duration: 30 }] })).toEqual([{ title: 'Book the hall', duration: 30 }]);
  });

  it('takes the list marker off a title, and nothing else', () => {
    expect(readAiSubtasks(['1. Book the hall', '2) Send invitations', '- Order   food', '[ ] Print badges', '3 chairs per table', '2024 budget']))
      .toEqual([
        { title: 'Book the hall' }, { title: 'Send invitations' }, { title: 'Order food' },
        { title: 'Print badges' }, { title: '3 chairs per table' }, { title: '2024 budget' },
      ]);
  });
});

describe('durations', () => {
  it.each([
    [30, 30], ['30', 30], ['45 min', 45], [29.6, 30],
  ])('reads %j as %i minutes', (given, minutes) => {
    expect(readAiSubtasks([{ title: 'a', duration: given }])).toEqual([{ title: 'a', duration: minutes }]);
  });

  it.each([0, -5, 'soon', null, true, {}, 100000, NaN])('reads %j as no estimate', (given) => {
    expect(readAiSubtasks([{ title: 'a', duration: given }])).toEqual([{ title: 'a' }]);
  });
});

describe('bounds', () => {
  it('stops at twenty', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ title: `step ${i}` }));
    const read = readAiSubtasks(many);
    expect(read).toHaveLength(20);
    expect(read[19]).toEqual({ title: 'step 19' });
  });

  it('cuts a runaway title', () => {
    expect(readAiSubtasks(['x'.repeat(500)])[0].title).toHaveLength(200);
  });
});

describe('why nothing came', () => {
  it('shows the first words of an answer that could not be used', () => {
    const unreadable = Object.assign(new Error('Failed to parse AI JSON response'), { code: 'AI_JSON' });
    expect(aiSubtasksFailure(unreadable, 'Sure!\n\n1. Book   the hall\n2. Send invitations'))
      .toEqual({ unreadable: true, detail: 'Sure! 1. Book the hall 2. Send invitations' });
    // An answer that parsed and held no subtasks: there is no error at all.
    expect(aiSubtasksFailure(null, '{"subtasks":[]}')).toEqual({ unreadable: true, detail: '{"subtasks":[]}' });
  });

  it('passes on what the provider or the device said', () => {
    const blocked = Object.assign(new Error('The on-device model’s safety filter blocked this request'), { code: 'AI_APPLE', reason: 'guardrail' });
    expect(aiSubtasksFailure(blocked, '')).toEqual({ unreadable: false, detail: 'The on-device model’s safety filter blocked this request' });
    // The answer is not shown beside a failure that is not about the answer.
    expect(aiSubtasksFailure(new Error('OpenAI API error 401'), 'left over').detail).toBe('OpenAI API error 401');
    expect(aiSubtasksFailure({}, '')).toEqual({ unreadable: false, detail: '' });
  });

  it('keeps an excerpt short and on one line', () => {
    expect(aiAnswerExcerpt('x'.repeat(1000))).toBe(`${'x'.repeat(240)}…`);
    expect(aiAnswerExcerpt('a\n\tb')).toBe('a b');
    for (const nothing of [undefined, null, 42, '', '   ']) expect(aiAnswerExcerpt(nothing)).toBe('');
  });
});

describe('the shape the on-device model is held to', () => {
  it('is a schema the native side takes whole', () => {
    expect(appleSchema(AI_SUBTASKS_SCHEMA)).toEqual(AI_SUBTASKS_SCHEMA);
  });

  it('is the shape the prompt describes, and the reader reads', () => {
    const list = AI_SUBTASKS_SCHEMA.properties[0];
    const names = list.value.items.properties.map((p) => p.name);
    expect(list.name).toBe('subtasks');
    expect(names).toEqual(['title', 'duration']);
    // The prompt every provider gets names the same keys and the same count.
    const prompt = aiSubtasksSystemPrompt();
    for (const key of ['subtasks', ...names]) expect(prompt, key).toContain(`"${key}"`);
    // The prompt asks for 3–8. The schema stays inside that, and starts at
    // five: the on-device model stops at the least it is allowed, and three
    // left it room to skip a step the plan cannot do without.
    expect(prompt).toContain('3–8');
    expect([list.value.min, list.value.max]).toEqual([5, 8]);
    expect(list.description).toMatch(/Do not skip a step/);
    // An answer of that shape comes through the reader untouched.
    const answer = { subtasks: [{ title: 'Measure flour and milk', duration: 20 }, { title: 'Heat the pan', duration: 5 }, { title: 'Cook', duration: 15 }] };
    expect(readAiSubtasks(answer)).toEqual(answer.subtasks);
  });
});
