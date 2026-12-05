#!/usr/bin/env node
// Keep the engine in step with the other GLANCE apps' copies (thingGLANCE,
// lastGLANCE, lifeGLANCE, dayGLANCE); the ALLOW list and PROJECTS are this
// repo's own.
//
// Fails on a deprecated package in a lockfile that has not been triaged yet,
// the way scripts/audit-check.mjs fails on an untriaged advisory.
//
// `npm ci` prints a deprecation only when it fetches the package's registry
// document, so a warm cache (every CI run, every laptop) hides them and a new
// one goes unseen until someone installs from scratch. This asks the registry
// directly instead: for every package version a lockfile pins, the abbreviated
// registry document says whether that version is deprecated. Nothing is
// installed. Optional packages for other platforms are checked too, though
// npm only warns about the ones it installs.
//
// Every entry in ALLOW names one exact version, why it stays, and a review
// date. An entry for a version no lockfile pins any more is stale and printed
// so the list shrinks; a past-due review date prints a nudge but does not
// fail, as in audit-check.
//
// Run with:  npm run audit:deprecated

import { readFileSync } from 'node:fs';
import path from 'node:path';

const ALLOW = {
  // glob 7 and the inflight it needs come from @electron/asar 3.4.1, which
  // app-builder-lib 26 pins exactly. asar 4 moves to glob 14, but only
  // electron-builder 27 (in alpha) takes it. See the glob advisory in
  // audit-check.mjs.
  'glob@7.2.3': {
    via: 'electron-builder: app-builder-lib, @electron/asar',
    reason: 'Build-only. Pinned by @electron/asar 3.4.1, which calls the callback API glob 14 removed.',
    review: '2026-12-31',
  },
  'inflight@1.0.6': {
    via: 'electron-builder: app-builder-lib, @electron/asar, glob 7',
    reason: 'Build-only. Goes with glob 7 (above).',
    review: '2026-12-31',
  },
  // electron-builder-squirrel-windows (a required peer of app-builder-lib)
  // uses temp, which needs rimraf 2's callback API. rimraf only reaches glob
  // for a path with wildcards, which temp's generated names never have, so the
  // override in package.json keeps that glob on 14.
  'rimraf@2.6.3': {
    via: 'electron-builder: electron-builder-squirrel-windows, temp',
    reason: 'Build-only. temp calls rimraf 2 with a callback; no newer temp drops it.',
    review: '2026-12-31',
  },
  // electron-updater 6 depends on lodash.isequal, deprecated in favour of
  // node:util's isDeepStrictEqual. electron-updater 7 (in alpha) drops it.
  'lodash.isequal@4.5.0': {
    via: 'electron-updater',
    reason: 'Ships in the direct-download desktop build (never the Mac App Store one) and still works; deprecated, not broken. Only electron-updater 7, in alpha, drops it.',
    review: '2026-12-31',
  },
  // ESLint 9 left support (eslint.org/version-support), so npm marks every 9.x
  // deprecated. The Obsidian plugin's lint is the rule set the community
  // directory's review is built on (eslint.config.mjs there), on
  // eslint-plugin-obsidianmd 0.4.2; 0.6.0 accepts ESLint 10. Moving both is
  // its own change, with its own new findings to settle.
  'eslint@9.39.5': {
    via: 'dayglance-obsidian-plugin (dev)',
    reason: 'Lint only, never in the plugin bundle. Waits on moving eslint-plugin-obsidianmd to 0.6.0 and ESLint 10 together.',
    review: '2026-12-31',
  },
};

// The app, the Stream Deck plugin and the Obsidian plugin, each from its own
// lockfile.
const PROJECTS = ['.', 'stream-deck-plugin', 'dayglance-obsidian-plugin'];

const REGISTRY = 'https://registry.npmjs.org/';
const CONCURRENCY = 16;

