import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';

// One of two paths tells the app about a newer version, and exactly one runs:
// the in-app updater where the build has one, the release notice elsewhere,
// and neither in the Mac App Store build or the tray popup.
const checkForUpdate = vi.fn();
vi.mock('../versionCheck.js', () => ({ checkForUpdate: (...args) => checkForUpdate(...args) }));
const { default: useAppUpdates, desktopUpdaterPossible, releaseNoticeActive, updateInfoFromSnapshot } = await import('./useAppUpdates.js');

const snapshot = (over = {}) => ({
  supported: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null, checkFailed: false,
  autoDownload: true, currentVersion: '5.18.1', releaseUrl: 'https://example.test/releases/latest', ...over,
});

/** A stand-in for the preload's updater API, with the main process's pushes fireable. */
function fakeUpdaterApi(initial) {
  const listeners = new Set();
  const api = {
    get: vi.fn(async () => initial),
    check: vi.fn(async () => snapshot({ phase: 'current', checkedAt: 5 })),
    download: vi.fn(async () => snapshot({ phase: 'downloading', version: '5.19.0', percent: 0 })),
    install: vi.fn(async () => true),
    setAutoDownload: vi.fn(async (value) => snapshot({ autoDownload: value })),
    onState: vi.fn((cb) => { listeners.add(cb); return () => listeners.delete(cb); }),
  };
  return { api, push: (s) => listeners.forEach((cb) => cb(s)), listeners };
}

let hook;
let setUpdateInfo;
let renderer;
function Probe(props) {
  hook = useAppUpdates({ setUpdateInfo, ...props });
  return null;
}
async function mount(props = {}) {
  await act(async () => { renderer = create(<Probe isTrayMode={false} updateDismissedVersion={null} {...props} />); });
}
async function update(props = {}) {
  await act(async () => { renderer.update(<Probe isTrayMode={false} updateDismissedVersion={null} {...props} />); });
}

const savedWindow = globalThis.window;
beforeEach(() => {
  vi.useFakeTimers();
  setUpdateInfo = vi.fn();
  checkForUpdate.mockReset();
  checkForUpdate.mockResolvedValue({ updateAvailable: false });
  globalThis.window = {};
  globalThis.__APP_VERSION__ = '5.18.1';
});
afterEach(async () => {
  await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.useRealTimers();
  globalThis.window = savedWindow;
  delete globalThis.__APP_VERSION__;
});

describe('what the Settings dot shows for an updater snapshot', () => {
  it('a version waiting on the user: to download it, or to restart', () => {
    expect(updateInfoFromSnapshot(snapshot({ phase: 'available', version: '5.19.0', releaseUrl: 'u' }), null))
      .toEqual({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'u', releaseNotes: '', source: 'updater' });
    expect(updateInfoFromSnapshot(snapshot({ phase: 'ready', version: '5.19.0' }), null)).toMatchObject({ latestVersion: '5.19.0' });
  });
  it('a .deb’s install in progress: it is waiting on their password', () => {
    expect(updateInfoFromSnapshot(snapshot({ phase: 'installing', version: '5.19.0', installsOnQuit: false }), null))
      .toMatchObject({ latestVersion: '5.19.0', source: 'updater' });
  });
  it('nothing while it downloads, checks, fails, or is current', () => {
    for (const phase of ['idle', 'checking', 'downloading', 'current', 'error']) {
      expect(updateInfoFromSnapshot(snapshot({ phase, version: '5.19.0' }), null), phase).toBeNull();
    }
  });
  it('nothing for a version the user dismissed, and something again for the next one', () => {
    expect(updateInfoFromSnapshot(snapshot({ phase: 'ready', version: '5.19.0' }), '5.19.0')).toBeNull();
    expect(updateInfoFromSnapshot(snapshot({ phase: 'ready', version: '5.20.0' }), '5.19.0')).not.toBeNull();
  });
  it('nothing from a build that does not update itself, or before any answer', () => {
    expect(updateInfoFromSnapshot(snapshot({ supported: false, phase: 'ready', version: '5.19.0' }), null)).toBeNull();
    expect(updateInfoFromSnapshot(null, null)).toBeNull();
  });
});

