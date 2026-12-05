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

/** `{ headers, body }` of a message or a part; header names lowercased, first one wins. */
function splitPart(binary) {
  const text = binary.replace(/^\n+/, '');
  const cut = text.indexOf('\n\n');
  const head = cut < 0 ? text : text.slice(0, cut);
  const headers = {};
  for (const line of head.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const m = /^([!-9;-~]+):\s*(.*)$/.exec(line);
    if (m && !(m[1].toLowerCase() in headers)) headers[m[1].toLowerCase()] = m[2];
  }
  return { headers, body: cut < 0 ? '' : text.slice(cut + 2) };
}

/** `text/plain; charset="utf-8"` → `{ value: 'text/plain', params: { charset: 'utf-8' } }`. */
function parseParams(header) {
  const [first = '', ...rest] = String(header || '').split(';');
  const params = {};
  const PARAM = /([\w*.-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]*))/g;
  let m;
  const tail = rest.join(';');
  while ((m = PARAM.exec(tail))) {
    const name = m[1].toLowerCase();
    if (!(name in params)) params[name] = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3];
  }
  return { value: first.trim().toLowerCase(), params };
}

function splitMultipart(body, boundary) {
  const parts = [];
  const pieces = `\n${body}`.split(`\n--${boundary}`);
  for (const piece of pieces.slice(1)) {
    if (piece.startsWith('--')) break;
    const lineEnd = piece.indexOf('\n');
    if (lineEnd >= 0) parts.push(piece.slice(lineEnd + 1));
  }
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
function renderPart(binary, depth) {
  const { headers, body } = splitPart(binary);
  const { value: type, params } = parseParams(headers['content-type'] || 'text/plain');
  if (/^\s*attachment\b/i.test(headers['content-disposition'] || '') && type !== 'message/rfc822') return { type, text: '' };

  if (type.startsWith('multipart/')) {
    if (!params.boundary || depth >= MAX_DEPTH) return { type, text: '' };
    const children = splitMultipart(body, params.boundary).map((part) => renderPart(part, depth + 1));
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

function renderMessage(binary, depth) {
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
  if (!/^\s*[!-9;-~]+:/.test(normalized)) return tidy(decodeText(fromBinary(normalized))) || null;
  return renderMessage(normalized, 0) || null;
}
