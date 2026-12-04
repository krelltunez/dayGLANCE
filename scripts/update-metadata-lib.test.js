import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ALL_FEED_FILES, FEED_FILES, findAppResourceDirs, isGithubSafeName, parseUpdateInfo, sha512Base64,
  verifyAppFeedConfig, verifyFeedFile, verifyUpdateMetadata,
} from './update-metadata-lib.mjs';

// A release is updatable only when the feed, the installers and the names
// GitHub gives the uploaded assets all agree (docs/desktop-auto-update.md).

const require = createRequire(import.meta.url);

const dirs = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dayglance-feed-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

// electron-builder's own output for a Linux build of this app, verbatim.
const REAL_LINUX_FEED = `version: 5.18.1
files:
  - url: dayGLANCE-5.18.1-x86_64.AppImage
    sha512: gPLOCu/pbmb7sV1WUz2oM6GYzhqcU52MsvDt4Oo4DQ4R4LKqa5Ac/cQI5mwv/djwepQw6jPWP+AElOupeSY7hA==
    size: 137507645
    blockMapSize: 144209
  - url: dayglance_5.18.1_amd64.deb
    sha512: PgdU6ihSGZ/s2vcAo60fdLsu9CsgnKopP8zg5rZ0BYPzhhULrKjrMKwddut/oirqZcukJ9IgIUGjDLYHp3a6Ug==
    size: 105855060
path: dayGLANCE-5.18.1-x86_64.AppImage
sha512: gPLOCu/pbmb7sV1WUz2oM6GYzhqcU52MsvDt4Oo4DQ4R4LKqa5Ac/cQI5mwv/djwepQw6jPWP+AElOupeSY7hA==
releaseDate: '2026-12-04T05:57:52.719Z'
`;

/** Writes artifacts and a feed that describes them truthfully. */
async function release(dir, feedName, files, { version = '5.19.0', feedPath } = {}) {
  const entries = [];
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
    entries.push({ url: name, sha512: await sha512Base64(path.join(dir, name)), size: Buffer.byteLength(content) });
  }
  const text = [
    `version: ${version}`,
    'files:',
    ...entries.flatMap((e) => [`  - url: ${e.url}`, `    sha512: ${e.sha512}`, `    size: ${e.size}`]),
    `path: ${feedPath ?? entries[0].url}`,
    `sha512: ${entries[0].sha512}`,
    "releaseDate: '2026-12-04T00:00:00.000Z'",
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, feedName), text);
  return entries;
}

describe('reading electron-builder’s update file', () => {
  it('reads real output the way a YAML parser does', () => {
    const yaml = require('js-yaml');
    const reference = yaml.load(REAL_LINUX_FEED);
    const info = parseUpdateInfo(REAL_LINUX_FEED);
    expect(info.version).toBe(reference.version);
    expect(info.path).toBe(reference.path);
    expect(info.files.map(({ url, sha512, size }) => ({ url, sha512, size })))
      .toEqual(reference.files.map(({ url, sha512, size }) => ({ url, sha512, size })));
  });

  it('does not mistake the top-level sha512 for a file’s, and unquotes', () => {
    const info = parseUpdateInfo("version: '5.19.0'\nfiles:\n  - url: \"a.exe\"\n    sha512: AAA=\n    size: 3\npath: a.exe\nsha512: ZZZ=\n");
    expect(info).toEqual({ version: '5.19.0', path: 'a.exe', files: [{ url: 'a.exe', sha512: 'AAA=', size: 3 }] });
  });

  it('reads Windows line endings', () => {
    expect(parseUpdateInfo('version: 5.19.0\r\nfiles:\r\n  - url: a.exe\r\n    sha512: AAA=\r\n    size: 3\r\n').files).toHaveLength(1);
  });
});

describe('names GitHub keeps as uploaded', () => {
  it('the names the release has always carried', () => {
    for (const name of ['dayGLANCE.Setup.5.18.1.exe', 'dayGLANCE-5.18.1-arm64-mac.zip', 'dayGLANCE-5.18.1-x86_64.AppImage', 'dayglance_5.18.1_amd64.deb']) {
      expect(isGithubSafeName(name), name).toBe(true);
    }
  });
  it('not electron-builder’s default installer name: the space is rewritten on upload', () => {
    expect(isGithubSafeName('dayGLANCE Setup 5.18.1.exe')).toBe(false);
  });
});

