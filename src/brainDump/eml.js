// An email file (.eml) → the text a person would read in it.
//
// An .eml is text on disk, but not text to read: the body is usually encoded
// (quoted-printable breaks every long line with "=", base64 hides it whole),
// often sent twice (plain and HTML), in its own character set, with any
// attachments inline as more base64. Pasting that raw into a brain dump would
// spend the size cap on noise and break every quote the review checks, since
// a quote has to be found verbatim in the text (D6).
//
// So this reads the message the way a mail client does, and keeps only:
//   Subject, From and Date (who is asking, and when "Friday" was said),
//   the plain-text body, or the HTML one as text where there is no plain one,
//   a forwarded message attached whole (message/rfc822), read the same way.
// Attachments and every other part are left out. Pure: bytes in, text out.

const MAX_DEPTH = 8;

/** One character per byte, so a part can be cut out before it is decoded. */
function toBinary(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return out;
}

const fromBinary = (binary) => Uint8Array.from(binary, (c) => c.charCodeAt(0) & 0xff);

/**
 * Bytes → text in the part's character set. A set the runtime does not know,
 * or none stated, is read as UTF-8 when the bytes are valid UTF-8 and as
 * Windows-1252 otherwise (what a mail client assumes of an unlabelled part).
 */
function decodeText(bytes, charset) {
  const label = String(charset || '').trim().toLowerCase();
  if (label && label !== 'utf-8' && label !== 'utf8' && label !== 'us-ascii') {
    try { return new TextDecoder(label).decode(bytes); } catch { /* unknown label: fall through */ }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function decodeQuotedPrintable(binary) {
  return binary
    .replace(/=[ \t]*\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function decodeBase64(binary) {
  try { return atob(binary.replace(/[^A-Za-z0-9+/=]/g, '')); } catch { return ''; }
}

function decodeTransfer(binary, encoding) {
  const enc = String(encoding || '').trim().toLowerCase();
  if (enc === 'quoted-printable') return decodeQuotedPrintable(binary);
  if (enc === 'base64') return decodeBase64(binary);
  return binary;
}

/** `=?charset?B|Q?...?=` in a header value (RFC 2047); words side by side join. */
function decodeHeaderValue(value) {
  const joined = String(value || '').replace(/(\?=)\s+(=\?)/g, '$1$2');
  const WORD = /=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g;
  if (!WORD.test(joined)) return decodeText(fromBinary(joined)).trim();
  WORD.lastIndex = 0;
  return joined.replace(WORD, (_, charset, kind, data) => {
    const binary = kind.toLowerCase() === 'b'
      ? decodeBase64(data)
      : decodeQuotedPrintable(data.replace(/_/g, ' '));
    return decodeText(fromBinary(binary), charset.split('*')[0]);
  }).trim();
}

/**
 * `{ headers, body }` of a message or a part; header names lowercased, the
 * first of a repeated one wins. The header block ends at the first blank
 * line, or (counter to the standard, but mail does it) at the first line that
 * is neither a header nor the continuation of one. A part that opens with a
 * blank line has no headers at all, which is legal: it is plain text.
 */
function splitPart(binary) {
  const headers = {};
  let pos = 0;
  let open = null;
  while (pos < binary.length) {
    const end = binary.indexOf('\n', pos);
    const line = end < 0 ? binary.slice(pos) : binary.slice(pos, end);
    const next = end < 0 ? binary.length : end + 1;
    if (line === '') { pos = next; break; }
    if (/^[ \t]/.test(line) && pos > 0) {
      if (open) headers[open] += ` ${line.trim()}`;
    } else {
      const m = /^([!-9;-~]+):[ \t]*(.*)$/.exec(line);
      if (!m) break;
      const name = m[1].toLowerCase();
      open = name in headers ? null : name;
      if (open) headers[name] = m[2];
    }
    pos = next;
  }
  return { headers, body: binary.slice(pos) };
}

const percentDecode = (value) => value.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/**
 * `text/plain; charset="utf-8"` → `{ value: 'text/plain', params: { charset: 'utf-8' } }`.
 * A parameter may also arrive encoded or in numbered pieces (RFC 2231:
 * `boundary*=us-ascii''abc`, `name*0="a"; name*1="b"`); those are put back
 * together under the plain name.
 */
function parseParams(header) {
  const [first = '', ...rest] = String(header || '').split(';');
  const params = {};
  const pieces = {};
  const PARAM = /([\w*.-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]*))/g;
  let m;
  const tail = rest.join(';');
  while ((m = PARAM.exec(tail))) {
    const value = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3];
    const extended = /^([^*]+)\*(\d+)?(\*)?$/.exec(m[1]);
    if (!extended) {
      const name = m[1].toLowerCase();
      if (!(name in params)) params[name] = value;
    } else {
      (pieces[extended[1].toLowerCase()] ||= []).push({
        index: extended[2] === undefined ? 0 : Number(extended[2]),
        encoded: extended[2] === undefined || !!extended[3],
        value,
      });
    }
  }
  for (const [name, list] of Object.entries(pieces)) {
    if (name in params) continue;
    let charset = '';
    const binary = list.sort((x, y) => x.index - y.index).map((piece, i) => {
      if (!piece.encoded) return piece.value;
      // The first piece names the character set: charset'language'value.
      const lead = i === 0 ? /^([^']*)'[^']*'(.*)$/.exec(piece.value) : null;
      if (lead) charset = lead[1];
      return percentDecode(lead ? lead[2] : piece.value);
    }).join('');
    params[name] = decodeText(fromBinary(binary), charset);
  }
  return { value: first.trim().toLowerCase(), params };
}

/**
 * The parts between a multipart's delimiter lines. A delimiter is a whole
 * line, `--boundary` (or `--boundary--` to close) and nothing after it but
 * spaces: matching it as a prefix would cut an outer part at the delimiter of
 * an inner one whose boundary merely starts the same ("b1", "b1_alt"). A
 * message cut off before its closing delimiter keeps its last part.
 */
function splitMultipart(body, boundary) {
  const parts = [];
  const text = `\n${body}`;
  const mark = `\n--${boundary}`;
  let from = 0;
  let open = -1;
  for (;;) {
    const at = text.indexOf(mark, from);
    if (at < 0) break;
    const lineEnd = text.indexOf('\n', at + mark.length);
    const rest = /^(--)?[ \t]*$/.exec(text.slice(at + mark.length, lineEnd < 0 ? text.length : lineEnd));
    if (!rest) { from = at + mark.length; continue; }
    if (open >= 0) parts.push(text.slice(open, at));
    open = -1;
    if (rest[1] || lineEnd < 0) break;
    open = lineEnd + 1;
    from = lineEnd;
  }
  if (open >= 0) parts.push(text.slice(open));
  return parts;
}

// The named entities mail actually carries: the Latin-1 set in code point
// order from U+00A0 (so "eacute" is found by its position), and the
// punctuation word processors add. Names are case-sensitive (Eacute, eacute).
const LATIN1 = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 '
  + 'acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig '
  + 'Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash '
  + 'Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc '
  + 'euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml '
  + 'yacute thorn yuml').split(' ');
const ENTITIES = {
  ...Object.fromEntries(LATIN1.map((name, i) => [name, String.fromCharCode(0xa0 + i)])),
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '', zwnj: '', zwj: '',
  ensp: ' ', emsp: ' ', thinsp: ' ', ndash: '–', mdash: '—', hellip: '…', bull: '•',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  euro: '€', trade: '™', larr: '←', rarr: '→',
};

const codePoint = (n) => (Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');

/** An HTML body as the text it shows: no markup, block ends and list items as lines. */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|ul|ol|table|blockquote|pre|section|article)\s*>/gi, '\n\n')
    .replace(/<\/(td|th)\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => codePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+[0-9]*);/gi, (whole, name) => ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole);
}

/** Blank runs folded, line ends trimmed, the reply marks ("> ") of a quoted thread dropped. */
function tidy(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^(?:>[ \t]?)+/, '').replace(/[ \t ]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The readable text of one part: `{ type, text }`. */
function renderPart(binary, depth, defaultType = 'text/plain') {
  const { headers, body } = splitPart(binary);
  const contentType = parseParams(headers['content-type'] || defaultType);
  const { params } = contentType;
  // A type with no subtype ("Content-Type: text") is not a type: plain text.
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(contentType.value) ? contentType.value : 'text/plain';
  if (/^\s*attachment\b/i.test(headers['content-disposition'] || '') && type !== 'message/rfc822') return { type, text: '' };

  if (type.startsWith('multipart/')) {
    if (!params.boundary || depth >= MAX_DEPTH) return { type, text: '' };
    // A digest's parts are messages unless they say otherwise (a mailing
    // list's daily digest): each is read as one, with its own subject.
    const childType = type === 'multipart/digest' ? 'message/rfc822' : 'text/plain';
    const children = splitMultipart(body, params.boundary).map((part) => renderPart(part, depth + 1, childType));
    const readable = children.filter((c) => c.text);
    if (type === 'multipart/alternative') {
      // The same body in several forms: the plain one, else the last (the richest).
      const plain = readable.find((c) => c.type === 'text/plain');
      return { type, text: (plain || readable[readable.length - 1])?.text || '' };
    }
    return { type, text: readable.map((c) => c.text).join('\n\n') };
  }

  // Decoded only once the part is known to be text: an attachment is most of
  // a large message, and it is never read.
  if (type !== 'message/rfc822' && type !== 'text/plain' && type !== 'text/html') return { type, text: '' };
  const decoded = decodeTransfer(body, headers['content-transfer-encoding']);
  if (type === 'message/rfc822') {
    return { type, text: depth >= MAX_DEPTH ? '' : renderMessage(decoded.replace(/\r\n?/g, '\n'), depth + 1) };
  }
  const text = decodeText(fromBinary(decoded), params.charset);
  return { type, text: tidy(type === 'text/html' ? htmlToText(text) : text) };
}

const HEADER_LINES = [['subject', 'Subject'], ['from', 'From'], ['date', 'Date']];

function renderMessage(raw, depth) {
  // Blank lines before the headers, and the "From sender date" line a
  // mailbox file puts above each message, are not part of it.
  const binary = raw.replace(/^\n+/, '').replace(/^From [^\n]*\n/, '');
  const { headers } = splitPart(binary);
  const lines = HEADER_LINES
    .map(([name, label]) => [label, decodeHeaderValue(headers[name])])
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`);
  const body = renderPart(binary, depth).text;
  return [lines.join('\n'), body].filter(Boolean).join('\n\n');
}

/**
 * The text of an email file, or `null` when it holds none to read.
 * @param {Uint8Array|ArrayBuffer|string} input  the file's bytes (or its text)
 */
export function emlToText(input) {
  const binary = typeof input === 'string'
    ? toBinary(new TextEncoder().encode(input))
    : toBinary(input instanceof Uint8Array ? input : new Uint8Array(input));
  const normalized = binary.replace(/\r\n?/g, '\n');
  // Not a message at all (no header line first): read it as the text it is.
  if (!/^\s*(?:From [^\n]*\n)?[!-9;-~]+:/.test(normalized)) return tidy(decodeText(fromBinary(normalized))) || null;
  return renderMessage(normalized, 0) || null;
}
