import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import SyncUnreadableRemoteNotice, { formatRemoteSize, remoteBodyText } from './SyncUnreadableRemoteNotice.jsx';
import en from '../../public/locales/en/translation.json';
import { syncErrorText } from '../sync/syncErrors.js';
import { REMOTE_UNREADABLE_CODE, REMOTE_UNREADABLE_REASON } from '../sync/unreadableRemote.js';

const raw = (key) => key.split('.').reduce((value, part) => value?.[part], en);
const t = (key, opts = {}) => {
  const text = raw(key) ?? opts?.defaultValue;
  return typeof text === 'string' ? text.replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts[k] ?? '')) : text;
};
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key, opts) => t(key, opts), i18n: { language: 'en' } }) }));

const mount = (onReplace, onInspect) => { let root; act(() => { root = create(<SyncUnreadableRemoteNotice onReplace={onReplace} onInspect={onInspect} darkMode={false} />); }); return root.root; };
const byData = (root, attr) => root.findAll((n) => typeof n.type === 'string' && n.props[attr] !== undefined);
const button = (root) => byData(root, 'data-sync-replace-remote')[0];
const confirmButton = (root) => byData(root, 'data-sync-replace-remote-confirm')[0];
const failedNote = (root) => byData(root, 'data-sync-replace-failed');
const ask = (root) => { act(() => { button(root).props.onClick(); }); };
// The replace asks first (#2586): one press opens the question, the second answers it.
const press = async (root) => { ask(root); await act(async () => { await confirmButton(root).props.onClick(); }); };

