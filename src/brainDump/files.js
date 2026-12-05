// What a file added to a brain dump becomes: its text, or a refusal the
// dialog words. Plain text is taken as it is; an email file is read down to
// its message (eml.js). Nothing here stores or sends anything: the text goes
// to the dialog's textarea, where the user can read and edit it first.

import { emlToText } from './eml.js';
import { EMAIL_FILE, MAX_EMAIL_BYTES, MAX_FILE_BYTES, TEXT_FILE } from './limits.js';

/**
 * @param {File|Blob & { name?: string }} file
 * @returns {Promise<{ text: string } | { refused: 'type' | 'size' | 'empty' }>}
 */
export async function readDumpFile(file) {
  const name = file?.name || '';
  if (EMAIL_FILE.test(name)) {
    if (file.size > MAX_EMAIL_BYTES) return { refused: 'size' };
    const text = emlToText(new Uint8Array(await file.arrayBuffer()));
    return text ? { text } : { refused: 'empty' };
  }
  if (!TEXT_FILE.test(name)) return { refused: 'type' };
  if (file.size > MAX_FILE_BYTES) return { refused: 'size' };
  return { text: (await file.text()).replace(/\r\n/g, '\n') };
}
