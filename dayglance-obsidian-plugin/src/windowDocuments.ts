// Every window's document. Obsidian can open notes in popout windows, and
// each popout is a separate document with its own <body>. Anything the
// plugin puts on a body (the editor-hiding classes, which styles.css keys
// on) has to go on every one of them, not on the global `document`, which is
// the main window's only. Kept apart from editorHiding.ts so it can be
// tested without CodeMirror.

import type { Workspace } from 'obsidian';

/** The workspace surface this needs: the main window's root, and the leaves. */
export type WindowedWorkspace = Pick<Workspace, 'containerEl' | 'iterateAllLeaves'>;

/**
 * The document of every open window: the main one and each popout (every
 * popout holds at least one leaf). A leaf's container is the window it sits
 * in, whether or not its view has loaded yet.
 */
export function windowDocuments(workspace: WindowedWorkspace): Set<Document> {
  const docs = new Set<Document>([workspace.containerEl.doc]);
  workspace.iterateAllLeaves((leaf) => { docs.add(leaf.getContainer().doc); });
  return docs;
}
