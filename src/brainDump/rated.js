// Brain dump: does the text itself rate an item? (docs/brain-dump-spec.md,
// "Validation".) Pure.
//
// The prompt says a priority is 0 unless the text rates THAT item. A small
// on-device model estimates one all the same: over five runs of one note on
// a phone, through three wordings of that rule, "get three quotes, ideally
// by Friday" came back High and "return the library books" Low
// (docs/gemini-nano.md). Wording did not stop it, so for those providers the
// app checks (limits.js, `ratedInText`): a priority stands only where the
// words beside the item's quote rate it.
//
// It is a gate, not a reading. Which level the words mean is still the
// model's answer; this only says whether there is anything to read a level
// from. So a miss costs a priority the user sets in the review, and a false
// find lets through a level the model would have given anyway.

const fold = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
// Compared without accents, so "critico" is found for "crítico". Applied to
// the text and to the words alike.
const bare = (s) => s.normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC');
const QUOTE_TRIM = /^[\s"'“”‘’«»„‹›.…]+|[\s"'“”‘’«»„‹›.…]+$/g;

// Words that rate a thing: urgent, important, or able to wait. Stems, matched
// from the start of a word, for the app's twelve languages; a text in another
// language rates nothing here. Phrases are matched as they stand.
const WORDS = [
  // English
  'urgen', 'asap', 'as soon as possible', 'critical', 'crucial', 'importan', 'priori', 'immediately', 'right away',
  'can wait', 'no rush', 'no hurry', 'whenever', 'someday', 'some day', 'eventually', 'at some point', 'get a chance', 'if there\'s time',
  // German
  'dring', 'eilig', 'eilt', 'wichtig', 'kritisch', 'sofort', 'umgehend', 'so schnell wie moglich', 'baldmoglichst',
  'hat zeit', 'kann warten', 'keine eile', 'irgendwann', 'bei gelegenheit',
  // French
  'critiq', 'immediat', 'des que possible', 'au plus vite', 'peut attendre', 'pas presse', 'rien ne presse', 'un jour', 'a l\'occasion',
  // Spanish, Italian, Portuguese
  'critic', 'inmediat', 'cuanto antes', 'lo antes posible', 'puede esperar', 'sin prisa', 'algun dia', 'en algun momento',
  'subito', 'il prima possibile', 'al piu presto', 'puo aspettare', 'senza fretta', 'prima o poi',
  'imediat', 'o quanto antes', 'logo que possivel', 'pode esperar', 'sem pressa', 'algum dia', 'quando der',
  // Polish
  'piln', 'wazn', 'krytyczn', 'kluczow', 'prioryt', 'natychmiast', 'jak najszybciej', 'moze poczekac', 'bez pospiechu', 'kiedys', 'przy okazji',
  // Ukrainian
  'термінов', 'нагальн', 'важлив', 'критичн', 'пріоритет', 'негайно', 'якнайшвидше', 'якомога швидше', 'може почекати', 'колись', 'при нагоді',
].map((w) => bare(fold(w)));
// No spaces between words in these scripts: matched anywhere.
const CJK_WORDS = [
  '至急', '緊急', '急ぎ', '重要', '大事', '優先', 'すぐに', '早急', '急がない', '後回し', 'いつか', 'そのうち',
  '紧急', '尽快', '儘快', '盡快', '关键', '關鍵', '优先', '马上', '馬上', '立刻', '不急', '可以等', '有空', '改天',
].map((w) => bare(fold(w)));

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RATES = new RegExp(`(?<![\\p{L}\\p{N}])(?:${WORDS.map(escape).join('|')})|${CJK_WORDS.map(escape).join('|')}`, 'u');

/** Does this stretch of text hold a word that rates something? */
export const hasRatingWord = (s) => RATES.test(bare(fold(s)));

const LIST_ITEM = /^\s*(?:[-*•+–—]|\d+[.)]|\[[ xX]?\])\s+/;
// A line this long that the next line follows is a paragraph wrapped by
// hand; a shorter one is a line of its own.
const WRAPPED = 50;
// A sentence this short after an item's own is a remark on it ("This one is
// urgent!!", "No rush."), not the next thing to do.
const REMARK = 40;
const REMARK_CJK = 14;
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/;

/**
 * The text as the stretches an item can be read in: a paragraph, or one item
 * of a list. `lead` is the line that heads a list ("Urgent:"), which speaks
 * for every item under it.
 * @returns {{ text: string, lead: string }[]} folded, accents removed
 */
export function ratingUnits(text) {
  const units = [];
  for (const block of String(text ?? '').replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/)) {
    let current = null;
    let last = '';
    let lead = '';
    const close = () => {
      if (!current) return;
      const folded = bare(fold(current.text));
      if (folded) units.push({ text: folded, lead: current.item ? lead : '' });
      if (!current.item) lead = /[:：]$/.test(folded) ? folded : '';
      current = null;
    };
    for (const line of block.split('\n')) {
      if (!line.trim()) continue;
      const item = LIST_ITEM.test(line);
      if (current && !item && last.trim().length >= WRAPPED) {
        current.text += `\n${line}`;
      } else if (current && !item && current.item && /^\s+\S/.test(line)) {
        // An indented line under a list item is the rest of that item.
        current.text += `\n${line}`;
      } else {
        close();
        current = { text: line, item };
      }
      last = line;
    }
    close();
  }
  return units;
}

// [start, end) of each sentence in a folded stretch.
function sentences(s) {
  const out = [];
  let start = 0;
  for (const m of s.matchAll(/[.!?]+(?=\s|$)|[。！？]+/gu)) {
    const end = m.index + m[0].length;
    if (end > start) out.push([start, end]);
    start = end;
  }
  if (start < s.length) out.push([start, s.length]);
  return out;
}

/**
 * Do the words beside `quote` in `text` rate it? Beside means: the sentence
 * or sentences the quote is in, a short remark right after them, and the
 * line that heads the list the quote is an item of. A quote that is not in
 * the text, or that runs across two paragraphs or two list items, is beside
 * nothing.
 */
export function textRates(quote, text) {
  const q = bare(fold(String(quote ?? '').replace(QUOTE_TRIM, '')));
  if (!q) return false;
  for (const unit of ratingUnits(text)) {
    const spans = sentences(unit.text);
    for (let at = unit.text.indexOf(q); at !== -1; at = unit.text.indexOf(q, at + 1)) {
      if (unit.lead && RATES.test(unit.lead)) return true;
      const first = spans.findIndex(([, end]) => end > at);
      let lastIdx = spans.findIndex(([, end]) => end >= at + q.length);
      if (first === -1) continue;
      if (lastIdx === -1) lastIdx = spans.length - 1;
      const next = spans[lastIdx + 1];
      if (next) {
        const remark = unit.text.slice(next[0], next[1]).trim();
        if (remark.length <= (CJK.test(remark) ? REMARK_CJK : REMARK)) lastIdx += 1;
      }
      if (RATES.test(unit.text.slice(spans[first][0], spans[lastIdx][1]))) return true;
    }
  }
  return false;
}