describe('SyncUnreadableRemoteNotice (#2409)', () => {
  it('says what the button does before it is pressed, including that it checks first', () => {
    const html = renderToStaticMarkup(<SyncUnreadableRemoteNotice onReplace={() => {}} darkMode={false} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Replace the server copy');
    expect(html).toContain('in place of the unreadable file');
    expect(html).toContain('if it reads normally, nothing is replaced');
    expect(html).not.toContain('data-sync-replace-failed');
  });

  it('runs the replace when pressed, and says nothing more when it worked', async () => {
    const onReplace = vi.fn(async () => ({ outcome: 'replaced' }));
    const root = mount(onReplace);
    await press(root);
    expect(onReplace).toHaveBeenCalledTimes(1);
    expect(failedNote(root)).toHaveLength(0);
    expect(button(root).props.disabled).toBe(false);
  });

  it.each(['failed', 'busy', 'disabled'])('says the copy was not replaced when the outcome is %s', async (outcome) => {
    const root = mount(vi.fn(async () => ({ outcome })));
    await press(root);
    expect(failedNote(root)).toHaveLength(1);
    expect(failedNote(root)[0].children.join('')).toBe(en.sync.form.replaceRemoteFailed);
  });

  it('says so too when the action throws or answers nothing', async () => {
    const thrown = mount(vi.fn(async () => { throw new Error('boom'); }));
    await press(thrown);
    expect(failedNote(thrown)).toHaveLength(1);
    const empty = mount(vi.fn(async () => undefined));
    await press(empty);
    expect(failedNote(empty)).toHaveLength(1);
  });

  it('leaves an ordinary cycle to report for itself', async () => {
    const root = mount(vi.fn(async () => ({ outcome: 'not-needed' })));
    await press(root);
    expect(failedNote(root)).toHaveLength(0);
  });

  it('cannot be pressed twice while it runs, and clears an old failure on the next try', async () => {
    let finish;
    const onReplace = vi.fn()
      .mockImplementationOnce(async () => ({ outcome: 'failed' }))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const root = mount(onReplace);
    await press(root);
    expect(failedNote(root)).toHaveLength(1);

    ask(root);
    let pending;
    act(() => { pending = confirmButton(root).props.onClick(); });
    expect(button(root).props.disabled).toBe(true);
    expect(failedNote(root)).toHaveLength(0);
    act(() => { button(root).props.onClick(); });
    expect(confirmButton(root)).toBeUndefined();
    expect(onReplace).toHaveBeenCalledTimes(2);
    await act(async () => { finish({ outcome: 'replaced' }); await pending; });
    expect(button(root).props.disabled).toBe(false);
  });
});

describe('it asks before it replaces (#2586)', () => {
  it('the first press asks, and writes nothing', () => {
    const onReplace = vi.fn(async () => ({ outcome: 'replaced' }));
    const root = mount(onReplace);
    ask(root);
    expect(onReplace).not.toHaveBeenCalled();
    const question = byData(root, 'data-sync-replace-confirm')[0];
    expect(question.findByType('p').children.join('')).toBe(en.sync.form.replaceRemoteConfirm);
    expect(en.sync.form.replaceRemoteConfirm).toMatch(/another device still syncs/);
    expect(button(root)).toBeUndefined();
  });

  it('Cancel goes back with nothing written', () => {
    const onReplace = vi.fn();
    const root = mount(onReplace);
    ask(root);
    act(() => { byData(root, 'data-sync-replace-remote-cancel')[0].props.onClick(); });
    expect(onReplace).not.toHaveBeenCalled();
    expect(byData(root, 'data-sync-replace-confirm')).toHaveLength(0);
    expect(button(root)).toBeDefined();
  });
});

describe('it says what the server sent (#2586)', () => {
  const seenLine = (root) => byData(root, 'data-sync-remote-seen')[0];

  it('reads it once when it opens and names a sign-in page as a web page', async () => {
    const onInspect = vi.fn(async () => ({ kind: 'webPage', status: 200, bytes: 2458, title: 'Nextcloud' }));
    let root;
    await act(async () => { root = create(<SyncUnreadableRemoteNotice onReplace={vi.fn()} onInspect={onInspect} darkMode={false} />); });
    expect(onInspect).toHaveBeenCalledTimes(1);
    const line = seenLine(root.root);
    expect(line.props['data-sync-remote-seen']).toBe('webPage');
    expect(line.children.join('')).toBe('Your server sent a web page titled “Nextcloud” (2.4 kB) instead of the sync file.');
    expect(byData(root.root, 'data-sync-remote-seen-advice')).toHaveLength(1);
  });

  it('shows nothing extra when the read fails or there is no reader', async () => {
    let root;
    await act(async () => { root = create(<SyncUnreadableRemoteNotice onReplace={vi.fn()} onInspect={async () => { throw new Error('x'); }} darkMode={false} />); });
    expect(seenLine(root.root)).toBeUndefined();
    expect(seenLine(mount(vi.fn()))).toBeUndefined();
  });

  it('has words for every kind, in the user\'s units', () => {
    const cases = [
      [{ kind: 'webPage', bytes: 10 }, 'Your server sent a web page (10 bytes) instead of the sync file.'],
      [{ kind: 'notSyncFile', bytes: 40, keys: ['error', 'message'] }, 'Your server sent a JSON reply (40 bytes) that is not a sync file. Its fields: error, message.'],
      [{ kind: 'notSyncFile', bytes: 4, keys: [] }, 'Your server sent a JSON reply (4 bytes) that is not a sync file.'],
      [{ kind: 'cutOff', bytes: 3 * 1024 * 1024 }, 'The file on your server (3 MB) ends partway through, like an upload that was cut off.'],
      [{ kind: 'empty', bytes: 0 }, 'The file on your server is empty.'],
      [{ kind: 'httpStatus', status: 401, bytes: 0 }, 'Your server answered 401 when the file was read again just now.'],
      [{ kind: 'readable', bytes: 9 }, en.sync.form.remoteSeen.readable],
      [{ kind: 'other', bytes: 5, excerpt: 'oops' }, 'Your server sent something that is not a sync file (5 bytes): “oops”'],
    ];
    for (const [seen, text] of cases) expect(remoteBodyText(t, seen, 'en'), seen.kind).toBe(text);
    expect(remoteBodyText(t, null, 'en')).toBeNull();
    expect(remoteBodyText(t, { kind: 'unknown' }, 'en')).toBeNull();
    expect(formatRemoteSize(1536, 'de')).toBe('1,5 kB');
  });

  it('every language has every line', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = new URL('../../public/locales/', import.meta.url);
    for (const lang of readdirSync(dir)) {
      const form = JSON.parse(readFileSync(new URL(`${lang}/translation.json`, dir), 'utf8')).sync.form;
      for (const key of Object.keys(en.sync.form.remoteSeen)) expect(form.remoteSeen?.[key], `${lang} ${key}`).toBeTruthy();
      expect(form.replaceRemoteConfirm, lang).toBeTruthy();
      expect(form.replaceRemoteConfirmYes, lang).toBeTruthy();
    }
  });
});

describe('the error it sits under', () => {
  it('has its own words in the bundle, not the network error\'s', () => {
    const text = syncErrorText(t, REMOTE_UNREADABLE_REASON, REMOTE_UNREADABLE_CODE);
    expect(text).toBe(en.sync.errors.REMOTE_UNREADABLE);
    expect(text).toMatch(/Nothing was written over it/);
    expect(text).not.toBe(en.sync.errors.NETWORK_ERROR);
    // The fallback the engine carries says the same as the English bundle.
    expect(REMOTE_UNREADABLE_REASON).toBe(en.sync.errors.REMOTE_UNREADABLE);
  });
});
