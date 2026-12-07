import { describe, it, expect } from 'vitest';
import { hasRatingWord, ratingUnits, textRates } from './rated.js';

// The note the on-device models were tried on (docs/gemini-nano.md). On the
// phone "get three quotes" came back High, the countertop Medium and the
// library books Low; only the abstract is rated in it.
const NOTE = `Sunday planning dump

Kitchen stuff. We decided on the oak cabinets last week, so that's settled.
Still need to get three quotes from contractors, ideally by Friday. Pick
the countertop material (quartz vs butcher block), order the appliances
once the measurements are confirmed, and book the electrician for the
rewiring.

Conference talk in February: I have to submit the abstract by Dec 18, this
one is urgent!! Then draft the slides, do a practice run with the team,
and book flights and a hotel. The slides will probably take a couple of
hours.

Random:
- buy printer ink
- call the dentist Tuesday at 3pm to move my appointment
- return the library books, 15 min errand
- maybe look into a standing desk at some point? not sure it's worth it`;

describe('textRates', () => {
  it('finds the one item the note calls urgent, and the one it says can wait', () => {
    expect(textRates('submit the abstract by Dec 18', NOTE)).toBe(true);
    expect(textRates('maybe look into a standing desk at some point', NOTE)).toBe(true);
  });

  // MUTATION: read the whole paragraph instead of the item's sentence, and
  // the slides are rated by the abstract's "urgent".
  it('rates nothing else: a deadline is not a rating, nor is the sentence after an urgent one', () => {
    for (const quote of [
      'get three quotes from contractors, ideally by Friday', 'Pick the countertop material', 'order the appliances',
      'book the electrician for the rewiring', 'draft the slides', 'do a practice run with the team', 'book flights and a hotel',
      'buy printer ink', 'call the dentist Tuesday at 3pm', 'return the library books, 15 min errand',
    ]) expect(textRates(quote, NOTE), quote).toBe(false);
  });

  it('reads a quote as the validation does: case, spacing, line breaks and quote marks aside', () => {
    expect(textRates('"Submit the  abstract by Dec 18, this one is URGENT"', NOTE)).toBe(true);
    expect(textRates('…submit the abstract…', NOTE)).toBe(true);
  });

  it('is beside nothing when the quote is not in the text, or is empty', () => {
    expect(textRates('order 500 lanyards, urgent', NOTE)).toBe(false);
    expect(textRates('', NOTE)).toBe(false);
    expect(textRates(undefined, NOTE)).toBe(false);
    expect(textRates('urgent', '')).toBe(false);
    // Across two list items: the model stitched it, and it sits in neither.
    expect(textRates('buy printer ink - call the dentist', NOTE)).toBe(false);
  });

  // MUTATION: drop the remark rule, and "Send the invoice. This one is
  // urgent!!" rates nothing.
  it('takes a short remark right after the item as being about it, and a long sentence as the next thing', () => {
    expect(textRates('send the invoice', 'Send the invoice to Acme. This one is urgent!! Then tidy the desk.')).toBe(true);
    expect(textRates('tidy the desk', 'Send the invoice to Acme. This one is urgent!! Then tidy the desk.')).toBe(false);
    expect(textRates('water the plants', 'Water the plants. No rush.')).toBe(true);
    expect(textRates('water the plants', 'Water the plants. The report for the board is the urgent thing this week, so start there.')).toBe(false);
  });

  it('gives each line of a list its own reading, and a list its heading', () => {
    const list = 'buy milk\ncall the bank, urgent\nfix the bike';
    expect(textRates('call the bank', list)).toBe(true);
    expect(textRates('buy milk', list)).toBe(false);
    expect(textRates('fix the bike', list)).toBe(false);
    const headed = 'Urgent:\n- renew the domain\n- pay the invoice\n\nLater:\n- sort the photos';
    expect(textRates('renew the domain', headed)).toBe(true);
    expect(textRates('pay the invoice', headed)).toBe(true);
    expect(textRates('sort the photos', headed)).toBe(false);
    // A heading that rates nothing speaks for nothing.
    expect(textRates('buy printer ink', NOTE)).toBe(false);
  });

  it('keeps a paragraph wrapped by hand in one piece, and an indented line with its item', () => {
    expect(ratingUnits(NOTE).map((u) => u.text.slice(0, 14))).toEqual([
      'sunday plannin', 'kitchen stuff.', 'conference tal', 'random:', '- buy printer ', '- call the den', '- return the l', '- maybe look i',
    ]);
    expect(ratingUnits(NOTE).filter((u) => u.lead).every((u) => u.lead === 'random:')).toBe(true);
    expect(textRates('renew the domain', '- renew the domain\n  (urgent, it lapses Friday)\n- pay the invoice')).toBe(true);
    expect(textRates('pay the invoice', '- renew the domain\n  (urgent, it lapses Friday)\n- pay the invoice')).toBe(false);
  });

  it('knows the words in the app\'s languages, with or without their accents', () => {
    const rated = [
      ['Steuererklärung abgeben', 'Steuererklärung abgeben, das ist dringend.'],
      ['envoyer le devis', 'Il faut envoyer le devis, c\'est prioritaire.'],
      ['llamar al banco', 'Llamar al banco cuanto antes.'],
      ['llamar al banco', 'Llamar al banco, es critico.'],
      // MUTATION: compare with the accents left in, and these three are lost.
      ['llamar al banco', 'Llamar al banco, es crítico.'],
      ['envoyer le devis', 'Envoyer le devis dès que possible.'],
      ['zapłacić rachunek', 'Zapłacić rachunek, to ważne.'],
      ['pagare la bolletta', 'Pagare la bolletta, è urgente!'],
      ['renovar o passaporte', 'Renovar o passaporte, sem pressa.'],
      ['zapłacić rachunek', 'Zapłacić rachunek, to pilne.'],
      ['оплатити рахунок', 'Треба оплатити рахунок, це терміново.'],
      ['請求書を送る', '請求書を送る、至急。'],
      ['发送发票', '发送发票，这个很紧急。'],
    ];
    for (const [quote, text] of rated) expect(textRates(quote, text), text).toBe(true);
    const plain = [
      ['Steuererklärung abgeben', 'Steuererklärung abgeben bis Freitag.'],
      ['llamar al banco', 'Llamar al banco el martes.'],
      ['請求書を送る', '請求書を送る、金曜日まで。'],
    ];
    for (const [quote, text] of plain) expect(textRates(quote, text), text).toBe(false);
  });

  it('matches a word from its start, not inside another', () => {
    expect(hasRatingWord('urgently')).toBe(true);
    expect(hasRatingWord('top priority')).toBe(true);
    expect(hasRatingWord('the insurgents')).toBe(false);
    expect(hasRatingWord('by Friday')).toBe(false);
    expect(hasRatingWord('')).toBe(false);
  });
});