/** Every name@version a lockfile pins from the public registry. */
function pinned(dir) {
  const lock = JSON.parse(readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
  const out = new Map(); // "name@version" -> Set of lockfile paths
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (!key || entry.link || typeof entry.resolved !== 'string' || !entry.resolved.startsWith(REGISTRY)) continue;
    // The tarball URL names the real package, also under an alias.
    const name = decodeURIComponent(entry.resolved.slice(REGISTRY.length).split('/-/')[0]);
    const id = `${name}@${entry.version}`;
    const where = dir === '.' ? key : `${dir}: ${key}`;
    out.set(id, (out.get(id) ?? new Set()).add(where));
  }
  return out;
}

async function registryDoc(name) {
  const url = REGISTRY + name.replace('/', '%2f');
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/vnd.npm.install-v1+json' } });
      if (res.ok) return await res.json();
      if (res.status < 500 && res.status !== 429) throw new Error(`${res.status} ${res.statusText}`);
      if (attempt >= 4) throw new Error(`${res.status} ${res.statusText}`);
    } catch (err) {
      if (attempt >= 4) throw new Error(`Could not read ${name} from the registry: ${err.message}`, { cause: err });
    }
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

const all = new Map();
for (const dir of PROJECTS) {
  for (const [id, where] of pinned(dir)) {
    const seen = all.get(id) ?? new Set();
    for (const w of where) seen.add(w);
    all.set(id, seen);
  }
}

const byName = new Map(); // name -> versions
for (const id of all.keys()) {
  const at = id.lastIndexOf('@');
  const name = id.slice(0, at);
  byName.set(name, [...(byName.get(name) ?? []), id.slice(at + 1)]);
}

const present = new Map(); // "name@version" -> { message, where }
const names = [...byName.keys()];
let failed = null;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (names.length && !failed) {
    const name = names.pop();
    let doc;
    try {
      doc = await registryDoc(name);
    } catch (err) {
      failed = err;
      return;
    }
    for (const version of byName.get(name)) {
      const message = doc.versions?.[version]?.deprecated;
      if (message) present.set(`${name}@${version}`, { message, where: all.get(`${name}@${version}`) });
    }
  }
}));
if (failed) {
  console.error(failed.message);
  process.exit(2);
}

const today = new Date().toISOString().slice(0, 10);
const overdue = (r) => r && r < today;
const shortest = (where) => [...where].sort((a, b) => a.length - b.length)[0];

const allowed = [], untriaged = [];
for (const [id, e] of [...present].sort(([a], [b]) => a.localeCompare(b))) {
  (ALLOW[id] ? allowed : untriaged).push([id, e]);
}

console.log(`Checked ${all.size} package versions in ${PROJECTS.length} lockfile(s).`);

if (allowed.length) {
  console.log(`\nDeprecated, triaged (${allowed.length}):`);
  for (const [id, e] of allowed) {
    const ack = ALLOW[id];
    console.log(`  ${id}  (${ack.via})` + (overdue(ack.review) ? `  [review overdue: ${ack.review}]` : ''));
    console.log(`            npm: ${e.message}`);
    console.log(`            -> ${ack.reason}`);
  }
}

if (untriaged.length) {
  console.log(`\n[FAIL] Deprecated and not triaged (${untriaged.length}), review these:`);
  for (const [id, e] of untriaged) {
    console.log(`  ${id}  (${shortest(e.where)}${e.where.size > 1 ? ` and ${e.where.size - 1} more` : ''})`);
    console.log(`            npm: ${e.message}`);
  }
  console.log(
    '\nEach must be moved off (an update or an override), or added to ALLOW in\n' +
    'scripts/deprecation-check.mjs with where it comes from, a reason and a review date.',
  );
  process.exit(1);
}

const stale = Object.keys(ALLOW).filter((id) => !present.has(id));
if (stale.length) console.log(`\nNo longer present, remove from ALLOW: ${stale.join(', ')}`);

console.log(`\n[OK] No untriaged deprecations. (${allowed.length} triaged)`);
process.exit(0);
