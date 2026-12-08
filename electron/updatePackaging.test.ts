// The packaging half of in-app updates (docs/desktop-auto-update.md). Nothing
// in the pull-request path builds an installer, so what the release has to
// get right is pinned here: the feed the app is built with, the names the
// feed and the release assets must share, what the Mac App Store build must
// not contain, and the workflow steps that carry the feed to the release.

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_FEED_FILES, isGithubSafeName } from '../scripts/update-metadata-lib.mjs';
import { DEB_PACKAGE_NAME } from './appUpdaterDeb';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8');

function loadConfig(env: Record<string, string | undefined>) {
  const saved = { ...process.env };
  // undefined unsets: assigned, it would become the string "undefined".
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    delete require.cache[require.resolve('../electron-builder.config.cjs')];
    return require('../electron-builder.config.cjs');
  } finally {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

const direct = () => loadConfig({ DAYGLANCE_APP_ID: undefined });
const mas = () => loadConfig({ DAYGLANCE_APP_ID: 'com.dayglance' });
const pkg = JSON.parse(read('package.json'));

const expand = (pattern: string, vars: Record<string, string>) =>
  pattern.replace(/\$\{(\w+)\}/g, (_m, key: string) => vars[key] ?? `\${${key}}`);

describe('the feed the direct builds are built with', () => {
  it('is this repository’s GitHub releases', () => {
    expect(direct().publish).toEqual({ provider: 'github', owner: 'krelltunez', repo: 'dayGLANCE' });
  });

  it('is a folder on this machine only in a local rehearsal build, and never under CI', () => {
    expect(loadConfig({ DAYGLANCE_APP_ID: undefined, CI: undefined, DAYGLANCE_UPDATE_TEST_FEED: 'http://127.0.0.1:8765/' }).publish)
      .toEqual({ provider: 'generic', url: 'http://127.0.0.1:8765/' });
    expect(() => loadConfig({ DAYGLANCE_APP_ID: undefined, CI: 'true', DAYGLANCE_UPDATE_TEST_FEED: 'http://127.0.0.1:8765/' }))
      .toThrow(/never a CI build/);
    expect(() => loadConfig({ DAYGLANCE_APP_ID: undefined, CI: undefined, DAYGLANCE_UPDATE_TEST_FEED: 'https://example.com/feed/' }))
      .toThrow(/loopback/);
    // The store build has no feed whatever is set.
    expect(loadConfig({ DAYGLANCE_APP_ID: 'com.dayglance', CI: undefined, DAYGLANCE_UPDATE_TEST_FEED: 'http://127.0.0.1:8765/' }).publish).toBeNull();
  });

  it('ships the library that reads it: a dependency, not a dev dependency, at a fixed version', () => {
    // electron-builder packs `dependencies` only. In devDependencies the app
    // would build, install, and fail to load its updater.
    expect(pkg.dependencies['electron-updater']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.devDependencies['electron-updater']).toBeUndefined();
  });
});

describe('names the feed and the release assets share', () => {
  const vars = { productName: direct().productName, version: '5.19.0', ext: 'exe', arch: 'x86_64' };

  it('the Windows installer has no space for GitHub to rewrite, and keeps the name its assets have always had', () => {
    // electron-builder's default is "${productName} Setup ${version}.${ext}".
    // GitHub publishes that as dayGLANCE.Setup.5.19.0.exe while latest.yml,
    // written before the upload, says dayGLANCE-Setup-5.19.0.exe.
    const name = expand(direct().nsis.artifactName, vars);
    expect(name).toBe('dayGLANCE.Setup.5.19.0.exe');
    expect(isGithubSafeName(name)).toBe(true);
  });

  it('the AppImage name is one GitHub keeps too', () => {
    expect(isGithubSafeName(expand(direct().appImage.artifactName, { ...vars, ext: 'AppImage' }))).toBe(true);
  });

  it('the product name itself is safe, since every default artifact name starts with it', () => {
    expect(isGithubSafeName(direct().productName)).toBe(true);
  });
});

describe('the targets the updater can install', () => {
  const targets = (platform: string) => (direct()[platform].target as { target: string; arch?: string[] }[]);

  it('Windows builds the NSIS installer', () => {
    expect(targets('win').map((t) => t.target)).toContain('nsis');
  });

  it('macOS builds a zip for both architectures: the updater installs from the zip, never the dmg', () => {
    const zip = targets('mac').find((t) => t.target === 'zip');
    expect(zip?.arch).toEqual(expect.arrayContaining(['x64', 'arm64']));
  });

  it('Linux builds the AppImage for both architectures', () => {
    const appImage = targets('linux').find((t) => t.target === 'AppImage');
    expect(appImage?.arch).toEqual(expect.arrayContaining(['x64', 'arm64']));
  });

  it('Linux builds the .deb for both architectures, under the package name the updater looks for', () => {
    const deb = targets('linux').find((t) => t.target === 'deb');
    expect(deb?.arch).toEqual(expect.arrayContaining(['x64', 'arm64']));
    // The app decides it is the installed .deb by asking dpkg which package
    // owns its executable, and electron-builder names the package after
    // package.json. A rename of either without the other turns the .deb's
    // updater off without a word.
    expect(pkg.name).toBe(DEB_PACKAGE_NAME);
    expect(direct().deb?.packageName ?? direct().linux?.packageName ?? pkg.name).toBe(DEB_PACKAGE_NAME);
  });
});

describe('the Mac App Store build carries no updater', () => {
  it('has no feed written into it', () => {
    expect(mas().publish).toBeNull();
  });

  it('excludes the updater modules and the library from the package', () => {
    expect(mas().files).toEqual(expect.arrayContaining(['!dist-electron/appUpdater*', '!**/node_modules/electron-updater/**']));
    expect(direct().files.join('\n')).not.toContain('appUpdater');
    expect(direct().files.join('\n')).not.toContain('electron-updater');
  });

  // The exclusion is by file name, so it only holds while everything that
  // touches the updater is named appUpdater*, and nothing outside those files
  // needs them in order to load. A static import from main.ts would compile,
  // pass every direct-build test, and crash the store build at startup.
  const sources = fs.readdirSync(path.join(root, 'electron'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const staticImports = (source: string) =>
    [...source.matchAll(/^\s*(import|export)\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[2]);

  it('every module that imports electron-updater is one the store build excludes', () => {
    const users = sources.filter((f) => /['"]electron-updater['"]/.test(read(`electron/${f}`)));
    expect(users).toEqual(['appUpdater.ts']);
  });

  it('nothing outside the excluded modules imports them statically', () => {
    for (const file of sources.filter((f) => !f.startsWith('appUpdater'))) {
      const offending = staticImports(read(`electron/${file}`)).filter((spec) => /(^|\/)appUpdater/.test(spec));
      expect(offending, `${file} imports ${offending.join(', ')} statically`).toEqual([]);
    }
  });

  it('main.ts loads the updater dynamically, and treats its absence as the design', () => {
    const main = read('electron/main.ts');
    expect(main).toMatch(/import\('\.\/appUpdater\.js'\)/);
    expect(main).toMatch(/import type \{ AppUpdaterHandle \} from '\.\/appUpdater\.js'/);
  });

  it('the updater is exactly the appUpdater* modules the pattern excludes', () => {
    const excluded = sources.filter((f) => f.startsWith('appUpdater'));
    expect(excluded.sort()).toEqual(['appUpdater.ts', 'appUpdaterController.ts', 'appUpdaterDeb.ts']);
  });
});

describe('the release workflow carries the feed to the release', () => {
  const workflow = read('.github/workflows/release-desktop.yml');

  it('never lets electron-builder upload: with a feed configured, a tag build would try to', () => {
    const builds = workflow.split('\n').filter((line) => /run:.*build:electron/.test(line));
    expect(builds.length).toBeGreaterThan(0);
    for (const line of builds) expect(line, line.trim()).toContain('--publish never');
  });

  it('uploads the feed files with the installers', () => {
    expect(workflow).toContain('dist-app/latest*.yml');
    for (const feed of ALL_FEED_FILES) expect(feed).toMatch(/^latest.*\.yml$/);
  });

  it('checks the feed on each build host, and the assembled set before any draft exists', () => {
    const build = workflow.indexOf('verify-update-metadata.mjs --build');
    const upload = workflow.indexOf('actions/upload-artifact');
    const release = workflow.indexOf('verify-update-metadata.mjs --release artifacts');
    const draft = workflow.indexOf('softprops/action-gh-release');
    expect(build).toBeGreaterThan(-1);
    expect(build).toBeLessThan(upload);
    expect(release).toBeGreaterThan(upload);
    expect(release).toBeLessThan(draft);
  });

  it('still creates a draft: the feed goes live only when the release is published', () => {
    expect(workflow).toMatch(/draft:\s*true/);
  });
});
