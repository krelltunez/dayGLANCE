import { describe, expect, it } from 'vitest';
import { readDumpFile } from './files.js';
import { EMAIL_FILE, MAX_EMAIL_BYTES, MAX_FILE_BYTES } from './limits.js';

const file = (name, content) => new File([content], name);
// A file of a stated size that must never be read.
const unread = (name, size) => ({
  name, size,
  text: () => { throw new Error('read'); },
  arrayBuffer: () => { throw new Error('read'); },
});

describe('readDumpFile', () => {
  it('takes a text or Markdown file as it is, with Windows line ends made plain', async () => {
    expect(await readDumpFile(file('notes.txt', 'one\r\ntwo'))).toEqual({ text: 'one\ntwo' });
    expect(await readDumpFile(file('Plan.MD', '# Plan\n- a'))).toEqual({ text: '# Plan\n- a' });
  });

  // MUTATION: read an .eml with File.text() like the others, and the
  // textarea holds the transport headers and the encoded body.
  it('reads an email file down to its message', async () => {
    const eml = 'Received: by mx\r\nSubject: Quotes\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nGet three quo=\r\ntes by Friday.\r\n';
    expect(await readDumpFile(file('Quotes.EML', eml))).toEqual({ text: 'Subject: Quotes\n\nGet three quotes by Friday.' });
    expect(EMAIL_FILE.test('a.eml')).toBe(true);
    expect(EMAIL_FILE.test('a.eml.txt')).toBe(false);
    expect(EMAIL_FILE.test('eml')).toBe(false);
  });

  it('refuses any other type, unread', async () => {
    for (const name of ['report.pdf', 'minutes.docx', 'mail.msg', 'archive.mbox', '']) {
      expect(await readDumpFile(unread(name, 10))).toEqual({ refused: 'type' });
    }
    expect(await readDumpFile(undefined)).toEqual({ refused: 'type' });
  });

  // MUTATION: check the size after reading, and a 2 GB file is loaded into
  // memory to be told it is too large.
  it('refuses a file over its limit, unread: 1 MB of text, 10 MB of email', async () => {
    expect(await readDumpFile(unread('big.txt', MAX_FILE_BYTES + 1))).toEqual({ refused: 'size' });
    expect(await readDumpFile(unread('big.eml', MAX_EMAIL_BYTES + 1))).toEqual({ refused: 'size' });
    expect(MAX_EMAIL_BYTES).toBeGreaterThan(MAX_FILE_BYTES);
  });

  it('takes an email larger than the text limit, since its attachments are dropped', async () => {
    const attachment = 'QUJD'.repeat(19).concat('\r\n').repeat(20000); // about 1.5 MB
    const eml = `Subject: Photo\r\nContent-Type: multipart/mixed; boundary=q\r\n\r\n--q\r\nContent-Type: text/plain\r\n\r\nSee attached.\r\n--q\r\nContent-Type: image/jpeg\r\nContent-Transfer-Encoding: base64\r\n\r\n${attachment}--q--\r\n`;
    const f = file('photo.eml', eml);
    expect(f.size).toBeGreaterThan(MAX_FILE_BYTES);
    expect(await readDumpFile(f)).toEqual({ text: 'Subject: Photo\n\nSee attached.' });
  });

  it('says so when an email holds no text to read', async () => {
    const eml = 'Content-Type: application/zip\r\nContent-Transfer-Encoding: base64\r\n\r\nUEsDBAoAAAAAAA==\r\n';
    expect(await readDumpFile(file('only-a-zip.eml', eml))).toEqual({ refused: 'empty' });
  });
});
