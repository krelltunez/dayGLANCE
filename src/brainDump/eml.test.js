import { describe, expect, it } from 'vitest';
import { emlToText, htmlToText } from './eml.js';
import { quoteVerified } from './proposal.js';

const crlf = (lines) => lines.join('\r\n');
const bytes = (text) => new TextEncoder().encode(text);
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
const fold = (s) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

describe('emlToText: a plain message', () => {
  it('keeps the subject, sender, date and body, and nothing of the other headers', () => {
    const text = emlToText(bytes(crlf([
      'Received: from mail.example.org (10.0.0.1) by mx.example.com',
      'Message-ID: <abc123@example.org>',
      'From: Dana Reyes <dana@example.org>',
      'To: me@example.com',
      'Subject: Kitchen quotes',
      'Date: Thu, 3 Dec 2026 09:14:00 +0000',
      'Content-Type: text/plain; charset="utf-8"',
      '',
      'Can you get three quotes by Friday?',
      '',
      'Thanks,',
      'Dana',
    ])));
    expect(text).toBe([
      'Subject: Kitchen quotes',
      'From: Dana Reyes <dana@example.org>',
      'Date: Thu, 3 Dec 2026 09:14:00 +0000',
      '',
      'Can you get three quotes by Friday?',
      '',
      'Thanks,',
      'Dana',
    ].join('\n'));
  });

  it('reads a header folded over several lines as one value', () => {
    const text = emlToText(bytes(crlf(['Subject: A subject long enough', '  to be folded', '', 'Body.'])));
    expect(text).toBe('Subject: A subject long enough to be folded\n\nBody.');
  });

  it('takes a string as well as bytes', () => {
    expect(emlToText('Subject: Hi\n\nBody.')).toBe('Subject: Hi\n\nBody.');
  });
});

describe('emlToText: encodings', () => {
  // MUTATION: pass the body through raw, and every long line carries a "="
  // break in the middle of a word: the quote the review checks is never found
  // and every item is shown unticked.
  it('joins quoted-printable soft line breaks and decodes its bytes', () => {
    const text = emlToText(bytes(crlf([
      'Subject: Plan',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Please book the electrician for the rewiring before the cabinets arr=',
      'ive, and confirm the caf=C3=A9 booking =E2=80=94 it is for twelve.',
    ])));
    expect(text).toContain('before the cabinets arrive, and confirm the café booking — it is for twelve.');
    expect(quoteVerified('book the electrician for the rewiring before the cabinets arrive', fold(text))).toBe(true);
  });

  it('decodes a base64 body', () => {
    const text = emlToText(bytes(crlf([
      'Subject: Encoded',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      b64('Renew the passport before January.\nIt takes six weeks — apply now.'),
    ])));
    expect(text).toBe('Subject: Encoded\n\nRenew the passport before January.\nIt takes six weeks — apply now.');
  });

  it('decodes encoded words in the subject and sender, Q and B, side by side', () => {
    const text = emlToText(bytes(crlf([
      'Subject: =?UTF-8?Q?R=C3=A9union_du?= =?UTF-8?B?IGNvbWl0w6k=?=',
      'From: =?iso-8859-1?Q?Andr=E9?= <andre@example.org>',
      '',
      'Bonjour.',
    ])));
    expect(text).toBe('Subject: Réunion du comité\nFrom: André <andre@example.org>\n\nBonjour.');
  });

  it("reads the body in the part's own character set", () => {
    const head = bytes(crlf(['Subject: Latin', 'Content-Type: text/plain; charset=ISO-8859-1', 'Content-Transfer-Encoding: 8bit', '', '']));
    const body = Uint8Array.from([0x47, 0x72, 0xfc, 0xdf, 0x65]); // "Grüße" in Latin-1
    const file = new Uint8Array(head.length + body.length);
    file.set(head); file.set(body, head.length);
    expect(emlToText(file)).toBe('Subject: Latin\n\nGrüße');
  });

  it('reads Japanese in ISO-2022-JP and Shift_JIS', () => {
    // "会議" in ISO-2022-JP: ESC $ B 2q 5D ESC ( B
    const jis = Uint8Array.from([0x1b, 0x24, 0x42, 0x32, 0x71, 0x35, 0x44, 0x1b, 0x28, 0x42]);
    const head = bytes('Subject: JP\nContent-Type: text/plain; charset=ISO-2022-JP\n\n');
    const file = new Uint8Array(head.length + jis.length);
    file.set(head); file.set(jis, head.length);
    expect(emlToText(file)).toBe('Subject: JP\n\n会議');
  });

  it('reads an unlabelled body that is not UTF-8 as Windows-1252, and one that is as UTF-8', () => {
    const head = bytes('Subject: Old\n\n');
    const body = Uint8Array.from([0x93, 0x68, 0x69, 0x94]); // curly quotes around "hi"
    const file = new Uint8Array(head.length + body.length);
    file.set(head); file.set(body, head.length);
    expect(emlToText(file)).toBe('Subject: Old\n\n“hi”');
    expect(emlToText(bytes('Subject: New\n\ncafé'))).toBe('Subject: New\n\ncafé');
  });

  it('falls back when the character set is one the runtime does not know', () => {
    expect(emlToText(bytes('Subject: Odd\nContent-Type: text/plain; charset=x-no-such-set\n\ncafé'))).toBe('Subject: Odd\n\ncafé');
  });
});

