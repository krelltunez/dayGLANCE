// Shared by the note renderer and the main window's external launch boundary.
// Match the raw authority exactly to exclude credentials, ports and other actions.
export function isNoteAppUri(uri: string): boolean {
  if (/^trilium:\/\/notes\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(uri)) return true;
  if (!/^obsidian:\/\/open\?[^#\s\\<>"\x00-\x1f\x7f]+$/.test(uri)) return false;

  const seen = new Set<string>();
  for (const pair of uri.slice('obsidian://open?'.length).split('&')) {
    const index = pair.indexOf('=');
    const key = pair.slice(0, index);
    if (index < 1 || (key !== 'vault' && key !== 'file') || seen.has(key)) return false;
    seen.add(key);
    try {
      const value = decodeURIComponent(pair.slice(index + 1).replace(/\+/g, ' '));
      if (!value.trim() || /[\x00-\x1f\x7f]/.test(value)) return false;
    } catch {
      return false;
    }
  }
  return seen.has('file');
}
