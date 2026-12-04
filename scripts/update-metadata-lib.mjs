// The update metadata a desktop release must carry for installed apps to
// update themselves (docs/desktop-auto-update.md): what electron-builder
// writes beside the installers, and the checks that it is all there and all
// agrees. No dependencies, so the release job can run it on a bare checkout.
//
// The in-app updater downloads `latest*.yml` from the newest GitHub release,
// then the installer that file names, and refuses it unless its size and
// sha512 match. So a release is only updatable when every name in the feed is
// the name of an asset on the release, byte for byte: GitHub rewrites an
// uploaded name it does not like (a space becomes a dot), and the feed, which
// was written before the upload, would then point at nothing.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The feed files each build host writes. */
export const FEED_FILES = {
  win32: ['latest.yml'],
  darwin: ['latest-mac.yml'],
  linux: ['latest-linux.yml', 'latest-linux-arm64.yml'],
};

export const ALL_FEED_FILES = Object.values(FEED_FILES).flat();

/**
 * What each feed has to name for its updater to find a file it can install:
 * the NSIS installer on Windows; a zip for each architecture on macOS (the
 * macOS updater installs from the zip, never the dmg); on Linux, for the
 * feed's architecture, the AppImage (which replaces itself) and the .deb
 * (which an installed .deb downloads and hands to apt).
 */
export const REQUIRED_FILES = {
  'latest.yml': [{ what: 'the Windows installer (.exe)', test: (url) => /\.exe$/.test(url) }],
  'latest-mac.yml': [
    { what: 'the Apple silicon zip (-arm64-mac.zip)', test: (url) => /-arm64-mac\.zip$/.test(url) },
    { what: 'the Intel zip (-mac.zip)', test: (url) => /-mac\.zip$/.test(url) && !/-arm64-mac\.zip$/.test(url) },
  ],
  'latest-linux.yml': [
    { what: 'the x64 AppImage', test: (url) => /\.AppImage$/.test(url) && !/arm64/.test(url) },
    { what: 'the x64 .deb (_amd64.deb)', test: (url) => /_amd64\.deb$/.test(url) },
  ],
  'latest-linux-arm64.yml': [
    { what: 'the arm64 AppImage', test: (url) => /arm64\.AppImage$/.test(url) },
    { what: 'the arm64 .deb (_arm64.deb)', test: (url) => /_arm64\.deb$/.test(url) },
  ],
};

/** A name GitHub keeps as uploaded. Anything else it rewrites, and the feed would no longer match the asset. */
export function isGithubSafeName(name) {
  return /^[0-9A-Za-z._-]+$/.test(name);
}

function scalar(raw) {
  const value = raw.trim();
  const quoted = /^'(.*)'$/.exec(value) || /^"(.*)"$/.exec(value);
  return quoted ? quoted[1] : value;
}

/**
 * Reads the fields of an electron-builder update file that matter here:
 * `version`, `path`, and each entry of `files` (url, sha512, size). Not a
 * YAML parser: it reads the one shape electron-builder writes, and the test
 * holds it to a real parser's reading of real output.
 */
export function parseUpdateInfo(text) {
  const info = { version: null, path: null, files: [] };
  let inFiles = false;
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const top = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (top) {
      inFiles = top[1] === 'files';
      current = null;
      if (top[1] === 'version') info.version = scalar(top[2]);
      if (top[1] === 'path') info.path = scalar(top[2]);
      continue;
    }
    if (!inFiles) continue;
    const item = /^\s*-\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    const prop = item || /^\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (item) {
      current = {};
      info.files.push(current);
    }
    if (prop && current) current[prop[1]] = prop[1] === 'size' ? Number(scalar(prop[2])) : scalar(prop[2]);
  }
  return info;
}

/** sha512 of a file, base64, as the feed records it. */
export function sha512Base64(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('base64')));
  });
}

/**
 * Checks one feed file against the directory it sits in. Returns the problems
 * found, each a sentence; an empty list means an app reading this feed can
 * download and verify what it names.
 */
export async function verifyFeedFile({ dir, name, version, hash = true }) {
  const problems = [];
  const feedPath = join(dir, name);
  if (!existsSync(feedPath)) return [`${name} is missing`];
  const info = parseUpdateInfo(readFileSync(feedPath, 'utf-8'));

  if (version && info.version !== version) {
    problems.push(`${name} is for version ${info.version}, not ${version}`);
  }
  if (info.files.length === 0) problems.push(`${name} names no files`);
  if (info.path && !info.files.some((f) => f.url === info.path)) {
    problems.push(`${name} has path ${info.path}, which is not one of its files`);
  }

  for (const file of info.files) {
    if (!file.url) { problems.push(`${name} has an entry with no url`); continue; }
    if (!isGithubSafeName(file.url)) {
      problems.push(`${name} names "${file.url}", which GitHub would rename on upload`);
    }
    const artifact = join(dir, file.url);
    if (!existsSync(artifact)) { problems.push(`${name} names ${file.url}, which is not here`); continue; }
    const size = statSync(artifact).size;
    if (file.size !== size) problems.push(`${name} says ${file.url} is ${file.size} bytes; it is ${size}`);
    if (hash) {
      const actual = await sha512Base64(artifact);
      if (actual !== file.sha512) problems.push(`${name} has the wrong sha512 for ${file.url}`);
    }
  }

  for (const required of REQUIRED_FILES[name] ?? []) {
    if (!info.files.some((f) => f.url && required.test(f.url))) {
      problems.push(`${name} does not name ${required.what}`);
    }
  }
  return problems;
}

/** The resources directory of each app electron-builder left unpacked in its output directory. */
export function findAppResourceDirs(dir) {
  const found = [];
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const sub = join(dir, entry.name);
    if (entry.name.endsWith('-unpacked')) {
      found.push(join(sub, 'resources'));
    } else if (entry.name === 'mac' || entry.name.startsWith('mac-')) {
      for (const app of readdirSync(sub).filter((n) => n.endsWith('.app'))) {
        found.push(join(sub, app, 'Contents', 'Resources'));
      }
    }
  }
  return found;
}

/**
 * The packaged app has to know its feed: resources/app-update.yml, which
 * electron-builder writes from the `publish` option. Without it the updater
 * cannot start, and the app says nothing about it.
 */
export function verifyAppFeedConfig(dir, expected = { provider: 'github', owner: 'krelltunez', repo: 'dayGLANCE' }) {
  const problems = [];
  const resourceDirs = findAppResourceDirs(dir);
  if (resourceDirs.length === 0) return [`no unpacked app under ${dir} to check for app-update.yml`];
  for (const resources of resourceDirs) {
    const file = join(resources, 'app-update.yml');
    if (!existsSync(file)) { problems.push(`${file} is missing: this build would not update itself`); continue; }
    const text = readFileSync(file, 'utf-8');
    for (const [key, value] of Object.entries(expected)) {
      const line = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(text);
      if (!line || scalar(line[1]) !== value) problems.push(`${file} has ${key} ${line ? scalar(line[1]) : '(none)'}, expected ${value}`);
    }
  }
  return problems;
}

/**
 * Everything, for one directory.
 *  - `feeds`: the feed files that must be present (a build host's own, or all
 *    four for the assembled release).
 *  - `app`: also check the unpacked apps carry their feed (a build host only).
 */
export async function verifyUpdateMetadata({ dir, feeds, version, app = false, hash = true }) {
  const problems = [];
  for (const name of feeds) problems.push(...await verifyFeedFile({ dir, name, version, hash }));
  if (app) problems.push(...verifyAppFeedConfig(dir));
  return problems;
}
