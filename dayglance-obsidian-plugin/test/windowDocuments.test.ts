// windowDocuments finds the document of every open window, so the
// editor-hiding classes reach notes open in a popout window too (1.1.1). The
// classes themselves, and what styles.css does with them, stay a manual
// check in a real Obsidian.
import { describe, expect, it } from 'vitest';
import { windowDocuments, type WindowedWorkspace } from '../src/windowDocuments';

const fakeDoc = (name: string) => ({ name }) as unknown as Document;

// A leaf answers getContainer() with the window it sits in. Its view is
// deliberately absent: a leaf whose view has not loaded still has a window.
const workspaceWith = (main: Document, leafDocs: Document[]): WindowedWorkspace => ({
  containerEl: { doc: main } as unknown as HTMLElement,
  iterateAllLeaves: (cb: (leaf: never) => unknown) => {
    for (const doc of leafDocs) cb({ getContainer: () => ({ doc }) } as never);
  },
} as unknown as WindowedWorkspace);

describe('windowDocuments', () => {
  it('is the main window alone when there are no popouts', () => {
    const main = fakeDoc('main');
    expect([...windowDocuments(workspaceWith(main, [main, main]))]).toEqual([main]);
  });

  it('includes each popout window once, however many leaves it holds', () => {
    const main = fakeDoc('main');
    const popA = fakeDoc('popout A');
    const popB = fakeDoc('popout B');
    const docs = windowDocuments(workspaceWith(main, [main, popA, popA, popB]));
    expect(docs.size).toBe(3);
    expect(docs.has(main)).toBe(true);
    expect(docs.has(popA)).toBe(true);
    expect(docs.has(popB)).toBe(true);
  });

  it('includes the main window even with no leaves open', () => {
    const main = fakeDoc('main');
    expect([...windowDocuments(workspaceWith(main, []))]).toEqual([main]);
  });
});
