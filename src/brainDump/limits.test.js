import { describe, expect, it } from 'vitest';
import { appleLimits, estimateTokens, limitsFor, measureInput, TEXT_FILE } from './limits.js';

describe('estimateTokens', () => {
  it('counts four characters to a token for Latin text, rounding up', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('a'.repeat(4000))).toBe(1000);
  });

  // MUTATION: count CJK at four to a token like everything else, and a
  // Japanese dump four times the model's window passes the cap.
  it('counts a CJK character as one token each', () => {
    expect(estimateTokens('日本語のテキスト')).toBe(8);
    expect(estimateTokens('会议记录')).toBe(4);
    expect(estimateTokens('한국어')).toBe(3);
    expect(estimateTokens('日本語 text')).toBe(3 + 2); // " text" is five characters
  });

  it('reads anything that is not a string as text, and nothing as empty', () => {
    expect(estimateTokens(null)).toBe(0);
    expect(estimateTokens(undefined)).toBe(0);
  });
});

describe('measureInput', () => {
  it('holds a local model to a lower cap than a hosted one', () => {
    const text = 'word '.repeat(4000); // 20,000 characters, 5,000 tokens
    expect(measureInput(text, 'openai')).toMatchObject({ tokens: 5000, max: 8000, over: false });
    expect(measureInput(text, 'ollama')).toMatchObject({ tokens: 5000, max: 3000, over: true });
  });

  it('is over only past the cap, not at it', () => {
    expect(measureInput('a'.repeat(32000), 'anthropic').over).toBe(false);
    expect(measureInput('a'.repeat(32001), 'anthropic').over).toBe(true);
    expect(measureInput('a'.repeat(16000), 'gemini').ratio).toBe(0.5);
  });

  // Stated only to Anthropic, where it covers thinking as well as the answer.
  it('leaves room in the output limit for a model that thinks before it answers', () => {
    expect(limitsFor('anthropic').maxOutputTokens).toBe(16000);
  });

  it('states the context window for Ollama only', () => {
    expect(limitsFor('ollama').numCtx).toBe(8192);
    expect(limitsFor('openai').numCtx).toBeUndefined();
    // The window has room for the input cap, the prompt and an answer.
    expect(limitsFor('ollama').maxInputTokens).toBeLessThan(limitsFor('ollama').numCtx / 2);
  });
});

// Apple's on-device model (docs/apple-intelligence.md): one small window for
// the prompt, the text and the answer together.
describe('the on-device model', () => {
  it('takes about a page at the documented window, and more on a device with a larger one', () => {
    expect(appleLimits(4096).maxInputTokens).toBe(1000);
    expect(appleLimits(8192).maxInputTokens).toBe(2600);
    expect(limitsFor('apple', 4096)).toEqual(appleLimits(4096));
  });

  // MUTATION: size the text by the window alone, and a text that "fits"
  // leaves no room for the prompt or for a single task of the answer.
  it('leaves most of the window for the prompt and the answer', () => {
    for (const size of [4096, 8192, 32768]) {
      const { maxInputTokens } = appleLimits(size);
      expect(maxInputTokens).toBeLessThan((size - 1600) / 2);
      expect(maxInputTokens).toBeGreaterThan(size / 5);
    }
  });

  it('sends a shorter list of what exists, to fit', () => {
    expect(appleLimits(4096).maxExistingProjects).toBeLessThan(limitsFor('ollama').maxExistingProjects);
    expect(appleLimits(4096).maxExistingTags).toBe(20);
    expect(appleLimits(8192).maxExistingProjects).toBeGreaterThan(appleLimits(4096).maxExistingProjects);
  });

  // The full priority rule cost Gemini Nano two tasks (docs/gemini-nano.md).
  // Apple's model found all thirteen with it, twice, so its prompt is left
  // as it was.
  it('leaves the brief priority rule to Gemini Nano alone', () => {
    expect(limitsFor('nano').priorityRule).toBe('brief');
    for (const provider of ['apple', 'openai', 'anthropic', 'gemini', 'ollama', 'custom']) expect(limitsFor(provider).priorityRule).toBeUndefined();
  });

  // Both on-device models estimate priorities whatever the prompt says, so
  // theirs are checked against the text (rated.js). A hosted model is not
  // held to a word list.
  it('has its priorities checked against the text, as Gemini Nano has, and no hosted provider', () => {
    expect(appleLimits(4096).ratedInText).toBe(true);
    expect(limitsFor('nano').ratedInText).toBe(true);
    for (const provider of ['openai', 'anthropic', 'gemini', 'ollama', 'custom']) expect(limitsFor(provider).ratedInText).toBeUndefined();
  });

  // What it did with more is in docs/apple-intelligence.md.
  it('is asked for tasks alone and for no dates, alone among the providers', () => {
    expect(appleLimits(4096)).toMatchObject({ structure: false, dates: false });
    expect(appleLimits(8192)).toMatchObject({ structure: false, dates: false });
    for (const provider of ['openai', 'anthropic', 'gemini', 'ollama', 'nano', 'custom']) {
      expect(limitsFor(provider).structure).not.toBe(false);
      expect(limitsFor(provider).dates).not.toBe(false);
    }
  });

  // Asked about a page at once, the planted last line was its whole answer
  // (parts.js). A part is far under the text's own cap, and a text costs a
  // bounded number of calls.
  it('is asked about the text in parts, alone among the providers', () => {
    for (const size of [4096, 8192]) {
      const { parts, maxInputTokens } = appleLimits(size);
      expect(parts).toEqual({ tokens: 250, max: 8 });
      expect(parts.tokens).toBeLessThan(maxInputTokens);
    }
    for (const provider of ['openai', 'anthropic', 'gemini', 'ollama', 'nano', 'custom']) expect(limitsFor(provider).parts).toBeUndefined();
  });

  it('states no output limit and no window: the system owns both', () => {
    expect(appleLimits(4096).maxOutputTokens).toBeUndefined();
    expect(appleLimits(4096).numCtx).toBeUndefined();
  });

  it('falls back to the documented window for a size that is not one', () => {
    for (const size of [undefined, null, 0, -1, NaN, 'big']) expect(appleLimits(size)).toEqual(appleLimits(4096));
    // No shell to ask in this suite: the documented window.
    expect(limitsFor('apple')).toEqual(appleLimits(4096));
    expect(measureInput('a'.repeat(4000), 'apple')).toMatchObject({ tokens: 1000, max: 1000, over: false });
    expect(measureInput('a'.repeat(4004), 'apple').over).toBe(true);
  });

  it('never goes below a floor a short note still fits', () => {
    expect(appleLimits(1200).maxInputTokens).toBe(500);
  });
});

describe('TEXT_FILE', () => {
  it('takes plain text and Markdown, and nothing else', () => {
    for (const name of ['notes.txt', 'Plan.MD', 'a.markdown']) expect(TEXT_FILE.test(name)).toBe(true);
    for (const name of ['report.pdf', 'minutes.docx', 'sheet.csv', 'txt', 'notes.txt.exe']) expect(TEXT_FILE.test(name)).toBe(false);
  });
});
