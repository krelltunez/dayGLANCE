import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';

// The way out of a sync file on the server that cannot be read (#2409), shown
// in the sync settings for as long as it stays that way (the error text is on
// the line above it).
//
// The button does not overwrite on its word alone: `onReplace` reads the file
// once more and replaces it only if that read is unreadable too
// (replaceUnreadableRemote in sync/adapter.js). When it works, a sync succeeds
// and this notice goes away with the error, so the only outcome it has to
// speak for itself is the one where nothing was replaced.
//
// Two more things stand between the user and the write (#2586), because a
// user who knew the file was fine read "damaged" and the button as one tap to
// destroy the server's copy:
//   • the notice says what the server actually sent (`onInspect`, a read that
//     writes nothing): a sign-in page is named as a web page, not as damage;
//   • the button asks first, and says to check another device before going on.

/** "2.4 KB", in the user's language, from a byte count. */
export function formatRemoteSize(bytes, locale) {
  const n = Math.max(0, Number(bytes) || 0);
  const [value, unit] = n >= 1024 * 1024 ? [n / (1024 * 1024), 'megabyte']
    : n >= 1024 ? [n / 1024, 'kilobyte'] : [n, 'byte'];
  try {
    return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: unit === 'byte' ? 'long' : 'short', maximumFractionDigits: 1 }).format(value);
  } catch {
    return `${Math.round(value * 10) / 10} ${unit === 'byte' ? 'B' : unit === 'kilobyte' ? 'KB' : 'MB'}`;
  }
}

/** The line the notice shows for a `describeRemoteBody` result, or null. */
export function remoteBodyText(t, seen, locale) {
  if (!seen) return null;
  const size = formatRemoteSize(seen.bytes, locale);
  switch (seen.kind) {
    case 'webPage':
      return seen.title
        ? t('sync.form.remoteSeen.webPageTitled', { title: seen.title, size })
        : t('sync.form.remoteSeen.webPage', { size });
    case 'notSyncFile':
      return seen.keys?.length
        ? t('sync.form.remoteSeen.notSyncFileKeys', { keys: seen.keys.join(', '), size })
        : t('sync.form.remoteSeen.notSyncFile', { size });
    case 'cutOff': return t('sync.form.remoteSeen.cutOff', { size });
    case 'empty': return t('sync.form.remoteSeen.empty');
    case 'httpStatus': return t('sync.form.remoteSeen.httpStatus', { status: seen.status });
    case 'readable': return t('sync.form.remoteSeen.readable');
    case 'other': return t('sync.form.remoteSeen.other', { size, excerpt: seen.excerpt || '' });
    default: return null;
  }
}

export default function SyncUnreadableRemoteNotice({ onReplace, onInspect, darkMode }) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [seen, setSeen] = useState(null);

  useEffect(() => {
    if (!onInspect) return undefined;
    let live = true;
    Promise.resolve()
      .then(() => onInspect())
      .then((result) => { if (live) setSeen(result || null); })
      .catch(() => {});
    return () => { live = false; };
  }, [onInspect]);

  const replace = async () => {
    if (busy || !onReplace) return;
    setConfirming(false);
    setBusy(true);
    setFailed(false);
    let outcome = 'failed';
    try { outcome = (await onReplace())?.outcome ?? 'failed'; } catch { outcome = 'failed'; }
    setBusy(false);
    // 'not-needed' ran an ordinary cycle, which reports for itself.
    setFailed(outcome === 'failed' || outcome === 'busy' || outcome === 'disabled');
  };

  const seenText = remoteBodyText(t, seen, i18n?.language);

  return (
    <div
      data-sync-unreadable-remote
      role="alert"
      className={`rounded-lg border px-3 py-2.5 text-xs space-y-2 ${darkMode ? 'bg-red-900/20 border-red-800 text-red-200' : 'bg-red-50 border-red-200 text-red-800'}`}
    >
      {seenText && (
        <p data-sync-remote-seen={seen.kind} className="break-words">{seenText}</p>
      )}
      {seen?.kind === 'webPage' && (
        <p data-sync-remote-seen-advice>{t('sync.form.remoteSeen.webPageAdvice')}</p>
      )}
      <p className="flex items-start gap-2">
        <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
        <span>{t('sync.form.replaceRemoteHint')}</span>
      </p>
      {confirming ? (
        <div data-sync-replace-confirm className="space-y-2">
          <p className="font-medium">{t('sync.form.replaceRemoteConfirm')}</p>
          <div className="flex gap-2">
            <button
              type="button"
              data-sync-replace-remote-confirm
              onClick={replace}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 transition-colors disabled:opacity-50"
            >
              {t('sync.form.replaceRemoteConfirmYes')}
            </button>
            <button
              type="button"
              data-sync-replace-remote-cancel
              onClick={() => setConfirming(false)}
              className={`px-3 py-1.5 rounded-lg border font-medium transition-colors ${darkMode ? 'border-red-800 hover:bg-red-900/30' : 'border-red-200 hover:bg-red-100'}`}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          data-sync-replace-remote
          onClick={() => { if (!busy) { setFailed(false); setConfirming(true); } }}
          disabled={busy}
          className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 transition-colors disabled:opacity-50"
        >
          {t('sync.form.replaceRemote')}
        </button>
      )}
      {failed && <p data-sync-replace-failed>{t('sync.form.replaceRemoteFailed')}</p>}
    </div>
  );
}
