import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A note link in a task's notes (#2676) is drawn by the page and opened by the
// iOS shell, whose web view drops a scheme it does not know: the link would
// look clickable and do nothing. No Swift test target covers the app itself,
// so its source is held here.
const swift = readFileSync(new URL('../dayglance-ios/DayGlance/WebView/WebView.swift', import.meta.url), 'utf8');

describe('note-app links on iOS', () => {
  it('knows only the links that open a note', () => {
    expect(swift).toContain('case "obsidian": return url.host == "open"');
    expect(swift).toContain('case "trilium": return url.host == "notes"');
  });

  it('hands a tapped one to the system, before the navigation is allowed', () => {
    const policy = swift.slice(swift.indexOf('decidePolicyFor navigationAction'));
    const handled = policy.match(/if navigationAction\.navigationType == \.linkActivated, Self\.isNoteAppLink\(url\) \{\s*decisionHandler\(\.cancel\)\s*openExternally\(url\)\s*return\s*\}/);
    expect(handled).not.toBeNull();
    expect(handled.index).toBeLessThan(policy.lastIndexOf('decisionHandler(.allow)'));
  });
});