describe('emlToText: several parts', () => {
  const alternative = (plain, html) => crlf([
    'Subject: Two forms',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    'This is a multi-part message in MIME format.',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    plain,
    '--b1',
    'Content-Type: text/html; charset=utf-8',
    '',
    html,
    '--b1--',
    'epilogue',
  ]);

  // MUTATION: keep every part, and the body is in the text twice: twice the
  // size against the cap, and every task proposed twice.
  it('takes the plain form of a body sent as plain and HTML, once', () => {
    const text = emlToText(bytes(alternative('Send the slides to Sam.', '<p>Send the <b>slides</b> to Sam.</p>')));
    expect(text).toBe('Subject: Two forms\n\nSend the slides to Sam.');
    expect(text).not.toContain('multi-part message');
    expect(text).not.toContain('epilogue');
  });

  it('takes the HTML form as text when the plain one is empty', () => {
    const text = emlToText(bytes(alternative('', '<html><head><style>p{color:red}</style></head><body><p>Send the <b>slides</b> to Sam &amp; Lee.</p><ul><li>Book flights</li><li>Book a hotel</li></ul></body></html>')));
    expect(text).toBe('Subject: Two forms\n\nSend the slides to Sam & Lee.\n\n- Book flights\n- Book a hotel');
  });

  // MUTATION: decode and keep attachments, and a message with one PDF is
  // megabytes of base64 in the textarea.
  it('leaves attachments and inline images out', () => {
    const text = emlToText(bytes(crlf([
      'Subject: With files',
      'Content-Type: multipart/mixed; boundary=outer',
      '',
      '--outer',
      'Content-Type: multipart/alternative; boundary=inner',
      '',
      '--inner',
      'Content-Type: text/plain',
      '',
      'The contract is attached. Sign it by Dec 18.',
      '--inner',
      'Content-Type: text/html',
      '',
      '<p>The contract is attached. Sign it by Dec 18.</p>',
      '--inner--',
      '--outer',
      'Content-Type: application/pdf; name="contract.pdf"',
      'Content-Disposition: attachment; filename="contract.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      b64('%PDF-1.7 not really a pdf '.repeat(40)),
      '--outer',
      'Content-Type: image/png',
      'Content-Disposition: inline',
      'Content-Transfer-Encoding: base64',
      '',
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk',
      '--outer',
      'Content-Type: text/plain; name="notes.txt"',
      'Content-Disposition: attachment; filename="notes.txt"',
      '',
      'An attached text file is still an attachment.',
      '--outer--',
    ])));
    expect(text).toBe('Subject: With files\n\nThe contract is attached. Sign it by Dec 18.');
  });

  it('reads a message forwarded as an attachment, with its own subject and sender', () => {
    const text = emlToText(bytes(crlf([
      'Subject: Fwd: Venue',
      'From: me@example.com',
      'Content-Type: multipart/mixed; boundary=f',
      '',
      '--f',
      'Content-Type: text/plain',
      '',
      'See below, can you handle this?',
      '--f',
      'Content-Type: message/rfc822',
      'Content-Disposition: attachment',
      '',
      'Subject: Venue',
      'From: Lee <lee@example.org>',
      'Content-Type: text/plain',
      '',
      'We need the deposit paid by the 15th.',
      '--f--',
    ])));
    expect(text).toBe([
      'Subject: Fwd: Venue', 'From: me@example.com', '',
      'See below, can you handle this?', '',
      'Subject: Venue', 'From: Lee <lee@example.org>', '',
      'We need the deposit paid by the 15th.',
    ].join('\n'));
  });

  it('gives up on parts nested past the limit instead of recursing without end', () => {
    let message = 'Content-Type: text/plain\n\ndeep';
    for (let i = 0; i < 40; i++) message = `Content-Type: multipart/mixed; boundary=n${i}\n\n--n${i}\n${message}\n--n${i}--`;
    expect(emlToText(`Subject: Deep\n${message}`)).toBe('Subject: Deep');
  });

  it('reads nothing from a multipart with no boundary stated', () => {
    expect(emlToText('Subject: Broken\nContent-Type: multipart/mixed\n\n--x\n\nhello\n--x--')).toBe('Subject: Broken');
  });
});