describe('when the release notice runs', () => {
  it('always where there is no updater', () => {
    expect(releaseNoticeActive(false, null)).toBe(true);
  });
  it('not beside a working updater, and not before the main process has answered', () => {
    expect(releaseNoticeActive(true, snapshot())).toBe(false);
    expect(releaseNoticeActive(null, null)).toBe(false);
  });
  it('beside the updater while its feed is not answering', () => {
    expect(releaseNoticeActive(true, snapshot({ checkFailed: true }))).toBe(true);
  });
});

describe('whether a window could have an updater', () => {
  it('needs the desktop bridge, and not the Mac App Store build', () => {
    expect(desktopUpdaterPossible()).toBe(false);
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fakeUpdaterApi(snapshot()).api };
    expect(desktopUpdaterPossible()).toBe(true);
    globalThis.window.electronAPI.isMAS = true;
    expect(desktopUpdaterPossible()).toBe(false);
    globalThis.window.electronAPI = { isElectron: true, isMAS: false };
    expect(desktopUpdaterPossible()).toBe(false);
  });
});

describe('useAppUpdates', () => {
  it('on the web: the release notice, at once and every six hours', async () => {
    checkForUpdate.mockResolvedValue({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'u' });
    await mount();
    expect(hook.supported).toBe(false);
    expect(checkForUpdate).toHaveBeenCalledWith('5.18.1');
    expect(setUpdateInfo).toHaveBeenLastCalledWith({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'u', source: 'release' });
    await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000); });
    expect(checkForUpdate).toHaveBeenCalledTimes(2);
  });

  it('the release notice stays quiet for a dismissed version', async () => {
    checkForUpdate.mockResolvedValue({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'u' });
    await mount({ updateDismissedVersion: '5.19.0' });
    expect(setUpdateInfo).toHaveBeenLastCalledWith(null);
  });

  it('a self-updating desktop build: the updater’s snapshot, and no release notice', async () => {
    const fake = fakeUpdaterApi(snapshot({ phase: 'ready', version: '5.19.0', releaseUrl: 'r' }));
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
    await mount();
    expect(hook.supported).toBe(true);
    expect(hook.snapshot).toMatchObject({ phase: 'ready', version: '5.19.0' });
    expect(setUpdateInfo).toHaveBeenLastCalledWith({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'r', releaseNotes: '', source: 'updater' });
    await act(async () => { await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000); });
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it('follows the main process’s pushes, and the dot follows a dismissal', async () => {
    const fake = fakeUpdaterApi(snapshot());
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
    await mount();
    expect(setUpdateInfo).toHaveBeenLastCalledWith(null);
    await act(async () => { fake.push(snapshot({ phase: 'downloading', version: '5.19.0', percent: 40 })); });
    expect(hook.snapshot.percent).toBe(40);
    expect(setUpdateInfo).toHaveBeenLastCalledWith(null);
    await act(async () => { fake.push(snapshot({ phase: 'ready', version: '5.19.0' })); });
    expect(setUpdateInfo).toHaveBeenLastCalledWith(expect.objectContaining({ latestVersion: '5.19.0' }));
    await update({ updateDismissedVersion: '5.19.0' });
    expect(setUpdateInfo).toHaveBeenLastCalledWith(null);
  });

  describe('the updater’s feed not answering', () => {
    it('falls back to the release notice, so a broken feed does not hide a new version', async () => {
      checkForUpdate.mockResolvedValue({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'u' });
      const fake = fakeUpdaterApi(snapshot());
      globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
      await mount();
      expect(checkForUpdate).not.toHaveBeenCalled();
      await act(async () => { fake.push(snapshot({ checkFailed: true })); });
      expect(checkForUpdate).toHaveBeenCalledTimes(1);
      expect(setUpdateInfo).toHaveBeenLastCalledWith(expect.objectContaining({ latestVersion: '5.19.0', source: 'release' }));
    });

    it('the notice goes away again once the feed answers', async () => {
      checkForUpdate.mockResolvedValue({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'u' });
      const fake = fakeUpdaterApi(snapshot({ checkFailed: true }));
      globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
      await mount();
      expect(setUpdateInfo).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'release' }));
      await act(async () => { fake.push(snapshot({ phase: 'current', checkedAt: 9 })); });
      expect(setUpdateInfo).toHaveBeenLastCalledWith(null);
      await act(async () => { await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000); });
      expect(checkForUpdate).toHaveBeenCalledTimes(1);
    });

    it('what the updater has ready outranks the notice', async () => {
      checkForUpdate.mockResolvedValue({ updateAvailable: true, latestVersion: '5.20.0', releaseUrl: 'u' });
      const fake = fakeUpdaterApi(snapshot({ phase: 'ready', version: '5.19.0', checkFailed: true }));
      globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
      await mount();
      expect(setUpdateInfo).toHaveBeenLastCalledWith(expect.objectContaining({ latestVersion: '5.19.0', source: 'updater' }));
    });

    it('a dismissed version stays dismissed in the fallback too', async () => {
      checkForUpdate.mockResolvedValue({ updateAvailable: true, latestVersion: '5.19.0', releaseUrl: 'u' });
      const fake = fakeUpdaterApi(snapshot({ checkFailed: true }));
      globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
      await mount({ updateDismissedVersion: '5.19.0' });
      expect(setUpdateInfo).toHaveBeenLastCalledWith(null);
    });
  });

  it('a desktop build that does not update itself (an unpacked directory) keeps the release notice', async () => {
    const fake = fakeUpdaterApi(snapshot({ supported: false }));
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
    await mount();
    expect(hook.supported).toBe(false);
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('a desktop build with nothing behind the channel keeps the release notice', async () => {
    const fake = fakeUpdaterApi(snapshot());
    fake.api.get = vi.fn(async () => { throw new Error("No handler registered for 'updater:get'"); });
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
    await mount();
    expect(hook.supported).toBe(false);
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('the Mac App Store build: neither the updater nor the notice', async () => {
    const fake = fakeUpdaterApi(snapshot());
    globalThis.window.electronAPI = { isElectron: true, isMAS: true, updater: fake.api };
    await mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000); });
    expect(fake.api.get).not.toHaveBeenCalled();
    expect(fake.api.onState).not.toHaveBeenCalled();
    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(hook.supported).toBe(false);
  });

  it('the tray popup: neither', async () => {
    const fake = fakeUpdaterApi(snapshot());
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
    await mount({ isTrayMode: true });
    expect(fake.api.get).not.toHaveBeenCalled();
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it('sends the user’s requests and shows what the main process answers', async () => {
    const fake = fakeUpdaterApi(snapshot({ phase: 'available', version: '5.19.0' }));
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
    await mount();
    await act(async () => { await hook.download(); });
    expect(fake.api.download).toHaveBeenCalledTimes(1);
    expect(hook.snapshot.phase).toBe('downloading');
    await act(async () => { await hook.check(); });
    expect(hook.snapshot.phase).toBe('current');
    await act(async () => { await hook.setAutoDownload(false); });
    expect(fake.api.setAutoDownload).toHaveBeenCalledWith(false);
    expect(hook.snapshot.autoDownload).toBe(false);
    await act(async () => { await hook.install(); });
    expect(fake.api.install).toHaveBeenCalledTimes(1);
    expect(hook.snapshot.autoDownload).toBe(false);
  });

  it('stops listening when it unmounts', async () => {
    const fake = fakeUpdaterApi(snapshot());
    globalThis.window.electronAPI = { isElectron: true, isMAS: false, updater: fake.api };
    await mount();
    expect(fake.listeners.size).toBe(1);
    await act(async () => { renderer.unmount(); });
    renderer = null;
    expect(fake.listeners.size).toBe(0);
  });
});
