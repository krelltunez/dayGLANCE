import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, opts) => (opts?.n ? `${key}:${opts.n}` : key) }),
}));

// The theme comes from the planner context, the notebook from the features
// context (where App puts useWishes): one object stands for both here, and
// the layout test opens the real app, where they are two.
let ctx;
vi.mock('../context/DayPlannerContext.jsx', () => ({ useDayPlannerCtx: () => ctx }));
vi.mock('../context/FeaturesContext.jsx', () => ({ useFeaturesCtx: () => ctx }));

const { default: AspireModal, NOTEBOOK_MIN_LINES } = await import('./AspireModal.jsx');

const base = { darkMode: false, borderClass: '', textSecondary: '', hoverBg: '', addWish: () => {}, editWish: () => {}, removeWish: () => {} };
const row = (id, kind, text) => ({ id, kind, text, order: 1, createdAt: '', updatedAt: '' });
const render = (extra = {}) => {
  ctx = { ...base, ...extra };
  return renderToStaticMarkup(<AspireModal onClose={() => {}} />);
};
const page = (html, kind) => html.slice(html.indexOf(`data-notebook-page="${kind}"`)).split('</section>')[0];
const lines = (html) => [...html.matchAll(/data-notebook-line="([^"]+)"/g)].map((m) => m[1]);

describe('AspireModal notebook', () => {
  it('draws each wish and motto on its own page, each followed by one blank line to write on', () => {
    const html = render({
      wishes: [row('w1', 'wish', 'Become a published author'), row('w2', 'wish', 'Hike with my kids at 60')],
      mottos: [row('m1', 'motto', 'Place the next stone well')],
    });
    expect(lines(page(html, 'wish'))).toEqual(['w1', 'w2', 'new']);
    expect(lines(page(html, 'motto'))).toEqual(['m1', 'new']);
    expect(page(html, 'wish')).toContain('Become a published author');
    expect(page(html, 'motto')).toContain('Place the next stone well');
    expect(page(html, 'wish')).not.toContain('Place the next stone well');
  });

  it('opens as blank paper with a line to write on, not as an empty state', () => {
    const html = render({ wishes: [], mottos: [] });
    expect(lines(page(html, 'wish'))).toEqual(['new']);
    expect(lines(page(html, 'motto'))).toEqual(['new']);
    expect(html).toContain('aspire.wishPlaceholder');
    expect(html).toContain('aspire.mottoPlaceholder');
    // The rest of the minimum is ruled, unwritten paper.
    expect(html).toContain(`height:${(NOTEBOOK_MIN_LINES - 1) * 36}px`);
  });

  it('names every line and its remove button, and gives the blank line no remove button', () => {
    const html = page(render({ wishes: [row('w1', 'wish', 'One')], mottos: [] }), 'wish');
    expect(html).toContain('aria-label="aspire.wishLabel:1"');
    expect(html).toContain('aria-label="aspire.newWish"');
    expect(html.match(/aria-label="aspire.removeLine"/g)).toHaveLength(1);
  });

  it('renders before the notebook reaches the context', () => {
    expect(() => render({ wishes: undefined, mottos: undefined })).not.toThrow();
  });
});