describe('emlToText: what comes out', () => {
  // MUTATION: keep the "> " marks, and a quote that runs over a line break of
  // a quoted reply has a ">" in the middle of it.
  it('drops the reply marks of a quoted thread', () => {
    const text = emlToText(bytes(crlf([
      'Subject: Re: Report',
      '',
      'Will do.',
      '',
      'On Tue, Dana wrote:',
      '> Can you get the quarterly report',
      '> finished by Friday?',
      '>> Earlier: numbers are in the sheet.',
    ])));
    expect(text).toContain('Can you get the quarterly report\nfinished by Friday?\nEarlier: numbers are in the sheet.');
    expect(quoteVerified('get the quarterly report finished by Friday', fold(text))).toBe(true);
  });

  it('folds runs of blank lines and trims line ends', () => {
    expect(emlToText('Subject: S\n\nOne.   \n\n\n\n\nTwo.\n\n')).toBe('Subject: S\n\nOne.\n\nTwo.');
  });

  it('is null for a message with nothing to read', () => {
    expect(emlToText(bytes(crlf([
      'Content-Type: multipart/mixed; boundary=z',
      '',
      '--z',
      'Content-Type: application/zip',
      'Content-Transfer-Encoding: base64',
      '',
      'UEsDBAoAAAAAAA==',
      '--z--',
    ])))).toBeNull();
    expect(emlToText(new Uint8Array(0))).toBeNull();
  });

  it('keeps a message that is only its subject', () => {
    expect(emlToText('Subject: Buy printer ink\n\n')).toBe('Subject: Buy printer ink');
  });

  it('reads a file that is not a message at all as the text it is', () => {
    expect(emlToText('just some notes\nsecond line')).toBe('just some notes\nsecond line');
  });

  it('does not choke on a large attachment', () => {
    const big = 'QUJD'.repeat(19).concat('\r\n').repeat(60000); // about 4.7 MB of base64
    const started = Date.now();
    const text = emlToText(bytes(`Subject: Big\r\nContent-Type: multipart/mixed; boundary=q\r\n\r\n--q\r\nContent-Type: text/plain\r\n\r\nSmall body.\r\n--q\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n\r\n${big}--q--\r\n`));
    expect(text).toBe('Subject: Big\n\nSmall body.');
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

// Each of these is a shape this reader got wrong when it was compared with
// Python's own mail parser over the 48 sample messages of Python's test
// suite. The two now agree on 45; of the other three, one holds no message
// text (a pointer to a file kept elsewhere) and two are malformed on purpose,
// in ways Python's parser does not recover from either. The fixtures here are
// written for this file, not copied from that suite.
describe('emlToText: mail that bends the rules', () => {
  // MUTATION: match a delimiter as a prefix, and the outer part is cut at the
  // first delimiter of the inner one: the body is lost and its headers are
  // read as text.
  it('tells an outer boundary from an inner one that starts the same (Outlook numbers them)', () => {
    const text = emlToText(bytes(crlf([
      'Subject: Nested',
      'Content-Type: multipart/mixed; boundary="----=_NextPart_000"',
      '',
      '------=_NextPart_000',
      'Content-Type: multipart/alternative; boundary="----=_NextPart_000_alt"',
      '',
      '------=_NextPart_000_alt',
      'Content-Type: text/plain; charset="windows-1252"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Please send the signed contract by Friday =96 it=92s overdue.',
      '------=_NextPart_000_alt',
      'Content-Type: text/html',
      '',
      '<p>Please send the signed contract by Friday.</p>',
      '------=_NextPart_000_alt--',
      '------=_NextPart_000',
      'Content-Type: application/pdf; name="contract.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      'JVBERi0xLjcK',
      '------=_NextPart_000--',
    ])));
    expect(text).toBe('Subject: Nested\n\nPlease send the signed contract by Friday – it’s overdue.');
  });

  it('takes the plain body beside an HTML one that carries its own images (Apple Mail)', () => {
    const text = emlToText(bytes(crlf([
      'Subject: Photos',
      'Content-Type: multipart/alternative; boundary="Apple-Mail=_A"',
      '',
      '--Apple-Mail=_A',
      'Content-Type: text/plain; charset=utf-8; format=flowed',
      '',
      'Can you print these for Saturday?',
      '--Apple-Mail=_A',
      'Content-Type: multipart/related; boundary="Apple-Mail=_B"',
      '',
      '--Apple-Mail=_B',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<div>Can you print these for Saturday?<img src="cid:1"></div>',
      '--Apple-Mail=_B',
      'Content-Type: image/jpeg',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <1>',
      '',
      '/9j/4AAQSkZJRgABAQAAAQABAAD/',
      '--Apple-Mail=_B--',
      '--Apple-Mail=_A--',
    ])));
    expect(text).toBe('Subject: Photos\n\nCan you print these for Saturday?');
  });

  it('reads the HTML inside a related part when there is no plain body, and skips a calendar invite', () => {
    const text = emlToText(bytes(crlf([
      'Subject: Invite',
      'Content-Type: multipart/alternative; boundary=X',
      '',
      '--X',
      'Content-Type: multipart/related; boundary=Y',
      '',
      '--Y',
      'Content-Type: text/html',
      '',
      '<p>Budget review, bring the Q4 numbers.</p>',
      '--Y--',
      '--X',
      'Content-Type: text/calendar; method=REQUEST',
      '',
      'BEGIN:VCALENDAR',
      'END:VCALENDAR',
      '--X--',
    ])));
    expect(text).toBe('Subject: Invite\n\nBudget review, bring the Q4 numbers.');
  });

  // MUTATION: look for the blank line only, and a message without one is all
  // headers: nothing of its body is read.
  it('starts the body at the first line that is not a header when no blank line separates them', () => {
    expect(emlToText('From: a@example.org\nSubject: No gap\nthe body starts here\nsecond line')).toBe('Subject: No gap\nFrom: a@example.org\n\nthe body starts here\nsecond line');
  });

  // MUTATION: strip the blank line a part opens with, and its first line of
  // text is read as a header and lost.
  it('reads a part with no headers as plain text', () => {
    const text = emlToText(bytes(crlf(['Subject: Bare', 'Content-Type: multipart/mixed; boundary=AAA', '', '--AAA', '', 'Stuff: with a colon, and more', '', 'second paragraph', '--AAA--'])));
    expect(text).toBe('Subject: Bare\n\nStuff: with a colon, and more\n\nsecond paragraph');
  });

  it('skips the "From" line a mailbox file puts above the message', () => {
    expect(emlToText('From MAILER-DAEMON Fri Apr 06 16:46:09 2001\nSubject: Boxed\n\nBody.')).toBe('Subject: Boxed\n\nBody.');
  });

  it('reads a content type with no subtype as plain text', () => {
    expect(emlToText('Subject: Odd type\nContent-Type: text; charset=us-ascii\n\nStill readable.')).toBe('Subject: Odd type\n\nStill readable.');
  });

  it('puts an encoded or split boundary parameter back together (RFC 2231)', () => {
    const encoded = "Subject: Signed\nContent-Type: multipart/signed; boundary*=\"us-ascii''Ee%51fGw\"\n\n--EeQfGw\nContent-Type: text/plain; charset*=us-ascii''utf-8\n\ncafé\n--EeQfGw--";
    expect(emlToText(encoded)).toBe('Subject: Signed\n\ncafé');
    const split = 'Subject: Split\nContent-Type: multipart/mixed;\n boundary*0="abc";\n boundary*1="def"\n\n--abcdef\n\nfound\n--abcdef--';
    expect(emlToText(split)).toBe('Subject: Split\n\nfound');
  });

  it("reads each message of a mailing list's digest, with its own subject", () => {
    const text = emlToText(bytes(crlf([
      'Subject: Digest, Vol 3',
      'Content-Type: multipart/digest; boundary=D',
      '',
      '--D',
      '',
      'From: lee@example.org',
      'Subject: Venue',
      '',
      'Deposit is due on the 15th.',
      '--D',
      '',
      'From: sam@example.org',
      'Subject: Catering',
      '',
      'Send me the headcount.',
      '--D--',
    ])));
    expect(text).toBe('Subject: Digest, Vol 3\n\nSubject: Venue\nFrom: lee@example.org\n\nDeposit is due on the 15th.\n\nSubject: Catering\nFrom: sam@example.org\n\nSend me the headcount.');
  });

  it('keeps the last part of a message cut off before its closing delimiter', () => {
    expect(emlToText('Subject: Cut\nContent-Type: multipart/mixed; boundary=T\n\n--T\nContent-Type: text/plain\n\nThe file ended he')).toBe('Subject: Cut\n\nThe file ended he');
  });

  it('takes the first of a repeated header, with its own continuation lines only', () => {
    expect(emlToText('Subject: First\n one\nSubject: Second\n two\n\nBody.')).toBe('Subject: First one\n\nBody.');
  });

  it('reads transfer encodings and character sets named in any letter case', () => {
    expect(emlToText('Subject: Case\nContent-Type: TEXT/PLAIN; CHARSET="ISO-8859-1"\nContent-Transfer-Encoding: Quoted-Printable\n\n=A1Hola!')).toBe('Subject: Case\n\n¡Hola!');
  });
});

describe('htmlToText', () => {
  it('drops markup, scripts, styles and comments, and keeps the words', () => {
    expect(htmlToText('<!-- c --><script>alert(1)</script><div>Hello <a href="https://example.org">there</a></div><style>a{}</style>').trim()).toBe('Hello there');
  });

  it('turns breaks, paragraphs and list items into lines', () => {
    expect(htmlToText('<p>One<br>Two</p><ol><li>First</li><li>Second</li></ol>').replace(/\n{2,}/g, '\n').trim()).toBe('One\nTwo\n- First\n- Second');
  });

  it('decodes named and numeric entities, and leaves an unknown one as written', () => {
    expect(htmlToText('a&nbsp;b &lt;c&gt; &quot;d&quot; &#233; &#x2014; &bogus; &#0;')).toBe('a b <c> "d" é — &bogus; ');
  });

  // Found against a message written by a real mail library: "caf&eacute;"
  // came through as written, so the quote "café" was not in the text.
  it('decodes the accented letters of the Latin-1 set, by case', () => {
    expect(htmlToText('caf&eacute; &Eacute;cole Gr&uuml;&szlig;e &Uuml;ber ma&ntilde;ana &yuml; &frac12; &sup2; &AMP;')).toBe('café École Grüße Über mañana ÿ ½ ² &');
    expect(htmlToText('&ldquo;hi&rdquo; &ndash; &euro;5 &hellip;')).toBe('“hi” – €5 …');
  });
});
