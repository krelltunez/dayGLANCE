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

const { default: AspireModal, NOTEBOOK_MIN_LINES, dropIndex } = await import('./AspireModal.jsx');

const base = { darkMode: false, borderClass: '', textSecondary: '', hoverBg: '', addWish: () => {}, editWish: () => {}, removeWish: () => {} };
const row = (id, kind, text) => ({ id, kind, text, order: 1, createdAt: '', updatedAt: '' });
const render = (extra = {}, props = {}) => {
  ctx = { ...base, ...extra };
  return renderToStaticMarkup(<AspireModal onClose={() => {}} {...props} />);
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

  it('shows how many goals answer a wish, leaving out archived goals, and offers a new one', () => {
    const html = page(render({
      wishes: [row('w1', 'wish', 'One'), row('w2', 'wish', 'Two')],
      mottos: [row('m1', 'motto', 'Motto')],
      goals: [
        { id: 'a', wishId: 'w1', status: 'active' },
        { id: 'b', wishId: 'w1', status: 'completed' },
        { id: 'c', wishId: 'w1', status: 'archived' },
      ],
    }, { onAddGoal: () => {} }), 'wish');
    expect([...html.matchAll(/data-wish-goal-count="(\d+)"/g)].map((m) => m[1])).toEqual(['2']);
    expect(html).toContain('aria-label="aspire.linkedGoals"');
    // One per written wish; the blank line has none.
    expect(html.match(/data-wish-add-goal/g)).toHaveLength(2);
  });

  it('counts only the goals this user sees, and gives a motto neither a count nor a goal button', () => {
    const html = render({
      wishes: [row('w1', 'wish', 'One')],
      mottos: [row('m1', 'motto', 'Motto')],
      goals: [{ id: 'a', wishId: 'w1', status: 'active' }, { id: 'b', wishId: 'w1', status: 'active', hidden: true }],
      isVisibleForUser: (g) => !g.hidden,
    }, { onAddGoal: () => {} });
    expect(page(html, 'wish')).toContain('data-wish-goal-count="1"');
    expect(page(html, 'motto')).not.toContain('data-wish-goal-count');
    expect(page(html, 'motto')).not.toContain('data-wish-add-goal');
  });

  it('offers the way to the fan when given one, worded for time only with JOBO on', () => {
    expect(render()).not.toContain('data-aspire-open-fan');
    const plain = render({}, { onOpenFan: () => {} });
    expect(plain).toContain('data-aspire-open-fan');
    expect(plain).toContain('aspire.openFanPlain');
    expect(render({ joboEnabled: true }, { onOpenFan: () => {} })).toContain('aspire.openFan<');
  });

  it('renders before the notebook reaches the context', () => {
    expect(() => render({ wishes: undefined, mottos: undefined })).not.toThrow();
  });
});

describe('dropIndex', () => {
  // Four lines; the third is a wish that wraps onto three ruled lines.
  const boxes = [{ top: 0, height: 36 }, { top: 36, height: 36 }, { top: 72, height: 108 }, { top: 180, height: 36 }];

  it("stays where it is until its edge passes a neighbour's middle", () => {
    expect(dropIndex(boxes, 1, 0)).toBe(1);
    expect(dropIndex(boxes, 1, -17)).toBe(1);
    expect(dropIndex(boxes, 1, -19)).toBe(0);
    expect(dropIndex(boxes, 1, 53)).toBe(1);
    expect(dropIndex(boxes, 1, 55)).toBe(2);
  });

  it("reaches the first and the last place at the page's edges", () => {
    // The drag is held to the page: the last line's top can reach the first's.
    expect(dropIndex(boxes, 3, -180)).toBe(0);
    expect(dropIndex(boxes, 0, 180)).toBe(3);
    // A tall line too, past lines shorter than itself.
    expect(dropIndex(boxes, 2, -72)).toBe(0);
    expect(dropIndex(boxes, 2, 36)).toBe(3);
  });
});