describe('a feed file against the files beside it', () => {
  it('passes when everything agrees', async () => {
    const dir = temp();
    await release(dir, 'latest.yml', { 'dayGLANCE.Setup.5.19.0.exe': 'installer' });
    expect(await verifyFeedFile({ dir, name: 'latest.yml', version: '5.19.0' })).toEqual([]);
  });

  it('a missing feed file', async () => {
    expect(await verifyFeedFile({ dir: temp(), name: 'latest.yml', version: '5.19.0' })).toEqual(['latest.yml is missing']);
  });

  it('a feed for another version (a tag pushed from a commit without the bump)', async () => {
    const dir = temp();
    await release(dir, 'latest.yml', { 'dayGLANCE.Setup.5.18.1.exe': 'installer' }, { version: '5.18.1' });
    expect(await verifyFeedFile({ dir, name: 'latest.yml', version: '5.19.0' })).toEqual(['latest.yml is for version 5.18.1, not 5.19.0']);
  });

  it('an installer the feed names that is not there', async () => {
    const dir = temp();
    await release(dir, 'latest.yml', { 'dayGLANCE.Setup.5.19.0.exe': 'installer' });
    fs.rmSync(path.join(dir, 'dayGLANCE.Setup.5.19.0.exe'));
    expect(await verifyFeedFile({ dir, name: 'latest.yml', version: '5.19.0' }))
      .toEqual(['latest.yml names dayGLANCE.Setup.5.19.0.exe, which is not here']);
  });

  it('the trap this exists for: a name with a space, which the uploaded asset would not have', async () => {
    const dir = temp();
    await release(dir, 'latest.yml', { 'dayGLANCE Setup 5.19.0.exe': 'installer' });
    expect(await verifyFeedFile({ dir, name: 'latest.yml', version: '5.19.0' }))
      .toEqual(['latest.yml names "dayGLANCE Setup 5.19.0.exe", which GitHub would rename on upload']);
  });

  it('an installer changed after the feed was written: size, then checksum', async () => {
    const dir = temp();
    await release(dir, 'latest.yml', { 'dayGLANCE.Setup.5.19.0.exe': 'installer' });
    fs.writeFileSync(path.join(dir, 'dayGLANCE.Setup.5.19.0.exe'), 'installer, re-signed');
    expect(await verifyFeedFile({ dir, name: 'latest.yml', version: '5.19.0' })).toEqual([
      'latest.yml says dayGLANCE.Setup.5.19.0.exe is 9 bytes; it is 20',
      'latest.yml has the wrong sha512 for dayGLANCE.Setup.5.19.0.exe',
    ]);
    fs.writeFileSync(path.join(dir, 'dayGLANCE.Setup.5.19.0.exe'), 'INSTALLER');
    expect(await verifyFeedFile({ dir, name: 'latest.yml', version: '5.19.0' }))
      .toEqual(['latest.yml has the wrong sha512 for dayGLANCE.Setup.5.19.0.exe']);
  });

  it('a path that is not one of the files', async () => {
    const dir = temp();
    await release(dir, 'latest.yml', { 'dayGLANCE.Setup.5.19.0.exe': 'installer' }, { feedPath: 'other.exe' });
    expect(await verifyFeedFile({ dir, name: 'latest.yml', version: '5.19.0' }))
      .toEqual(['latest.yml has path other.exe, which is not one of its files']);
  });

  it('macOS needs a zip for each architecture: the updater cannot install a dmg', async () => {
    const dir = temp();
    await release(dir, 'latest-mac.yml', { 'dayGLANCE-5.19.0-arm64.dmg': 'a', 'dayGLANCE-5.19.0.dmg': 'b' });
    expect(await verifyFeedFile({ dir, name: 'latest-mac.yml', version: '5.19.0' })).toEqual([
      'latest-mac.yml does not name the Apple silicon zip (-arm64-mac.zip)',
      'latest-mac.yml does not name the Intel zip (-mac.zip)',
    ]);
    await release(dir, 'latest-mac.yml', { 'dayGLANCE-5.19.0-arm64-mac.zip': 'a', 'dayGLANCE-5.19.0-mac.zip': 'b', 'dayGLANCE-5.19.0.dmg': 'c' });
    expect(await verifyFeedFile({ dir, name: 'latest-mac.yml', version: '5.19.0' })).toEqual([]);
    // The arm64 zip alone does not count as the Intel one.
    await release(dir, 'latest-mac.yml', { 'dayGLANCE-5.19.0-arm64-mac.zip': 'a' });
    expect(await verifyFeedFile({ dir, name: 'latest-mac.yml', version: '5.19.0' }))
      .toEqual(['latest-mac.yml does not name the Intel zip (-mac.zip)']);
  });

  // Two kinds of install read each Linux feed: the AppImage replaces itself
  // with the AppImage, and an installed .deb hands the .deb to apt.
  it('Linux needs both the AppImage and the .deb, each of the feed’s own architecture', async () => {
    const dir = temp();
    await release(dir, 'latest-linux.yml', { 'dayglance_5.19.0_amd64.deb': 'd' });
    expect(await verifyFeedFile({ dir, name: 'latest-linux.yml', version: '5.19.0' }))
      .toEqual(['latest-linux.yml does not name the x64 AppImage']);
    await release(dir, 'latest-linux.yml', { 'dayGLANCE-5.19.0-x86_64.AppImage': 'x' });
    expect(await verifyFeedFile({ dir, name: 'latest-linux.yml', version: '5.19.0' }))
      .toEqual(['latest-linux.yml does not name the x64 .deb (_amd64.deb)']);
    await release(dir, 'latest-linux.yml', { 'dayGLANCE-5.19.0-x86_64.AppImage': 'x', 'dayglance_5.19.0_arm64.deb': 'd' });
    expect(await verifyFeedFile({ dir, name: 'latest-linux.yml', version: '5.19.0' }))
      .toEqual(['latest-linux.yml does not name the x64 .deb (_amd64.deb)']);
    await release(dir, 'latest-linux-arm64.yml', { 'dayGLANCE-5.19.0-x86_64.AppImage': 'x', 'dayglance_5.19.0_amd64.deb': 'd' });
    expect(await verifyFeedFile({ dir, name: 'latest-linux-arm64.yml', version: '5.19.0' })).toEqual([
      'latest-linux-arm64.yml does not name the arm64 AppImage',
      'latest-linux-arm64.yml does not name the arm64 .deb (_arm64.deb)',
    ]);
    await release(dir, 'latest-linux-arm64.yml', { 'dayGLANCE-5.19.0-arm64.AppImage': 'x', 'dayglance_5.19.0_arm64.deb': 'd' });
    expect(await verifyFeedFile({ dir, name: 'latest-linux-arm64.yml', version: '5.19.0' })).toEqual([]);
  });
});

