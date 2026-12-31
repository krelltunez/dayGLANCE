import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderFormattedText } from './textFormatting.jsx';
import { PEEK_TASK_EVENT, taskLink } from './followUp.js';

// A follow-up's note links back to the task it grew from
// (utils/followUp.js). In a note the link shows the task, inside the app,
// rather than leaving the page.

const html = (text) => renderToStaticMarkup(<div>{renderFormattedText(text)}</div>);

// The rendered link's element, found in the tree renderFormattedText returns.
const linkElement = (text) => {
  const walk = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const child of node) { const hit = walk(child); if (hit) return hit; } return null; }
    if (node.type === 'a') return node;
    return walk(node.props?.children);
  };
  return walk(renderFormattedText(text));
};

afterEach(() => { vi.unstubAllGlobals(); });

describe('task links in notes', () => {
  it('draws a link to the task, labelled, its id kept whole', () => {
    const out = html(`Follows up on ${taskLink({ id: 'a b', title: 'Call Robin' })}, done Sun, Oct 4.`);
    expect(out).toContain('<a href="dayglance://task?id=a%20b" data-task-link="a b"');
    expect(out).toContain('>Call Robin</a>, done Sun, Oct 4.');
  });

  it('a click asks the app to show the task and goes nowhere', () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    linkElement(taskLink({ id: 42, title: 'Old' })).props.onClick(event);
    expect(event.preventDefault).toHaveBeenCalled();
    // The note's own click (open its editor) does not also fire.
    expect(event.stopPropagation).toHaveBeenCalled();
    const sent = dispatchEvent.mock.calls[0][0];
    expect(sent.type).toBe(PEEK_TASK_EVENT);
    expect(sent.detail).toEqual({ id: '42' });
  });

  it('works inside a bullet and next to formatting', () => {
    const out = html(`- **Then** ${taskLink({ id: 1, title: 'One' })}`);
    expect(out).toContain('<strong>Then</strong>');
    expect(out).toContain('data-task-link="1"');
  });

  it('leaves other Markdown links and a broken id as typed', () => {
    const out = html('[site](https://example.com) and [bad](dayglance://task?id=%E0%A4%A)');
    expect(out).not.toContain('data-task-link');
    expect(out).toContain('[bad](dayglance://task?id=%E0%A4%A)');
    // A web address still links as before.
    expect(out).toContain('href="https://example.com');
  });
});

describe('note app links', () => {
  it.each([
    'trilium://notes/AbCdEf123456',
    'trilium://notes/root/parent_1/child-2/AbCdEf123456',
    'obsidian://open?vault=Demo&file=My%20Note',
    'obsidian://open?vault=Demo&file=Plan%20(2024)',
    'obsidian://open?vault=Demo&file=A%20(b%20(c))',
    'obsidian://open?vault=Demo&file=(a%20(b)%20(c%20(d)))%20e',
  ])(
    'opens Markdown and bare links without editing for %s', (uri) => {
      for (const text of [`[Note](${uri})`, `See ${uri}.`, `(see ${uri})`]) {
        const { props } = linkElement(text);
        expect(props.href).toBe(uri);
        expect(props.children).toBe(text.startsWith('[') ? 'Note' : uri);
        expect(props.target).toBe('_blank');
        const stopPropagation = vi.fn();
        props.onClick({ stopPropagation });
        expect(stopPropagation).toHaveBeenCalledOnce();
      }
      expect(html(`(see ${uri})`)).toContain('</a>)');
      expect(html(`See ${uri}.`)).toContain('</a>.');
      expect(linkElement('`' + uri + '`')).toBeNull();
    },
  );

  it('leaves a name cut at an unclosed parenthesis as text, never a link to another note', () => {
    for (const name of ['Plan%20(2024', 'A%20(b%20(c)', 'A%20((((e))))']) {
      const text = `See obsidian://open?file=${name} today`;
      expect(linkElement(text)).toBeNull();
      expect(html(text)).toContain(`${name} today`);
    }
    // One complete before it, and prose in parentheses after a space, are not that.
    expect(linkElement('obsidian://open?file=A (see below)').props.href).toBe('obsidian://open?file=A');
  });

  it('reads a long run of parentheses at once', () => {
    const from = performance.now();
    for (const run of ['(', '(a', '(a)', '((a)', '(((a)))']) html(`obsidian://open?file=${run.repeat(20000)}`);
    expect(performance.now() - from).toBeLessThan(1500);
  });

  it.each([
    'trilium://notes/', 'trilium://notes/../id', 'trilium://other/id',
    'trilium://notes/root/../id', 'trilium://notes/root//id',
    'trilium://notes/root/id/', 'trilium://notes/root/./id',
    'trilium://notes/root/%2e%2e/id',
    'obsidian://new?file=Note', 'obsidian://open@other?file=Note',
    'obsidian://open?vault=Demo', 'obsidian://open?file=%20',
    'obsidian://open?file=A&file=B', 'obsidian://open?file=A&path=B',
    'obsidian://open?file=%0A', 'obsidian://open?file=%ZZ', 'javascript:alert(1)',
  ])('leaves unsupported destinations as text for %s', (uri) => {
    expect(linkElement(uri)).toBeNull();
    expect(linkElement(`[Note](${uri})`)).toBeNull();
  });
});
