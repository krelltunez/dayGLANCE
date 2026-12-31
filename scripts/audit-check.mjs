#!/usr/bin/env node
// Filtered `npm audit` — surfaces only advisories we have NOT already triaged.
//
// npm's own CLI can't ignore specific advisories, so this wraps
// `npm audit --json` and applies an explicit, reviewed allowlist. Every entry
// has a disposition, a reason, and a review date:
//
//   - 'defer'  : a real issue we intend to fix later (printed as a reminder)
//   - 'accept' : dev/build-only, no clean fix, negligible real risk (suppressed)
//
// Anything NOT in the list is treated as NEW and fails the check (exit 1), so a
// genuinely new vulnerability still gets attention instead of hiding in the
// dev-tooling noise. Past-due review dates print a nudge but do not fail.
//
// Run with:  npm run audit
//
// It audits every lockfile in the repo (the app's, the Stream Deck plugin's
// and the Obsidian plugin's) from the lockfiles alone (--package-lock-only),
// so the plugins need no install. All of these are build/dev-time only (bundler, linter, desktop packager) and
// never ship to users or the Docker runtime — see the reasons below.

import { spawnSync } from 'node:child_process';

const ACK = {
  // GHSA-mh99-v99m-4gvg (brace-expansion) was accepted here while no in-major
  // patch existed. Its bypass advisory (GHSA-rgw5-rvv9-x895) shipped in-major
  // fixes for BOTH (1.1.18 / 2.1.4 / 5.0.9), now forced via package.json
  // per-major overrides — so both advisories are FIXED, not acknowledged.
  //
  // GHSA-frvp-7c67-39w9 (@hono/node-server serve-static path traversal, via
  // @modelcontextprotocol/node) is FIXED the same way: the SDK pins ^1.19.9,
  // the fix landed in 2.0.5, and a package.json override forces it. The
  // SDK only imports getRequestListener (verified compatible across the major;
  // the vulnerable serve-static subpath was never even loaded), so drop the
  // override when @modelcontextprotocol/node's own range moves to ^2.
  //
  // RUNTIME COROLLARY of that override: @hono/node-server 2.x imports
  // "hono/ws" at module load, and hono is only its PEER dependency — npm
  // installs it in dev, but electron-builder's production-dependency walker
  // does not collect peer-installed packages into app.asar, which crashed
  // every packaged build at startup (ERR_MODULE_NOT_FOUND: hono). That is why
  // "hono" is a DIRECT dependency in package.json — do not remove it as
  // unused while the override keeps @hono/node-server on 2.x.
  //
  // GHSA-rmxm-3fg6-px4f (@hono/node-server serveStatic decodes the path twice,
  // published 2026-10-28) is FIXED the same way: the override's floor is now
  // >=2.1.3, and >=2.1.6 for GHSA-qv5m-9pm6-hqp3 and GHSA-jpvv-r467-5p4w
  // (an unhandled ECONNRESET during a WebSocket upgrade; a backslash read as a
  // path separator), seen 2026-11-13. The five hono advisories of the same day
  // (GHSA-4m76-xfj5-7975, GHSA-h7mg-cq63-vhpq, GHSA-46wx-v44x-9hh2,
  // GHSA-4h7h-rv7c-7m2v, GHSA-3gg2-335m-rxc6: mount(), RegExpRouter, csrf(),
  // validator('form') and the css helper, none of which the SDK's request
  // listener loads) are FIXED by the direct dependency's floor, ^4.13.16.
  // GHSA-fchq-xxfc-3c5m (the AWS Lambda adapters trust the Host header, seen
  // 2026-12-23; those adapters are not used here either) raised it to ^4.13.28.
  // GHSA-3cmx-xjww-583x and GHSA-9jhj-wvmw-cfx5 (i18next-http-backend
  // query injection through lng, and a protocol-relative URL from ns) are gone
  // with the package: it loaded translations over HTTP for one day in June
  // 2026 (189a11f6), until they were bundled at build time (d7f1ebe6), and
  // nothing has imported it since.
  //
  // The vite 5 dev-server advisories (GHSA-fx2h-pf6j-xcff, GHSA-4w7w-66w2-5vf9,
  // GHSA-rq7h-c2jc-7f22, GHSA-9jrq-w75r-8gcw), the launch-editor ones it pulled
  // in (GHSA-v6wh-96g9-6wx3, GHSA-587h-7wmj-h5pm, GHSA-698v-4r3x-3vcv,
  // GHSA-r825-w8mm-5pxw) and esbuild's (GHSA-67mh-4wv8-2f99) were deferred here
  // until the vite 5 -> 8 upgrade. They are FIXED by it: vite 8.3.5 is patched,
  // and it builds with rolldown, so esbuild is no longer in the tree.
  //
  // GHSA-vfj7-8cjw-p6xm (braces), GHSA-ch52-4w7c-c8xp (http-cache-semantics),
  // GHSA-gcqx-w48m-w2h4 (deepmerge), GHSA-hp3w-g68c-fv3c (sprintf-js) and
  // GHSA-fc5q-39xc-vjpf (picomatch) were accepted here with no patched
  // release. By 2026-12-04 the registry no longer reports any of them for the
  // versions installed (braces 3.0.3, http-cache-semantics 4.2.0, deepmerge
  // 4.3.1, sprintf-js 1.1.3, picomatch 4.0.7): withdrawn upstream, so dropped.

  // Published 2026-10-06. GHSA-68fv-2mgg-jv7q (source-map-js, via postcss) is
  // FIXED by the package.json override to ^1.2.2 (postcss 8.5 asks for
  // ^1.2.1, so the pin is in-major). GHSA-rj75-hqrm-r3gf (postcss-selector-
  // parser, via tailwindcss 3) was accepted here until 6.1.5 brought the fix
  // into the ^6 Tailwind 3 asks for; it is FIXED in-range by 6.1.6 (the built
  // stylesheet is byte-identical).
  //
  // GHSA-mrhx-c7xc-m3w5 (zod, published 2026-10-23) is FIXED: the zod that
  // ships (MCP server, intents) is on ^4.6.7, and the only zod 3 copies came
  // from jimp, an unused devDependency (it made the iOS icons once, ad hoc),
  // now removed; scripts/gen-ios-icons.sh does that job with macOS's sips.
  // GHSA-x562-297c-g43g (electron), published the same day, is FIXED by the
  // move to ^43.7.6; GHSA-jr5w-w6x2-84p9 (electron, high, the compromised
  // eMudhra intermediates), published hours later, by ^43.8.1 (43.8.3 resolved).
  //
  // GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c (glob) and GHSA-g3hv-75wg-m249,
  // GHSA-c859-jr93-m5j4 (minimatch), all build/dev-only, are FIXED by
  // package.json overrides to glob ^14.0.6 under workbox-build and minimatch
  // ^11.0.10 for the 9 and 10 lines (app-builder-lib, @electron/universal and
  // glob itself). Verified: the precache list, the app.asar file list
  // and eslint's findings are the same before and after.
  // Four more glob advisories, seen 2026-12-31 (GHSA-c2rc-mfgr-7g6v,
  // GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3), are FIXED by
  // raising the workbox-build and rimraf overrides to ^15.0.20: glob 14 has
  // fixes for the first two only. Both callers use calls glob 15 still has
  // (globSync, hasMagic), and the precache list is the same.
  // The same day's js-yaml GHSA-2xrw-5p2q-h55j is FIXED by the override's floor,
  // ^4.3.3, and four ws ones (GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr,
  // GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525) by ^8.23.4 here and in the Stream
  // Deck plugin, whose committed bin/plugin.js bundles ws: rebuild it with ws.
  //
  // Published 2026-12-01, build-only (`npm ls tar --omit=dev` finds none), and
  // fixed only a major above what its parents depend on. The same day's
  // cross-spawn, terser and ws advisories are FIXED in-range (7.1.2, 5.51.4,
  // 8.23.1); ws ships in the desktop app, so package.json now asks for ^8.23.0.
  // glob, published 2026-12-04: an absolute `ignore` pattern is skipped when
  // the root or cwd path contains braces. Every glob up to 14.0.5 is affected,
  // and the copies the build and lint tools call directly are on 14.0.6 or
  // later. What is left is the glob 7 inside @electron/asar 3.4.1, which
  // app-builder-lib pins exactly (still so in 26.18.0, its latest). asar calls
  // glob 7's callback API, which glob 14 does not have, so an override would
  // break packaging; asar 4 uses glob 14 but is ESM-only.
  // The glob under temp's rimraf 2 (electron-winstaller, the Windows
  // installer step) is overridden to 14: rimraf 2 only globs a path that has
  // wildcards and does not exist, and temp names its own paths. Revisit when
  // electron-builder moves to asar 4.
  // GHSA-rwwr-mcmf-whxp (plist, published 2026-12-21) was deferred here. By
  // 2026-12-29 the registry no longer reports it for the version installed
  // (3.1.0), so it is dropped.
  'GHSA-25mm-r35j-6hgm': {
    disposition: 'accept', pkg: 'tar (via electron-builder: app-builder-lib, @electron/rebuild node-gyp)',
    reason: "A synchronous unpack that hits a failing entry never completes. Only the desktop packager unpacks, and only Electron's and node-gyp's own downloads on the build machine; at worst a build hangs. Affects 7.5.22 up to 8: fixed in 8.0, a major above the ^7 their parents ask for (7.5.21 predates the bug, but pinning the packager's tar back would undo its later fixes).",
    review: '2026-12-31',
  },
  // tar, eight more, published 2026-12-02: symlink and linkpath escapes from
  // the extraction directory, and a deadlocking extract. Every 7.x is affected
  // by some of them and only tar 8 fixes them. Deferred, not forced with an
  // override: tar 8 is a rewrite in which extract() without `file` returns a
  // Promise instead of a stream, and node-gyp (via @electron/rebuild) pipes its
  // header download into exactly that stream, so the packager's native-module
  // rebuild would break. Revisit when electron-builder and node-gyp depend on
  // tar 8. By 2026-12-29 node-gyp 13.2.0 and the electron-builder 27 alphas do;
  // electron-builder's stable line (26.18.1) still asks for ^7.5.7, and
  // @electron/rebuild 4.2.1 for node-gyp 12.
  // Ten more joined them 2026-12-03 (PAX header parsing and injection, name
  // differentials, memory and CPU exhaustion, a crash on a zstd header), also
  // fixed only in tar 8; the same day's GHSA-ph3c-p786-j4rp is FIXED in-range
  // by 7.5.24. GHSA-9239-v992-p74f, found 2026-12-05 (an allocation that
  // bypasses maxDecompressionRatio), is fixed only in tar 8 too. So are
  // GHSA-5qxq-cgm8-6j7r and GHSA-343g-5v7x-x325, found 2026-12-07: a deep or
  // uncapped symlink linkpath drives quadratic work in the async extract's path
  // reservation until the process runs out of memory. Four more, found
  // 2026-12-29, are fixed only later in the tar 8 line: quadratic work
  // re-encoding a header, and three archives that tar reads differently from
  // other programs (GNU sparse blocks, a PAX key with leading whitespace, an
  // 8-digit checksum).
  // Six more, found 2026-12-30, are fixed only in tar 8 as well (by 8.0.5):
  // quadratic work on a path of repeated `c:` roots, and five more archives
  // that tar reads differently from other programs (PAX and ustar headers, a
  // refused header's body, a file named with a trailing slash).
  // The same day's GHSA-q375-c72j-q2hj (low) is fixed only after 8.2.0: packing
  // on Windows can leave a drive root in an entry's path. An override to tar 8
  // therefore has to be 8.2.1 or later.
  ...Object.fromEntries([
    'GHSA-mhqm-9wj8-w7r4', 'GHSA-jmj2-9c5q-vw73', 'GHSA-hqgx-p3r3-2cfg', 'GHSA-gvrf-jx37-rjv5',
    'GHSA-6wwr-g865-f46r', 'GHSA-4pf9-5fpx-xmr6', 'GHSA-3wwj-8j6r-q339', 'GHSA-98v3-7xjr-fg83',
    'GHSA-wpwg-r92p-fjjh', 'GHSA-rgjp-p5j7-w36x', 'GHSA-qv2w-fc3h-pm27', 'GHSA-p96f-8xj2-g85p',
    'GHSA-mpg7-vg3p-wc3m', 'GHSA-ffhw-4r4q-5cwv', 'GHSA-7c32-79xj-j3jp', 'GHSA-72fp-85cc-g945',
    'GHSA-xm6h-2993-3ch9', 'GHSA-9hmx-4f52-v64x', 'GHSA-9239-v992-p74f',
    'GHSA-5mp5-f8vr-fwgg', 'GHSA-qm2x-gh7j-rqqf', 'GHSA-8282-h5g3-523j', 'GHSA-844h-fxvq-x544',
    'GHSA-p4w4-63wp-74wq', 'GHSA-fv35-hr65-fh5c', 'GHSA-q375-c72j-q2hj',
    'GHSA-5qxq-cgm8-6j7r', 'GHSA-343g-5v7x-x325',
    'GHSA-5vw7-xqq4-x9hg', 'GHSA-hjrx-998g-jwmr', 'GHSA-9pfw-68pj-348w', 'GHSA-2h56-6pjq-xv8m',
  ].map((id) => [id, {
    disposition: 'defer', pkg: 'tar (via electron-builder: app-builder-lib, @electron/rebuild node-gyp)',
    reason: "A crafted archive can place links outside the extraction directory, forge entry attributes, or hang or crash the extract. Build-only (`npm ls tar --omit=dev` finds none): the desktop packager extracts only Electron's own download and node-gyp the Node headers, both from their publishers over HTTPS and checked against SHA-256 sums. Fixed only in tar 8, which the packager's tools cannot take yet (see above).",
    review: '2026-12-31',
  }])),
};