describe('the packaged app knowing its feed', () => {
  const appUpdate = 'owner: krelltunez\nrepo: dayGLANCE\nprovider: github\nupdaterCacheDirName: dayglance-updater\n';
  const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

  it('finds the unpacked apps of every platform’s layout', () => {
    const dir = temp();
    write(path.join(dir, 'win-unpacked', 'resources', 'app-update.yml'), appUpdate);
    write(path.join(dir, 'linux-arm64-unpacked', 'resources', 'app-update.yml'), appUpdate);
    write(path.join(dir, 'mac-arm64', 'dayGLANCE.app', 'Contents', 'Resources', 'app-update.yml'), appUpdate);
    write(path.join(dir, 'mac', 'dayGLANCE.app', 'Contents', 'Resources', 'app-update.yml'), appUpdate);
    expect(findAppResourceDirs(dir).map((d) => path.relative(dir, d)).sort()).toEqual([
      path.join('linux-arm64-unpacked', 'resources'),
      path.join('mac', 'dayGLANCE.app', 'Contents', 'Resources'),
      path.join('mac-arm64', 'dayGLANCE.app', 'Contents', 'Resources'),
      path.join('win-unpacked', 'resources'),
    ].sort());
    expect(verifyAppFeedConfig(dir)).toEqual([]);
  });

  it('an app with no feed written into it would never update, and says nothing', () => {
    const dir = temp();
    fs.mkdirSync(path.join(dir, 'win-unpacked', 'resources'), { recursive: true });
    expect(verifyAppFeedConfig(dir)).toEqual([
      `${path.join(dir, 'win-unpacked', 'resources', 'app-update.yml')} is missing: this build would not update itself`,
    ]);
  });

  it('a feed pointing at another repository', () => {
    const dir = temp();
    write(path.join(dir, 'win-unpacked', 'resources', 'app-update.yml'), appUpdate.replace('dayGLANCE', 'somewhere-else'));
    expect(verifyAppFeedConfig(dir)).toHaveLength(1);
    expect(verifyAppFeedConfig(dir)[0]).toContain('has repo somewhere-else, expected dayGLANCE');
  });

  it('nothing to check is itself a problem', () => {
    expect(verifyAppFeedConfig(temp())).toHaveLength(1);
  });
});

describe('a whole release', () => {
  it('lists the four feeds: Windows, macOS, and Linux for each architecture', () => {
    expect(ALL_FEED_FILES).toEqual(['latest.yml', 'latest-mac.yml', 'latest-linux.yml', 'latest-linux-arm64.yml']);
    expect(FEED_FILES.win32).toEqual(['latest.yml']);
  });

  it('passes with every feed and every file it names, and names what is missing otherwise', async () => {
    const dir = temp();
    await release(dir, 'latest.yml', { 'dayGLANCE.Setup.5.19.0.exe': 'w' });
    await release(dir, 'latest-mac.yml', { 'dayGLANCE-5.19.0-arm64-mac.zip': 'a', 'dayGLANCE-5.19.0-mac.zip': 'b' });
    await release(dir, 'latest-linux.yml', { 'dayGLANCE-5.19.0-x86_64.AppImage': 'x', 'dayglance_5.19.0_amd64.deb': 'd' });
    expect(await verifyUpdateMetadata({ dir, feeds: ALL_FEED_FILES, version: '5.19.0' })).toEqual(['latest-linux-arm64.yml is missing']);
    await release(dir, 'latest-linux-arm64.yml', { 'dayGLANCE-5.19.0-arm64.AppImage': 'y', 'dayglance_5.19.0_arm64.deb': 'e' });
    expect(await verifyUpdateMetadata({ dir, feeds: ALL_FEED_FILES, version: '5.19.0' })).toEqual([]);
  });
});
