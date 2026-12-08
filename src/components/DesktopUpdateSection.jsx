import React from 'react';
import { Download, ExternalLink, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import SettingsCard from './settings/SettingsCard.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';

const DISMISSED_KEY = 'dayglance-update-dismissed';

/**
 * Which of the section's parts a snapshot shows. Pure, so the rules are
 * tested without rendering:
 *
 *  - `notice`: the highlighted box, for a state that has something to say or
 *    to ask (an update on offer, a download running, a restart, a failure).
 *    Dismissing hides it for that version only, and only where it was asking.
 *  - `status`: the quiet line beside the Check button. A dismissed update
 *    that is ready says what happens to it: it installs on quit, or (a .deb,
 *    whose install asks for a password) it waits, and a check brings its
 *    Restart button back.
 */
export function updateSectionView(snapshot, dismissedVersion) {
  const { phase, version } = snapshot;
  const dismissed = !!version && version === dismissedVersion;
  let notice = null;
  if (phase === 'downloading' || phase === 'installing' || phase === 'error') notice = phase;
  else if ((phase === 'available' || phase === 'ready') && !dismissed) notice = phase;

  let status = null;
  if (phase === 'checking') status = 'checking';
  else if (phase === 'current') status = 'current';
  else if (phase === 'ready' && dismissed) status = snapshot.installsOnQuit === false ? 'ready' : 'installsOnQuit';
  else if (phase === 'available' && dismissed) status = 'available';

  return {
    notice,
    status,
    dismissible: notice === 'available' || notice === 'ready',
    busy: phase === 'checking' || phase === 'downloading' || phase === 'installing',
  };
}

/**
 * Settings › About, in the desktop builds that update themselves (Windows,
 * macOS, the Linux AppImage and .deb): what the updater is doing, the button that
 * finishes it, a manual check, and whether new versions download on their own.
 * The main process owns all of it (electron/appUpdater.ts); this shows the
 * snapshot `useAppUpdates` mirrors and sends the user's four requests.
 */
export default function DesktopUpdateSection() {
  const { t, i18n } = useTranslation();
  const {
    desktopUpdater, darkMode, textPrimary, textSecondary, borderClass, use24HourClock,
    updateDismissedVersion, setUpdateDismissedVersion,
  } = useDayPlannerCtx();
  const snapshot = desktopUpdater?.snapshot;
  if (desktopUpdater?.supported !== true || !snapshot) return null;

  const view = updateSectionView(snapshot, updateDismissedVersion);
  const { version, percent } = snapshot;
  // A .deb: the system installs it and asks for a password, so it goes in
  // when the user restarts to update and never on quit.
  const viaPackageManager = snapshot.installsOnQuit === false;

  const dismiss = () => {
    setUpdateDismissedVersion(version);
    localStorage.setItem(DISMISSED_KEY, version);
  };
  // A check the user asks for shows what it finds, a dismissed version included.
  const checkNow = () => {
    localStorage.removeItem(DISMISSED_KEY);
    setUpdateDismissedVersion(null);
    desktopUpdater.check();
  };
  const retry = () => (version ? desktopUpdater.download() : checkNow());

  const primaryButton = 'px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm flex items-center gap-1.5';
  const noticeTitle = `text-sm font-medium ${darkMode ? 'text-blue-300' : 'text-blue-800'}`;
  const noticeHint = `text-xs mt-1 ${darkMode ? 'text-blue-400/70' : 'text-blue-600/70'}`;
  const releaseLink = (
    <a
      href={snapshot.releaseUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`text-xs font-medium ${darkMode ? 'text-blue-400 hover:text-blue-300' : 'text-blue-600 hover:text-blue-700'} flex items-center gap-1`}
    >
      <ExternalLink size={12} />
      {t('settings.updateReleaseNotes')}
    </a>
  );

  let checkedAt = null;
  if (snapshot.checkedAt) {
    try {
      checkedAt = new Date(snapshot.checkedAt).toLocaleString(i18n.resolvedLanguage || i18n.language, {
        dateStyle: 'medium', timeStyle: 'short', hour12: !use24HourClock,
      });
    } catch {
      checkedAt = new Date(snapshot.checkedAt).toLocaleString();
    }
  }
  const statusText = {
    checking: t('settings.updateChecking'),
    current: t('settings.updateUpToDate'),
    installsOnQuit: t('settings.updateInstallsOnQuit', { version }),
    ready: t('settings.updateReady', { version }),
    available: t('settings.updateAvailable', { version }),
  }[view.status] || null;

  return (
    <div className="space-y-3" data-desktop-update={snapshot.phase}>
      {view.notice && (
        <div
          data-desktop-update-notice={view.notice}
          className={`p-3 rounded-lg border ${darkMode ? 'bg-blue-900/20 border-blue-800' : 'bg-blue-50 border-blue-200'}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              {view.notice === 'available' && (
                <>
                  <div className={noticeTitle}>{t('settings.updateAvailable', { version })}</div>
                  <div className={noticeHint}>{t('settings.updateCurrentVersion', { version: snapshot.currentVersion })}</div>
                  <div className="flex items-center gap-3 mt-2 flex-wrap">
                    <button type="button" data-desktop-update-download onClick={() => desktopUpdater.download()} className={primaryButton}>
                      <Download size={14} />
                      {t('settings.updateDownload')}
                    </button>
                    {releaseLink}
                  </div>
                </>
              )}
              {view.notice === 'downloading' && (
                <>
                  <div className={noticeTitle} aria-live="polite">
                    {t('settings.updateDownloading', { version, percent: percent ?? 0 })}
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent ?? 0}
                    className={`mt-2 h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-blue-900/60' : 'bg-blue-100'}`}
                  >
                    <div className="h-full bg-blue-600 transition-[width] duration-300" style={{ width: `${percent ?? 0}%` }} />
                  </div>
                </>
              )}
              {view.notice === 'ready' && (
                <>
                  <div className={noticeTitle}>{t('settings.updateReady', { version })}</div>
                  <div className={noticeHint}>{t(viaPackageManager ? 'settings.updateReadyHintPackage' : 'settings.updateReadyHint')}</div>
                  {snapshot.error && (
                    <>
                      <div className={noticeHint} data-desktop-update-install-failed>{t(viaPackageManager ? 'settings.updateInstallFailed' : 'settings.updateInstallFailedRestart')}</div>
                      <div className={`text-[11px] mt-1 font-mono break-words ${darkMode ? 'text-blue-400/60' : 'text-blue-700/60'}`} data-desktop-update-error>
                        {snapshot.error}
                      </div>
                    </>
                  )}
                  <div className="flex items-center gap-3 mt-2 flex-wrap">
                    <button type="button" data-desktop-update-restart onClick={() => desktopUpdater.install()} className={primaryButton}>
                      <RefreshCw size={14} />
                      {t('settings.updateRestart')}
                    </button>
                    {releaseLink}
                  </div>
                </>
              )}
              {view.notice === 'installing' && (
                <>
                  <div className={noticeTitle} aria-live="polite">{t('settings.updateInstalling', { version })}</div>
                  <div className={noticeHint}>{t(viaPackageManager ? 'settings.updateInstallingHint' : 'settings.updateInstallingHintRestart')}</div>
                </>
              )}
              {view.notice === 'error' && (
                <>
                  <div className={noticeTitle}>{t('settings.updateFailed')}</div>
                  <div className={noticeHint}>{t('settings.updateFailedHint')}</div>
                  {snapshot.error && (
                    <div className={`text-[11px] mt-1 font-mono break-words ${darkMode ? 'text-blue-400/60' : 'text-blue-700/60'}`} data-desktop-update-error>
                      {snapshot.error}
                    </div>
                  )}
                  <div className="flex items-center gap-3 mt-2 flex-wrap">
                    <button type="button" data-desktop-update-retry onClick={retry} className={primaryButton}>
                      <RefreshCw size={14} />
                      {t('settings.updateRetry')}
                    </button>
                    {releaseLink}
                  </div>
                </>
              )}
            </div>
            {view.dismissible && (
              <button
                type="button"
                data-desktop-update-dismiss
                onClick={dismiss}
                className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 flex-shrink-0"
                title={t('common.dismiss')}
                aria-label={t('common.dismiss')}
              >
                <X size={14} className={darkMode ? 'text-blue-400' : 'text-blue-600'} />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="flex items-center gap-3 flex-wrap">
        <button
          type="button"
          data-desktop-update-check
          onClick={checkNow}
          disabled={view.busy}
          className={`px-3 py-1.5 rounded-lg border ${borderClass} ${textPrimary} text-sm flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50`}
        >
          <RefreshCw size={14} className={view.status === 'checking' ? 'animate-spin' : ''} />
          {t('settings.updateCheck')}
        </button>
        <div className={`text-xs ${textSecondary} min-w-0`} data-desktop-update-status={view.status || ''} aria-live="polite">
          {statusText && <div>{statusText}</div>}
          {checkedAt && view.status !== 'checking' && <div>{t('settings.updateLastChecked', { time: checkedAt })}</div>}
        </div>
      </div>
      <SettingsCard
        cardId="autoDownloadUpdates"
        icon={Download}
        title={t('settings.updateAutoDownload')}
        hint={t(viaPackageManager ? 'settings.updateAutoDownloadHintPackage' : 'settings.updateAutoDownloadHint')}
        checked={snapshot.autoDownload}
        onToggle={(on) => desktopUpdater.setAutoDownload(on)}
        darkMode={darkMode} textPrimary={textPrimary} textSecondary={textSecondary} borderClass={borderClass}
      />
    </div>
  );
}
