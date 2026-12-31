import { isNoteAppUri } from '../../electron/noteAppUri.ts';
import React from 'react';
import { BookOpen, CheckSquare, ExternalLink, FileSymlink, FileText, Phone } from 'lucide-react';
import { isOnlyPhoneNumber, phoneTelUrl, canDialHere } from './phoneNumber.js';
import { splitTitleNoteLinks, splitTitleLinks, stripTags, stripWikilinks, stripWikilinksAndTags } from './taskUtils.js';
import { PEEK_TASK_EVENT, findTaskLinks } from './followUp.js';
import { asSearchQuery, matchRanges } from './searchQuery.js';

// URL detection regex for notes
export const URL_REGEX = /https?:\/\/[^\s<>"{}|\\^`[\]]+/g;

// Check if entire text is just a URL (with optional whitespace)
export const isOnlyUrl = (text) => {
  if (!text) return false;
  const trimmed = text.trim();
  const match = trimmed.match(URL_REGEX);
  return match && match.length === 1 && match[0] === trimmed;
};

// A link to another task (utils/followUp.js) asks the app to show it, rather
// than leaving the page: the app is already where the task lives.
const peekTask = (e, id) => {
  e.preventDefault();
  e.stopPropagation();
  window.dispatchEvent(new CustomEvent(PEEK_TASK_EVENT, { detail: { id } }));
};

// Render formatted text with URLs, **bold**, *italic*, __underline__, and
// [links](dayglance://task?id=…) to other tasks
// A Markdown table's row: its cells, trimmed. The outer pipes are optional,
// and \| is a pipe inside a cell.
const splitTableRow = (line) => {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
};
const TABLE_DELIMITER_CELL = /^:?-+:?$/;

/**
 * The Markdown table starting at `lines[i]`, if one does (#2247): a header
 * row holding a pipe, then a delimiter row of dashes (`---`, `:--`, `:-:`,
 * `--:` for left, center, right) with as many cells, then the body rows that
 * follow, up to a line with no pipe. A body row is padded or cut to the
 * header's width. Null when `lines[i]` does not start a table.
 *
 * @returns {{ header: string[], align: Array<'left'|'center'|'right'|null>, rows: string[][], next: number } | null}
 */
export const markdownTableAt = (lines, i) => {
  const head = lines[i];
  const delimiter = lines[i + 1];
  if (!head || !head.includes('|') || !delimiter || !/^[\s|:-]+$/.test(delimiter) || !delimiter.includes('-')) return null;
  const header = splitTableRow(head);
  const marks = splitTableRow(delimiter);
  if (marks.length !== header.length || !marks.every((c) => TABLE_DELIMITER_CELL.test(c))) return null;
  const align = marks.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
  const rows = [];
  let next = i + 2;
  while (next < lines.length && lines[next].includes('|') && lines[next].trim()) {
    const cells = splitTableRow(lines[next]).slice(0, header.length);
    while (cells.length < header.length) cells.push('');
    rows.push(cells);
    next += 1;
  }
  return { header, align, rows, next };
};

// encodeURIComponent leaves parentheses in note names. Consume paired ones,
// up to three deep, without swallowing the closing delimiter of Markdown or
// surrounding prose.
const NOTE_URI_CHAR = String.raw`[^\s<>"()[\]]`;
const inParens = (inner) => String.raw`\((?:${NOTE_URI_CHAR}|${inner})*\)`;
const noteUriPattern = String.raw`(?:trilium|obsidian):\/\/(?:${NOTE_URI_CHAR}|${inParens(inParens(String.raw`\(${NOTE_URI_CHAR}*\)`))})+`;
const inlinePattern = /(`([^`]+)`)|\[([^\]\n]+)\]\(dayglance:\/\/task\?id=([^)\s]+)\)|\*\*(.+?)\*\*|\*(.+?)\*|__(.+?)__|~~(.+?)~~|(https?:\/\/[^\s<>"{}|\\^`[\]]+)/.source
  + String.raw`|\[([^\]\n]+)\]\((${noteUriPattern})\)|\b(${noteUriPattern})`;

