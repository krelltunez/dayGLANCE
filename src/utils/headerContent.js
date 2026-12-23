// What the desktop header's rotating slot shows (the "daily content" box
// beside the weather): a dad joke, a fact, a quote, this day in history, and,
// with Aspire on, one of the user's own mottos (#1686).
//
// A motto leads the cycle, so it is what the slot opens on, and each pass of
// the cycle shows the next motto, so every one comes round. `rotation` is a
// counter that only goes up (useAppInit, every 15 minutes).

export const MOTTO_ICON = '🧭';

/**
 * @param {object} args
 * @param {object|null} [args.dailyContent]  { dadJoke, funFact, quote: {text, author}, history: {year, text} }; null with Daily Content off
 * @param {Array<{id: string, text: string}>} [args.mottos]  the notebook's mottos, in order; [] with Aspire off
 * @param {number} [args.rotation]
 * @returns {{ key: string, icon: string, label?: string, labelKey?: string, content: string } | null}
 */
export function headerContentItem({ dailyContent, mottos = [], rotation = 0 }) {
  const daily = dailyContent || {};
  const written = mottos.filter((m) => m && typeof m.text === 'string' && m.text.trim());
  const items = [
    { key: 'dadJoke', icon: '😄', label: 'Dad Joke', content: daily.dadJoke },
    { key: 'funFact', icon: '💡', label: 'Fun Fact', content: daily.funFact },
    { key: 'quote', icon: '💬', label: 'Quote', content: daily.quote ? `"${daily.quote.text}" — ${daily.quote.author}` : null },
    { key: 'history', icon: '📜', label: 'This Day in History', content: daily.history ? `${daily.history.year}: ${daily.history.text}` : null },
  ].filter((item) => item.content);
  if (written.length > 0) items.unshift({ key: 'motto', icon: MOTTO_ICON, labelKey: 'aspire.yourMotto', content: '' });
  if (items.length === 0) return null;

  const turn = Math.max(0, Math.floor(Number(rotation) || 0));
  const item = items[turn % items.length];
  if (item.key !== 'motto') return item;
  const motto = written[Math.floor(turn / items.length) % written.length];
  return { ...item, id: motto.id, content: motto.text };
}