const PROJECTS = ['.', 'stream-deck-plugin', 'dayglance-obsidian-plugin'];

// Collapse the per-package vulnerability lists into unique advisories.
const present = new Map(); // id -> { severity, title, pkgs:Set }
for (const dir of PROJECTS) {
  const res = spawnSync('npm', ['audit', '--json', '--package-lock-only'], { cwd: dir, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  let data;
  try {
    data = JSON.parse(res.stdout);
  } catch {
    console.error(`Could not parse \`npm audit --json\` output in ${dir}:\n` + (res.stderr || res.stdout));
    process.exit(2);
  }
  const where = dir === '.' ? '' : `${dir}: `;
  for (const [pkg, info] of Object.entries(data.vulnerabilities ?? {})) {
    for (const v of info.via ?? []) {
      if (typeof v !== 'object') continue;
      const id = (v.url ?? '').split('/').pop() || v.title;
      if (!id) continue;
      const e = present.get(id) ?? { severity: v.severity, title: v.title, pkgs: new Set() };
      e.pkgs.add(where + (v.name ?? pkg));
      present.set(id, e);
    }
  }
}

const today = new Date().toISOString().slice(0, 10);
const rank = { critical: 4, high: 3, moderate: 2, low: 1, info: 0 };
const overdue = (r) => r && r < today;
const line = (id, e) =>
  `  [${String(e.severity || '?').padEnd(8)}] ${id}  (${[...e.pkgs].join(', ')})\n` +
  `            ${e.title || ''}`;

const unacked = [], deferred = [], accepted = [];
for (const [id, e] of present) {
  const ack = ACK[id];
  if (!ack) unacked.push([id, e]);
  else if (ack.disposition === 'defer') deferred.push([id, e, ack]);
  else accepted.push([id, e, ack]);
}

if (deferred.length) {
  console.log(`\nDeferred — intend to fix (${deferred.length}):`);
  for (const [id, e, ack] of deferred) {
    console.log(line(id, e));
    console.log(`            -> ${ack.reason}` + (overdue(ack.review) ? `  [review overdue: ${ack.review}]` : ''));
  }
}

if (accepted.length) {
  console.log(`\nAccepted — dev/build-only, no clean fix (${accepted.length}, suppressed):`);
  for (const [id, , ack] of accepted) {
    console.log(`  ${id} (${ack.pkg})` + (overdue(ack.review) ? `  [review overdue: ${ack.review}]` : ''));
  }
}

// An entry for an advisory that is no longer present is stale: say so, so the
// list does not keep vouching for something that is gone.
const stale = Object.keys(ACK).filter((id) => !present.has(id));
if (stale.length) console.log(`\nNo longer present, remove from the ACK list: ${stale.join(', ')}`);

if (unacked.length) {
  unacked.sort((a, b) => (rank[b[1].severity] || 0) - (rank[a[1].severity] || 0));
  console.log(`\n[FAIL] NEW / untriaged advisories (${unacked.length}) — review these:`);
  for (const [id, e] of unacked) console.log(line(id, e));
  console.log(
    `\nEach must be fixed, or added to the ACK list in scripts/audit-check.mjs\n` +
    `with a disposition, reason, and review date once triaged.`,
  );
  process.exit(1);
}

console.log(`\n[OK] No untriaged advisories. (${deferred.length} deferred, ${accepted.length} accepted)`);
process.exit(0);
