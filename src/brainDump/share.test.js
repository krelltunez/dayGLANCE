import { describe, expect, it } from 'vitest';
import { ANDROID_SHARE_TITLE_CHARS, isDumpSizedShare, planSharedText, SHARE_LONG_CHARS } from './share.js';

const long = 'word '.repeat(80).trim(); // 399 characters, one line

describe('isDumpSizedShare', () => {
  it('is false for what the Add-task form is right for: a line, a link, a title and its link', () => {
    for (const text of [
      'Buy printer ink',
      'https://example.org/a/very/long/path?with=query&and=more'.padEnd(600, 'x'),
      'Kitchen ideas https://example.org/k',
      'Headline of the article\n\nhttps://example.org/news/1',
      '"a sentence selected on a page"\n https://example.org/p#:~:text=a%20sentence',
      '',
      '   ',
      null,
    ]) expect(isDumpSizedShare(text), JSON.stringify(text)).toBe(false);
  });

  it('is true for several lines of text', () => {
    expect(isDumpSizedShare('Milk\nEggs\nBread')).toBe(true);
    expect(isDumpSizedShare('Get three quotes by Friday.\n\nBook the electrician.')).toBe(true);
  });

  it('does not count blank lines as lines', () => {
    expect(isDumpSizedShare('\n\nBuy printer ink\n\n')).toBe(false);
  });

  it('is true for one line too long to be a title, and not for one at the limit', () => {
    expect(isDumpSizedShare('a'.repeat(SHARE_LONG_CHARS + 1))).toBe(true);
    expect(isDumpSizedShare('a'.repeat(SHARE_LONG_CHARS))).toBe(false);
  });

  // MUTATION: judge the whole text, and every page shared from a browser
  // with a long address opens the brain dump dialog on a title and a URL.
  it('judges a link share by the words before the link, however long the link', () => {
    expect(isDumpSizedShare(`Kitchen ideas https://example.org/${'x'.repeat(400)}`)).toBe(false);
    expect(isDumpSizedShare(`${long} https://example.org/k`)).toBe(true);
    expect(isDumpSizedShare('Minutes\n- call Dana\n- send the contract\nhttps://example.org/doc')).toBe(true);
  });
});

describe('planSharedText', () => {
  // MUTATION: route by size alone, and with the feature off a long share
  // opens a dialog that is not there: the share is dropped.
  it('opens the form for everything while brain dump is off', () => {
    expect(planSharedText('Milk\nEggs\nBread', { brainDump: false })).toEqual({ surface: 'task', text: 'Milk\nEggs\nBread' });
    expect(planSharedText(long, {})).toEqual({ surface: 'task', text: long });
    expect(planSharedText(long)).toEqual({ surface: 'task', text: long });
  });

  it('opens brain dump for a long share when it is on, with the whole text', () => {
    const notes = `  Minutes\n${'- call Dana about the venue\n'.repeat(60)}`;
    expect(planSharedText(notes, { brainDump: true, taskLimit: ANDROID_SHARE_TITLE_CHARS }))
      .toEqual({ surface: 'brainDump', text: notes.trim() });
  });

  it('still opens the form for a link or a line when brain dump is on', () => {
    expect(planSharedText('Buy printer ink', { brainDump: true })).toEqual({ surface: 'task', text: 'Buy printer ink' });
    expect(planSharedText('Kitchen ideas https://example.org/k', { brainDump: true }).surface).toBe('task');
  });

  // The Android shell used to make this cut; it is made here now, and only
  // for the form. MUTATION: drop it, and a long share with brain dump off
  // becomes a task with a title of any length.
  it("cuts the form's text to the limit it is given, and not otherwise", () => {
    const plan = planSharedText(long, { brainDump: false, taskLimit: 100 });
    expect(plan).toEqual({ surface: 'task', text: long.slice(0, 100) });
    expect(planSharedText(long, { brainDump: false }).text).toBe(long);
    expect(ANDROID_SHARE_TITLE_CHARS).toBe(500);
  });

  it('reads anything that is not a string as no text', () => {
    expect(planSharedText(undefined, { brainDump: true })).toEqual({ surface: 'task', text: '' });
  });
});
