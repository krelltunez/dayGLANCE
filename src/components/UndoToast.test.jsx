import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import UndoToast from './UndoToast.jsx';
import en from '../../public/locales/en/translation.json';

vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key) => key.split('.').reduce((value, part) => value?.[part], en),
}) }));

const render = (toast, { onKeep = vi.fn() } = {}) => renderToStaticMarkup(
  <UndoToast toast={toast} setToast={vi.fn()} darkMode={false} isMobile={false} onUndo={vi.fn()} onRedo={vi.fn()} onFollowUp={vi.fn()} onKeep={onKeep} />,
);

describe('the undo toast', () => {
  it('offers Undo after an action, and Redo after an undo', () => {
    const done = render({ message: 'Completed "Write report"', actionable: true });
    expect(done).toContain('Completed &quot;Write report&quot;');
    expect(done).toContain('data-undo-action');
    expect(done).not.toContain('data-redo-action');

    const undone = render({ message: 'Undone: Completed "Write report"', redoable: true });
    expect(undone).toContain('data-redo-action');
    expect(undone).toContain('>Redo<');
    expect(undone).not.toContain('data-undo-action');
  });

  it('lets clicks through a passive note, and takes them for one with a button', () => {
    expect(render({ message: 'Nothing to undo' })).toContain('pointer-events-none');
    expect(render({ message: 'Undone', redoable: true })).toContain('pointer-events-auto');
  });

  it('is announced politely, unless it is a warning', () => {
    const note = render({ message: 'Undone' });
    expect(note).toContain('role="status"');
    expect(note).not.toContain('data-toast-kind');

    const warning = render({ message: en.backup.storageFull, kind: 'warning' });
    expect(warning).toContain('role="alert"');
    expect(warning).toContain('data-toast-kind="warning"');
    expect(warning).toContain('bg-amber-700');
    // It can be held to read, so it takes the pointer.
    expect(warning).toContain('pointer-events-auto');
  });

  // #2409: sync stopped on a server file it cannot read, and stays stopped.
  it('is red for an error, and otherwise behaves as a warning does', () => {
    const error = render({ message: en.sync.errors.remoteUnreadableToast, kind: 'error' });
    expect(error).toContain('data-toast-kind="error"');
    expect(error).toContain('bg-red-700');
    expect(error).not.toContain('bg-amber-700');
    expect(error).toContain('role="alert"');
    expect(error).toContain('aria-live="assertive"');
    expect(error).toContain('pointer-events-auto');
    expect(error).toContain('the file on your sync server can&#x27;t be read');

    const dark = renderToStaticMarkup(
      <UndoToast toast={{ message: 'x', kind: 'error' }} setToast={vi.fn()} darkMode isMobile={false} onUndo={vi.fn()} onRedo={vi.fn()} onFollowUp={vi.fn()} />,
    );
    expect(dark).toContain('bg-red-900');
  });

  it('offers a follow-up beside Undo after a completion', () => {
    const html = render({ message: 'Completed "Write report"', actionable: true, followUp: { id: 't1' } });
    expect(html).toContain('data-follow-up-action');
    expect(html).toContain('data-undo-action');
  });

  // #2554: a placement slid past a calendar event can be kept where it was put.
  it('offers Keep beside Undo after a slide, and hands the Keep step over on a click', () => {
    const keep = { taskId: 'a', date: '2026-12-15', startTime: '08:30', placedTime: '10:00', timeLabel: '08:30' };
    const toast = { message: 'Moved to 10:00 to avoid "Polnisch"', actionable: true, keep };
    const html = render(toast);
    expect(html).toContain('data-keep-action');
    expect(html).toContain('data-undo-action');
    expect(html).toContain('pointer-events-auto');

    const setToast = vi.fn();
    const onKeep = vi.fn();
    const tree = UndoToast({ toast, setToast, darkMode: false, isMobile: false, onUndo: vi.fn(), onRedo: vi.fn(), onFollowUp: vi.fn(), onKeep });
    const find = (node) => {
      if (!node || typeof node !== 'object') return null;
      if (node.props?.['data-keep-action']) return node;
      const kids = [].concat(node.props?.children ?? []);
      for (const kid of kids) { const hit = find(kid); if (hit) return hit; }
      return null;
    };
    find(tree).props.onClick();
    expect(setToast).toHaveBeenCalledWith(null);
    expect(onKeep).toHaveBeenCalledWith(keep);
  });

  it('offers no Keep without a Keep step, or where the app gives it no way to keep', () => {
    expect(render({ message: 'Moved', actionable: true })).not.toContain('data-keep-action');
    expect(render({ message: 'Moved', actionable: true, keep: { timeLabel: '08:30' } }, { onKeep: null })).not.toContain('data-keep-action');
  });
});