export const renderFormattedText = (text) => {
  if (!text) return null;

  let gk = 0; // global key counter

  // Inline formatting: `code`, **bold**, *italic*, __underline__,
  // ~~strikethrough~~, URLs
  const renderInline = (str) => {
    if (!str) return null;
    const parts = [];
    let last = 0;
    const re = new RegExp(inlinePattern, 'g');
    let m;
    while ((m = re.exec(str)) !== null) {
      if (m.index > last) parts.push(str.slice(last, m.index));
      if (m[1]) {
        // `inline code`
        parts.push(<code key={gk++} className="px-1 py-0.5 rounded text-[0.85em] font-mono" style={{ background: 'rgba(128,128,128,0.18)' }}>{m[2]}</code>);
      } else if (m[3]) {
        let id = null;
        try { id = decodeURIComponent(m[4]); } catch { /* shown as typed */ }
        parts.push(id === null ? m[0] : (
          <a key={gk++} href={`dayglance://task?id=${m[4]}`} data-task-link={id}
            className="text-blue-400 hover:text-blue-300 underline"
            onClick={(e) => peekTask(e, id)}
          >{m[3]}</a>
        ));
      } else if (m[5]) {
        parts.push(<strong key={gk++}>{m[5]}</strong>);
      } else if (m[6]) {
        parts.push(<em key={gk++}>{m[6]}</em>);
      } else if (m[7]) {
        parts.push(<span key={gk++} className="underline">{m[7]}</span>);
      } else if (m[8]) {
        parts.push(<s key={gk++}>{m[8]}</s>);
      } else {
        const href = m[9] || m[11] || m[12]?.replace(/[.,;!?]+$/, '');
        // Stopped at a parenthesis that never closes, a bare link names only the
        // start of the note's name, and would open another note.
        const cutShort = Boolean(m[12]) && str[re.lastIndex] === '(';
        const valid = Boolean(m[9]) || (!cutShort && isNoteAppUri(href));
        parts.push(!valid ? m[0] : (
          <a key={gk++} href={href} target="_blank" rel="noopener noreferrer"
            className="text-blue-400 hover:text-blue-300 underline break-all"
            onClick={(e) => e.stopPropagation()}
          >{m[10] || href}</a>
        ));
        if (valid && m[12] && m[12] !== href) parts.push(m[12].slice(href.length));
      }
      last = m.index + m[0].length;
    }
    if (last < str.length) parts.push(str.slice(last));
    return parts;
  };

  const out = [];

  // Split fenced code blocks from regular text
  const cbRe = /```(?:\w*)\n?([\s\S]*?)```/g;
  let cbLast = 0;
  const segments = [];
  let cbm;
  while ((cbm = cbRe.exec(text)) !== null) {
    if (cbm.index > cbLast) segments.push({ type: 't', c: text.slice(cbLast, cbm.index) });
    segments.push({ type: 'cb', c: cbm[1] });
    cbLast = cbm.index + cbm[0].length;
  }
  if (cbLast < text.length) segments.push({ type: 't', c: text.slice(cbLast) });

  for (const seg of segments) {
    if (seg.type === 'cb') {
      out.push(
        <pre key={gk++} className="rounded px-2.5 py-2 text-xs font-mono overflow-x-auto my-1" style={{ background: 'rgba(128,128,128,0.18)' }}>
          <code>{seg.c}</code>
        </pre>
      );
      continue;
    }

    const lines = seg.c.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];

      // Table (#2247): several lines, drawn as one, scrolling sideways when wide.
      const table = markdownTableAt(lines, li);
      if (table) {
        const cellStyle = (i) => ({ borderColor: 'rgba(128,128,128,0.35)', textAlign: table.align[i] || 'left' });
        out.push(
          <div key={gk++} data-note-table className="overflow-x-auto my-1">
            <table className="text-sm border-collapse whitespace-normal">
              <thead>
                <tr style={{ background: 'rgba(128,128,128,0.12)' }}>
                  {table.header.map((cell, i) => (
                    <th key={i} className="border px-2 py-1 font-semibold" style={cellStyle(i)}>{renderInline(cell)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, i) => (
                      <td key={i} className="border px-2 py-1 align-top" style={cellStyle(i)}>{renderInline(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        li = table.next - 1;
        continue;
      }

      // Header: # through ######
      const hm = line.match(/^(#{1,6})\s+(.+)$/);
      if (hm) {
        const lvl = hm[1].length;
        const cls = lvl === 1 ? 'text-lg font-bold' : lvl === 2 ? 'text-base font-semibold' : lvl === 3 ? 'font-semibold' : 'font-medium opacity-80';
        out.push(<div key={gk++} className={`${cls} mt-1.5 mb-0.5`}>{renderInline(hm[2])}</div>);
        continue;
      }

      // Checkbox: - [ ] or - [x]
      const ckm = line.match(/^\s*- \[([ xX])\]\s+(.+)$/);
      if (ckm) {
        const checked = ckm[1] !== ' ';
        out.push(
          <div key={gk++} className="flex items-start gap-1.5 py-px">
            <span className={`inline-flex items-center justify-center w-3.5 h-3.5 mt-[3px] rounded-sm border flex-shrink-0 text-[10px] leading-none ${checked ? 'bg-purple-500/30 border-purple-400' : 'border-current opacity-40'}`}>
              {checked && '✓'}
            </span>
            <span className={checked ? 'line-through opacity-60' : ''}>{renderInline(ckm[2])}</span>
          </div>
        );
        continue;
      }

      // Bullet: - or * followed by space and text
      const bm = line.match(/^\s*[-*]\s+(.+)$/);
      if (bm) {
        out.push(
          <div key={gk++} className="flex items-start gap-1.5 py-px">
            <span className="mt-[7px] w-1 h-1 rounded-full bg-current opacity-40 flex-shrink-0" />
            <span>{renderInline(bm[1])}</span>
          </div>
        );
        continue;
      }

      // Blank line
      if (!line.trim()) {
        out.push(<div key={gk++} className="h-1.5" />);
        continue;
      }

      // Regular text line
      out.push(<div key={gk++}>{renderInline(line)}</div>);
    }
  }

  return out;
};

// Check if task has any notes or subtasks
export const hasNotesOrSubtasks = (task) => {
  return (task.notes && task.notes.trim()) || (task.eventNote && task.eventNote.trim()) || (task.subtasks && task.subtasks.length > 0);
};

// Check if task's note is JUST a phone number, on a platform that can dial
// (the capability gate keeps this false on desktop, where the note keeps the
// plain notes behavior). The phone twin of the URL-only affordance.
export const isPhoneOnlyTask = (task) => {
  if (task.subtasks && task.subtasks.length > 0) return false;
  return canDialHere() && isOnlyPhoneNumber(task.notes);
};

// The one link to another task (utils/followUp.js) that is the whole of
// `text`, as `{ label, id }`, else null. A link with words around it, or two
// links, is an ordinary note.
export const onlyTaskLink = (text) => {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) return null;
  const links = findTaskLinks(trimmed);
  if (links.length !== 1 || links[0].length !== trimmed.length) return null;
  return { label: links[0].label, id: links[0].id };
};

// Check if task's note is JUST a link to another task: the button shows that
// task in the peek rather than the notes, the in-app twin of the URL-only
// affordance.
export const isTaskLinkOnlyTask = (task) => {
  if (task.subtasks && task.subtasks.length > 0) return false;
  return onlyTaskLink(task.notes) !== null;
};

// Check if task has only an actionable note (no subtasks, note is a single
// URL, a single link to another task, or a single phone number where dialing
// is possible). Callers that need to tell the kinds apart use noteIconFor.
export const isLinkOnlyTask = (task) => {
  if (task.subtasks && task.subtasks.length > 0) return false;
  return isOnlyUrl(task.notes) || onlyTaskLink(task.notes) !== null || isPhoneOnlyTask(task);
};

// Get the actionable URL from a link-only task: the raw URL for web links
// (unchanged behavior), a tel: URI for dialable phone-number notes. A link to
// another task has none: it opens in the app (openNoteAction), never as a URL.
export const getLinkUrl = (task) => {
  const trimmed = task.notes?.trim();
  if (!trimmed) return null;
  if (onlyTaskLink(trimmed)) return null;
  if (!isOnlyUrl(trimmed) && canDialHere() && isOnlyPhoneNumber(trimmed)) return phoneTelUrl(trimmed);
  return trimmed;
};

// What a link-only note's button says it opens, for its tooltip: the linked
// task's label, else the URL.
export const noteActionTarget = (task) => onlyTaskLink(task.notes)?.label ?? getLinkUrl(task);

// Open the action a link-only note represents. A link to another task shows
// it in the peek, as clicking the link in the note does. Web links open in a
// new tab/window (both native shells route them externally). Phone numbers
// must NAVIGATE to tel: instead: the iOS shell's window.open path
// (createWebViewWith) forwards only http/https, while a navigation reaches
// decidePolicyFor, which hands tel: to the system dialer. Both shells cancel
// the navigation, so the app never actually leaves the page.
export const openNoteAction = (task) => {
  const linked = onlyTaskLink(task.notes);
  if (linked) {
    window.dispatchEvent(new CustomEvent(PEEK_TASK_EVENT, { detail: { id: linked.id } }));
    return;
  }
  const url = getLinkUrl(task);
  if (!url) return;
  if (url.startsWith('tel:')) window.location.href = url;
  else window.open(url, '_blank', 'noopener,noreferrer');
};

// Given shared text (from Android share sheet or web share target), extract a human-readable
// title and move any URL to notes so the link action button appears on the task.
//
// Handles two forms:
//   "Page Title https://example.com/path"  →  title="Page Title", notes="https://..."
//   "https://example.com/path"             →  title="example.com", notes="https://..."
//
// Returns { title, notes } — notes may be empty string if no URL was found.
export const extractShareTitle = (text) => {
  if (!text) return { title: text || '', notes: '' };
  const trimmed = text.trim();

  // Single URL regex (non-global, for full-string match)
  const urlRe = /https?:\/\/[^\s<>"{}|\\^`[\]]+/;

  // Case 1: entire string is a URL — derive title from hostname
  if (isOnlyUrl(trimmed)) {
    let hostname = trimmed;
    try { hostname = new URL(trimmed).hostname.replace(/^www\./, ''); } catch (_) {}
    return { title: hostname, notes: trimmed };
  }

  // Case 2: string ends with a URL preceded by non-URL text
  const trailingUrl = /^([\s\S]+?)\s+(https?:\/\/[^\s<>"{}|\\^`[\]]+)$/.exec(trimmed);
  if (trailingUrl) {
    const beforeUrl = trailingUrl[1].trim();
    const url = trailingUrl[2];
    // Only split if the part before the URL isn't itself a URL
    if (beforeUrl && !urlRe.test(beforeUrl)) {
      return { title: beforeUrl, notes: url };
    }
  }

  return { title: trimmed, notes: '' };
};

// Check if task has only subtasks (no notes)
export const hasOnlySubtasks = (task) => {
  return (!task.notes || !task.notes.trim()) && task.subtasks && task.subtasks.length > 0;
};

// Check if task should show the vault-linked note icon (BookOpen).
// The icon describes where the NOTES live, not where the task came from:
// the open book means the note is in the vault, reached through a
// [[wikilink]] in the title. Notes typed in dayGLANCE get the regular
// icon whatever the task's origin. (An import-source shortcut used to
// live here; it became wrong once project routing stamped importSource
// onto every task assigned to a linked project, 2026-09.) Origin has its
// own badge on the timeline card.
export const isObsidianNoteOnlyTask = (task) => {
  if (task.subtasks && task.subtasks.length > 0) return false;
  if (isLinkOnlyTask(task)) return false;
  // Notes in dayGLANCE on a linked task: the honest icon is the document,
  // lit, and the panel shows both (the report in PR #1690, F4).
  if (typeof task.notes === 'string' && task.notes.trim()) return false;
  return /\[\[[^\]]+\]\]/.test(task.title || '');
};

// The icon on a task's notes button, one rule for every card: what tapping it
// does (dial, show the linked task, open the link) before what the notes hold.
export const noteIconFor = (task) => {
  if (isPhoneOnlyTask(task)) return Phone;
  if (isTaskLinkOnlyTask(task)) return FileSymlink;
  if (isLinkOnlyTask(task)) return ExternalLink;
  if (hasOnlySubtasks(task)) return CheckSquare;
  if (isObsidianNoteOnlyTask(task)) return BookOpen;
  return FileText;
};

// noteIconFor as an element, for the JSX that used to inline the choice.
export const NoteIcon = ({ task, ...props }) => {
  const Icon = noteIconFor(task);
  return <Icon {...props} />;
};

// ── Links in titles ─────────────────────────────────────────────────────────
// A web link in a title, `[label](https://…)` or a bare URL, renders as a real
// link wherever a title is displayed. splitTitleLinks (taskUtils) is the pure
// half and admits http(s) only.

// A link inside a card: it opens the page and does nothing else. The card
// around it may be draggable, clickable or a gesture surface, so the pointer
// events stop here, and the link inherits the card's colour. In the macOS
// title bar (the NOW banner) it carves itself out of the drag region.
const TitleLink = ({ href, label }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    draggable={false}
    title={href}
    style={{ WebkitAppRegion: 'no-drag' }}
    className="underline decoration-dotted underline-offset-2 hover:opacity-80"
    onClick={(e) => e.stopPropagation()}
    onMouseDown={(e) => e.stopPropagation()}
    onPointerDown={(e) => e.stopPropagation()}
    onDoubleClick={(e) => e.stopPropagation()}
  >{label}</a>
);

// Keep a run's outer spacing when stripping it, so "see https://x now" does
// not collapse to "seex.comnow" around the link.
const stripRun = (text, strip) => {
  const lead = /^\s/.test(text) ? ' ' : '';
  const trail = /\s$/.test(text) ? ' ' : '';
  const core = strip(text);
  return core ? `${lead}${core}${trail}` : (lead || trail);
};

// Render a title's text runs with `renderText` (after `strip`, if given) and
// its links as links. A title without links is handled whole, as before.
const withTitleLinks = (title, renderText, strip) => {
  const parts = splitTitleLinks(title);
  if (!parts.some((part) => part.href)) return renderText(strip ? strip(title) : title);
  return parts.map((part, i) => (part.href
    ? <TitleLink key={i} href={part.href} label={part.label} />
    : <React.Fragment key={i}>{renderText(strip ? stripRun(part.text, strip) : part.text)}</React.Fragment>));
};

// Strip wikilinks from displayed text; style hashtags. Spacing is kept as
// typed (renderTitleWithNoteLinks feeds it the runs between links), except
// that a title with no words besides its links and tags takes stripWikilinks'
// answer, the note's name, rather than rendering blank.
export const renderTitle = (title) => withTitleLinks(title, renderTitleText);

// A #tag in a title is fainter through its COLOUR (.title-tag, index.css),
// never through `opacity`. opacity gives the span a paint layer of its own, and
// Chromium sizes a drag image from the dragged element's box plus every
// layered descendant, clipped or not. A tag cut off by the title's "…" still
// lies out there to the right, so it widened the picture of a dragged project
// card into the card beside it.
export const TITLE_TAG_CLASS = 'text-xs italic title-tag';

const renderTitleText = (title) => {
  const raw = title || '';
  let stripped = raw.replace(/\[\[[^\]]+\]\]/g, '');
  if (stripped !== raw && !stripTags(stripped).trim()) stripped = stripWikilinks(raw);
  const parts = stripped.split(/(#\p{L}[\p{L}\p{N}_]*)/gu);
  return parts.map((part, i) => {
    if (part.match(/^#\p{L}[\p{L}\p{N}_]*$/u)) {
      return <span key={i} className={TITLE_TAG_CLASS}>{part}</span>;
    }
    return part;
  });
};

// Like renderTitle, but each [[wikilink]] becomes a link that opens the note
// in Obsidian instead of disappearing. For surfaces that cannot host the
// notes panel: the NOW banner in the macOS title bar names a task whose only
// note is in the vault, and a stripped title would leave no way to reach it.
// The bar is a drag region, so each link carves itself out with no-drag;
// the text around it stays draggable. `openLabel(note)` is the accessible
// name of a link; `onOpenNote(note)` receives the target as extractWikilinks
// reports it. splitTitleNoteLinks (taskUtils) is the pure half.
export const renderTitleWithNoteLinks = (title, onOpenNote, { openLabel } = {}) => (
  splitTitleNoteLinks(title).map((part, i) => {
    if (part.text !== undefined) return <React.Fragment key={i}>{renderTitle(part.text)}</React.Fragment>;
    const name = openLabel ? openLabel(part.note) : part.note;
    return (
      <button
        key={i}
        type="button"
        onClick={(e) => { e.stopPropagation(); onOpenNote?.(part.note); }}
        title={name}
        aria-label={name}
        style={{ WebkitAppRegion: 'no-drag' }}
        className="inline-flex items-center gap-1 align-baseline underline decoration-dotted underline-offset-2 hover:opacity-75 transition-opacity"
      >
        <BookOpen size={11} className="flex-shrink-0" />
        <span>{part.label}</span>
      </button>
    );
  })
);

// Split a title into display text and trailing hashtag for week view chip rendering.
// Returns [text, tag] where tag is null if no trailing hashtag exists.
export const splitChipTitleTag = (title) => {
  const stripped = stripWikilinks(title);
  const match = stripped.match(/^(.*?)\s+(#\p{L}[\p{L}\p{N}_]*)$/su);
  if (match) return [match[1], match[2]];
  return [stripped, null];
};

// Spotlight's result rows: every word of the query that matched, in bold
// (utils/searchQuery.js, #2235). Long text (a note) is cut to the stretch
// around the first hit.
export const highlightMatch = (text, query) => {
  if (!query || !text) return text;
  const ranges = matchRanges(asSearchQuery(query), text);
  if (!ranges.length) return text;
  // The stretch of `text` shown: all of it, or ±30 characters around the first hit.
  let start = 0;
  let end = text.length;
  if (text.length > 80) {
    start = Math.max(0, ranges[0].start - 30);
    end = Math.min(text.length, ranges[0].end + 30);
  }
  const parts = [];
  if (start > 0) parts.push('…');
  let at = start;
  for (const r of ranges) {
    const from = Math.max(r.start, at);
    const to = Math.min(r.end, end);
    if (to <= from) continue;
    parts.push(text.slice(at, from));
    parts.push(<span key={from} className="font-bold text-blue-500">{text.slice(from, to)}</span>);
    at = to;
  }
  parts.push(text.slice(at, end));
  if (end < text.length) parts.push('…');
  return <span>{parts}</span>;
};

// Remove wikilinks AND hashtags: the compact rows (SCHED, Bucket List, the
// timeline's narrow card) and AI context. Same rule as stripWikilinksAndTags.
// Links in the title stay live links; everything else is stripped as before.
export const renderTitleWithoutTags = (title) => withTitleLinks(title, (text) => text, stripWikilinksAndTags);

// The same, for surfaces that keep tags (an imported event's title).
export const renderTitleWithoutWikilinks = (title) => withTitleLinks(title, (text) => text, stripWikilinks);
