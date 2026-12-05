import { describe, expect, it } from 'vitest';
import { estimateTokens, limitsFor, measureInput, TEXT_FILE } from './limits.js';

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

describe('TEXT_FILE', () => {
  it('takes plain text and Markdown, and nothing else', () => {
    for (const name of ['notes.txt', 'Plan.MD', 'a.markdown']) expect(TEXT_FILE.test(name)).toBe(true);
    for (const name of ['report.pdf', 'minutes.docx', 'sheet.csv', 'txt', 'notes.txt.exe']) expect(TEXT_FILE.test(name)).toBe(false);
  });
});
