// How the app learns that a newer version exists, and, in the desktop builds
// that can, how it installs it.
//
// Two paths, and exactly one runs:
//
//  - The in-app updater (direct-download desktop builds: Windows, macOS, the
//    Linux AppImage and .deb). The main process owns it
//    (electron/appUpdater.ts); this hook mirrors its snapshot and exposes the
//    four things the page can ask for. docs/desktop-auto-update.md is the
//    design.
//  - The release notice everything else has always had (web, Docker,
//    mobile): a look at the latest GitHub release every six hours, shown in
//    Settings › About with a link. Moved here unchanged from App.jsx.
//
// The notice is also the updater's fallback: while the updater's last check
// got no answer from its feed (offline, or a release published without its
// update files), the notice runs as well, so a broken feed costs the in-app
// install and not the news that a version exists.
//
// Neither runs in the Mac App Store build (the store delivers its updates and
// allows no other mechanism, nor a link to another download) or in the tray
// popup. Either way the result is `updateInfo`, which the Settings button's
// dot and About's marker already read; `source` says which path it came from.
import { useCallback, useEffect, useState } from 'react';
import { checkForUpdate } from '../versionCheck.js';

const NOTICE_INTERVAL_MS = 6 * 60 * 60 * 1000;

const electronApi = () => (typeof window !== 'undefined' ? window.electronAPI : null);
const isMasBuild = () => electronApi()?.isMAS === true;

/** Whether this window could have an updater behind it. The main process has the final say. */
export function desktopUpdaterPossible() {
  const api = electronApi();
  return !!(api?.isElectron && api.isMAS !== true && typeof api.updater?.get === 'function');
}

const isSnapshot = (value) => !!value && typeof value === 'object' && typeof value.supported === 'boolean';

/**
 * What the Settings dot shows for an updater snapshot: a version that is
 * waiting on the user (to download it, or to restart) and that they have not
 * dismissed. A download in progress asks nothing of them, so it shows nothing;
 * an install in progress is theirs (a .deb's is waiting on their password).
 */
export function updateInfoFromSnapshot(snapshot, dismissedVersion) {
  if (!snapshot?.supported) return null;
  if (!['available', 'ready', 'installing'].includes(snapshot.phase)) return null;
  if (!snapshot.version || snapshot.version === dismissedVersion) return null;
  return { updateAvailable: true, latestVersion: snapshot.version, releaseUrl: snapshot.releaseUrl, releaseNotes: '', source: 'updater' };
}

/**
 * Whether the release notice runs: always where there is no updater, and
 * beside the updater while its feed is not answering. Not before the main
 * process has said which this build is.
 */
export function releaseNoticeActive(supported, snapshot) {
  if (supported === false) return true;
  return supported === true && snapshot?.checkFailed === true;
}

export default function useAppUpdates({ isTrayMode, updateDismissedVersion, setUpdateInfo }) {
  const possible = !isTrayMode && desktopUpdaterPossible();
  const [snapshot, setSnapshot] = useState(null);
  // Whether this build updates itself: null until the main process answers.
  const [supported, setSupported] = useState(possible ? null : false);

  useEffect(() => {
    if (!possible) return undefined;
    let live = true;
    const accept = (value) => {
      if (!live || !isSnapshot(value)) return;
      setSnapshot(value);
      setSupported(value.supported);
    };
    // Subscribe before asking, so a change between the two is not lost.
    const unsubscribe = window.electronAPI.updater.onState?.(accept);
    window.electronAPI.updater.get()
      .then((value) => {
        if (!live) return;
        if (isSnapshot(value)) accept(value);
        else setSupported(false);
      })
      // No listener behind the channel: this build has no updater.
      .catch(() => { if (live) setSupported(false); });
    return () => { live = false; unsubscribe?.(); };
  }, [possible]);

  // The release notice, where there is no updater or its feed is not answering.
  const noticeActive = !isTrayMode && !isMasBuild() && releaseNoticeActive(supported, snapshot);
  const [releaseNotice, setReleaseNotice] = useState(null);
  useEffect(() => {
    if (!noticeActive) { setReleaseNotice(null); return undefined; }
    const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';
    let live = true;
    const doCheck = async () => {
      const result = await checkForUpdate(currentVersion);
      if (live) setReleaseNotice(result?.updateAvailable ? { ...result, source: 'release' } : null);
    };
    doCheck();
    const interval = setInterval(doCheck, NOTICE_INTERVAL_MS);
    return () => { live = false; clearInterval(interval); };
  }, [noticeActive]);

  // One answer for the dot: what the updater has waiting, else the notice.
  useEffect(() => {
    // Until the main process has answered, nothing is known either way.
    if (supported === null) return;
    const fromUpdater = supported ? updateInfoFromSnapshot(snapshot, updateDismissedVersion) : null;
    const fromNotice = releaseNotice && releaseNotice.latestVersion !== updateDismissedVersion ? releaseNotice : null;
    setUpdateInfo(fromUpdater ?? fromNotice);
  }, [supported, snapshot, releaseNotice, updateDismissedVersion, setUpdateInfo]);

  const call = useCallback((name, ...args) => {
    const fn = electronApi()?.updater?.[name];
    if (typeof fn !== 'function') return Promise.resolve(null);
    return fn(...args)
      .then((value) => {
        if (isSnapshot(value)) setSnapshot(value);
        return value;
      })
      .catch(() => null);
  }, []);

  const check = useCallback(() => call('check'), [call]);
  const download = useCallback(() => call('download'), [call]);
  const install = useCallback(() => call('install'), [call]);
  const setAutoDownload = useCallback((value) => {
    setSnapshot((s) => (s ? { ...s, autoDownload: value } : s));
    return call('setAutoDownload', value);
  }, [call]);

  return { supported, snapshot, check, download, install, setAutoDownload };
}
