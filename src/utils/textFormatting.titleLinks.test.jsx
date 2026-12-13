import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderTitle, renderTitleWithoutTags, renderTitleWithoutWikilinks, renderTitleWithNoteLinks, TITLE_TAG_CLASS } from './textFormatting.jsx';
import { splitTitleLinks, stripMarkdownLinks, stripWikilinks, stripWikilinksAndTags } from './taskUtils.js';

// A web link in a title used to print raw: "[dayGLANCE#1840](https://…)" on
// every card. Surfaces that can show a link now show one; surfaces that
// cannot (tooltips, notifications, widgets, AI context) show its label.

const html = (node) => renderToStaticMarkup(<div>{node}</div>);
const PR = 'https://github.com/krelltunez/dayGLANCE/pull/1840';

describe('splitTitleLinks', () => {
  it('splits Markdown links and bare URLs out of the text', () => {
    expect(splitTitleLinks(`Review [dayGLANCE#1840](${PR}) then https://example.com/ ok`)).toEqual([
      { text: 'Review ' },
      { href: PR, label: 'dayGLANCE#1840' },
      { text: ' then ' },
      { href: 'https://example.com/', label: 'example.com' },
      { text: ' ok' },
    ]);
  });

  // MUTATION: widen the scheme and a title from any source becomes a live
  // script or file link.
  it('admits http(s) only', () => {
    for (const title of ['[x](javascript:alert(1))', '[x](data:text/html,hi)', '[x](file:///etc/passwd)', 'javascript:alert(1)']) {
      expect(splitTitleLinks(title).some((part) => part.href)).toBe(false);
      expect(html(renderTitle(title))).not.toContain('<a');
    }
  });
});

describe('titles without a link surface', () => {
  it('stripWikilinks reads a Markdown link as its label and keeps a bare URL', () => {
    expect(stripMarkdownLinks(`Fix [the bug](${PR}) now`)).toBe('Fix the bug now');
    expect(stripWikilinks(`[dayGLANCE#1840](${PR}) [[Notes]]`)).toBe('dayGLANCE#1840');
    expect(stripWikilinks('Read https://example.com/a')).toBe('Read https://example.com/a');
    expect(stripWikilinksAndTags(`Ship [it](${PR}) #work`)).toBe('Ship it');
  });

  it('a title with no link renders exactly as before', () => {
    expect(renderTitleWithoutTags('Plan trip [[Trip notes]] #travel')).toBe('Plan trip');
    expect(renderTitleWithoutWikilinks('Plan trip [[Trip notes]] #travel')).toBe('Plan trip #travel');
    expect(html(renderTitle('Plain #tag'))).toBe('<div>Plain <span class="text-xs italic title-tag">#tag</span></div>');
  });
});

describe('titles render their links', () => {
  it('as a new-tab link with no opener, labelled, in a card that loses no text', () => {
    const out = html(renderTitleWithoutTags(`Review [dayGLANCE#1840](${PR}) today #work`));
    expect(out).toContain(`<a href="${PR}" target="_blank" rel="noopener noreferrer" draggable="false"`);
    expect(out).toContain('>dayGLANCE#1840</a>');
    expect(out).toMatch(/Review <a /);
    expect(out).toMatch(/<\/a> today/);
    expect(out).not.toContain('#work');
    expect(out).not.toContain('](');
  });

  // MUTATION: strip tags before splitting out links and the fragment goes.
  it('keeps a URL fragment that looks like a tag', () => {
    const out = html(renderTitleWithoutTags('Read https://example.com/guide#setup #docs'));
    expect(out).toContain('href="https://example.com/guide#setup"');
    expect(out).not.toContain('#docs');
  });

  it('renderTitle keeps its tag styling around a link', () => {
    const out = html(renderTitle(`[Spec](${PR}) #work`));
    expect(out).toContain('>Spec</a>');
    expect(out).toContain('<span class="text-xs italic title-tag">#work</span>');
  });

  it('the imported-event title keeps its tags and links its URL', () => {
    const out = html(renderTitleWithoutWikilinks('Standup https://meet.example.com/abc #team'));
    expect(out).toContain('href="https://meet.example.com/abc"');
    expect(out).toContain('#team');
  });

  it('the NOW banner links both kinds and lets the web link out of the drag region', () => {
    const out = html(renderTitleWithNoteLinks(`[Spec](${PR}) and [[Trip notes]]`, () => {}));
    expect(out).toContain('>Spec</a>');
    expect(out).toMatch(/<a[^>]*-webkit-app-region:no-drag/);
    expect(out).toContain('Trip notes');
  });
});

// Chromium sizes a drag image from the dragged element's box plus every
// descendant that has a paint layer, clipped or not. A #tag hidden past a
// truncated title's "…" lies beyond the card's edge, so a tag with a layer of
// its own (opacity makes one) widened the picture of a dragged project card
// into the card beside it. Seen with a real drag in a headed browser; here
// the tag is held to a style that makes no layer.
describe("a #tag in a title makes no paint layer", () => {
  const LAYER_MAKERS = /(^|[\s:])(opacity-|relative|absolute|fixed|sticky|transform|scale-|rotate-|translate-|skew-|filter|blur|backdrop-|mix-blend-|isolate|will-change-|z-)/;

  it('in renderTitle and in renderTitleWithNoteLinks', () => {
    expect(TITLE_TAG_CLASS).not.toMatch(LAYER_MAKERS);
    for (const out of [html(renderTitle('Review pricing #obsidian')), html(renderTitleWithNoteLinks('Review pricing [[Notes]] #obsidian', () => {}))]) {
      const tag = out.match(/<span class="([^"]*)">#obsidian<\/span>/);
      expect(tag).not.toBeNull();
      expect(tag[1]).toBe(TITLE_TAG_CLASS);
    }
  });

  it('is fainter through its colour; opacity only where color-mix is missing', () => {
    const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8');
    const rules = [...css.matchAll(/\.title-tag\s*\{([^}]*)\}/g)].map((m) => m[1].trim());
    expect(rules).toHaveLength(2);
    expect(rules[0]).toBe('color: color-mix(in srgb, currentColor 75%, transparent);');
    // The second rule is the fallback, and it is inside the @supports not.
    const fallback = css.match(/@supports not \((color: color-mix\([^)]*\))\)\s*\{\s*\.title-tag\s*\{([^}]*)\}\s*\}/);
    expect(fallback?.[2].trim()).toBe('opacity: 0.75;');
    // The test is the declaration itself. An engine with color-mix that
    // refuses currentColor inside it drops the rule above; a test of two
    // named colours passed there, and the tag got neither rule.
    expect(`${fallback?.[1]};`).toBe(rules[0]);
  });
});
