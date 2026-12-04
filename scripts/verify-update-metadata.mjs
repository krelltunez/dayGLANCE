#!/usr/bin/env node
// Checks that a desktop build, or an assembled release, carries update
// metadata an installed app can actually use. The rules are in
// update-metadata-lib.mjs; docs/desktop-auto-update.md says why they matter.
//
//   node scripts/verify-update-metadata.mjs --build [dir]     after electron-builder, on the build host
//   node scripts/verify-update-metadata.mjs --release <dir>   over the files about to be attached to a release
//
// --build checks the feed files this platform writes (dist-app by default) and
// that each packaged app knows its feed. --release checks all four feeds, and
// that every installer they name is in the directory under that exact name.
// Exits 1 on any problem: a release that fails this cannot update anyone.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ALL_FEED_FILES, FEED_FILES, verifyUpdateMetadata } from './update-metadata-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [mode, dirArg] = process.argv.slice(2);
if (!['--build', '--release'].includes(mode) || (mode === '--release' && !dirArg)) {
  console.error('usage: node scripts/verify-update-metadata.mjs --build [dir] | --release <dir>');
  process.exit(2);
}

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
const dir = resolve(dirArg || join(root, 'dist-app'));
const feeds = mode === '--release' ? ALL_FEED_FILES : FEED_FILES[process.platform] ?? [];
if (feeds.length === 0) {
  console.error(`no update feed is built on ${process.platform}`);
  process.exit(2);
}

const problems = await verifyUpdateMetadata({ dir, feeds, version, app: mode === '--build' });
if (problems.length > 0) {
  console.error(`Update metadata in ${dir} is not usable:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`Update metadata in ${dir} is consistent for v${version}: ${feeds.join(', ')}.`);
