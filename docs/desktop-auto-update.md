# Desktop in-app updates

The direct-download desktop builds update themselves: they find a newer
release on GitHub, download it in the background, and install it when the app
restarts or quits. Before this, a desktop user was told a version existed and
had to download and run the installer by hand, which on Windows meant doing
that for every release.

This is the design, the rules that are load-bearing, and what a release has
to carry for it to work. dayGLANCE is the first GLANCE app to have it; the
last section is what porting it to another one involves.

## What the user sees

- **Automatic (the default).** About 15 seconds after launch, and every six
  hours after that, the app asks GitHub for the latest release. A newer one is
  downloaded in the background. When it is ready, the Settings button gets its
  red dot and **Settings › About & Help** offers **Restart to update**. The
  user does not have to press it: the update also installs the next time the
  app quits. On Windows and macOS the tray icon's menu gains "Restart to
  update" too, for someone whose window stays closed to the tray.
- **Download updates automatically, off.** The app still checks and still
  says a version exists, but fetches nothing until the user presses
  **Download update**.
- **A `.deb`** is the same up to the install. It belongs to the system's
  package manager, so the app downloads the new package and hands it to `apt`,
  which asks for the user's password. That happens when the user presses
  **Restart to update** (or the tray item) and never on quit: a password
  prompt appearing as the app closes is one nobody expects. Dismissing the
  prompt changes nothing; the update stays ready.
- **Check for updates** runs a check on demand and says "up to date" or what
  it found. A failure of something the user asked for is shown, with one line
  of the reason and a link to the release page. A failure of a check the app
  made on its own is logged and not shown (a laptop opened offline is not an
  error to report); it is retried after 15 minutes instead of six hours.

## Which builds

| Build | Updates itself | Why |
|---|---|---|
| Windows (NSIS installer) | yes | per-user install, no elevation needed |
| macOS, direct (dmg/zip) | yes | signed and notarized; installs from the zip |
| Linux AppImage | yes | one file the user owns, replaced in place |
| Linux .deb | yes, with the system's password prompt | downloaded by the app, installed by `apt` through `pkexec`, on request only |
| Linux, anything else (an unpacked directory, a repackaged build) | no | nothing the app can safely replace |
| Mac App Store | no, and the code is not in the build | the store delivers updates and allows no other mechanism |
| Web, Docker, mobile | no | not installers |

The builds that do not update themselves keep the notice they have always
had: a look at the latest GitHub release, shown in Settings › About with a
link (`src/versionCheck.js`). The Mac App Store build shows neither.

## The pieces

| Where | What |
|---|---|
| `electron/appUpdaterController.ts` | Every decision, with no Electron import: which builds update (`updateMode`), the state machine (`reduceUpdate`), and the controller that is the only caller of the library. Tested with a scripted updater. |
| `electron/appUpdater.ts` | Binds the controller to `electron-updater`, the IPC channels (`updater:*`, main window only), the schedule, and the quit handshake. |
| `electron/appUpdaterDeb.ts` | The `.deb`: whether this is one (asked of dpkg), and the install through `apt` behind `pkexec`. No Electron import. |
| `electron/main.ts` | Loads `appUpdater.js` dynamically, lends it the main window and the settings file, and adds the tray item. |
| `electron/backgroundMode.ts` | `autoDownloadUpdates` in `desktop-settings.json` (default on). |
| `electron/preload.ts` | `window.electronAPI.updater`. |
| `src/hooks/useAppUpdates.js` | The page's side: mirrors the snapshot, and decides between the updater and the release notice. Feeds `updateInfo`, which the Settings dot already read. |
| `src/components/DesktopUpdateSection.jsx` | Settings › About: the notice for each state, the check, the switch. |
| `electron-builder.config.cjs` | `publish` (the feed), `nsis.artifactName`, and the Mac App Store exclusions. |
| `scripts/update-metadata-lib.mjs`, `scripts/verify-update-metadata.mjs` | The release-side check, run by CI. |
| `.github/workflows/release-desktop.yml` | Verifies and uploads the feed files with the installers. |

The library is [electron-updater](https://www.electron.build/auto-update),
reading GitHub releases. Its integrity check is the sha512 in the feed file:
a download that does not match is refused. On macOS, Squirrel additionally
requires the new build to carry the same code signature as the running one.
The Windows build is not code signed, so there the sha512 over HTTPS from
GitHub is the whole check; signing the Windows build would add a publisher
check with no code change (electron-builder writes `publisherName` into the
app's feed config, and the updater then enforces it).

## The release side

The updater reads `latest*.yml` from the release GitHub marks as **latest**,
then downloads the installer that file names. electron-builder writes those
files beside the installers at build time:

| File | For |
|---|---|
| `latest.yml` | Windows |
| `latest-mac.yml` | macOS, both architectures |
| `latest-linux.yml` | Linux x64 |
| `latest-linux-arm64.yml` | Linux arm64 |

Rules, each of which has bitten some project that shipped an updater:

- **The feed files are release assets.** A release published without them
  cannot update anyone. CI uploads them with the installers, plus the
  `.blockmap` files that let an update download only the changed blocks.
- **The names in the feed must be the names of the assets, byte for byte.**
  The feed is written before the upload, and GitHub rewrites an uploaded name
  it does not like: electron-builder's default `dayGLANCE Setup 5.18.1.exe`
  is published as `dayGLANCE.Setup.5.18.1.exe` while the feed says
  `dayGLANCE-Setup-5.18.1.exe`. `nsis.artifactName` now produces the dotted
  name directly, which is also the name the assets have always had, so
  download links did not change. **Never rename an asset on a release, and
  never replace one**: the feed records its size and checksum.
- **Drafts are invisible, so the release goes live when it is published.**
  The existing sequence (CI drafts, a person publishes last) is exactly right
  and has not changed.
- **The release marked "latest" must be a desktop release.** The updater asks
  GitHub for the latest release and looks for the feed there. Anything else
  published into this repository (an Android-only release, say) must have
  **Set as the latest release** unticked, or every desktop app's check fails
  until the next desktop release. Failing is quiet and recoverable (below),
  but it is still a period with no updates.
- **electron-builder must not upload.** Now that a feed is configured, a tag
  build would try to publish on its own; the workflow passes
  `--publish never` and the release job attaches the files.

`scripts/verify-update-metadata.mjs` holds a build to all of that. `--build`
runs on each build host after electron-builder: the feed files that platform
writes exist, every file they name exists under a name GitHub keeps, sizes and
checksums match, the version is `package.json`'s, the feed names something the
platform's updater can install (a zip per architecture on macOS; on Linux the
AppImage and the `.deb` of the feed's architecture), and the packaged app
contains `app-update.yml`. `--release` runs
over the assembled artifacts before the draft is created and requires all four
feeds. Either failing stops the workflow.

## Rules that are load-bearing

- **The Mac App Store build contains no updater.** Not gated at run time:
  absent. `electron-builder.config.cjs` excludes `dist-electron/appUpdater*`
  and `node_modules/electron-updater` and writes no feed when
  `DAYGLANCE_APP_ID` marks a store build, and `main.ts` loads the module with
  a dynamic `import()` whose "module not found" is the design. So everything
  that touches the updater lives in a file named `appUpdater*`, and nothing
  else may import those statically: that would compile, pass every
  direct-build test, and crash the store build at launch.
  `electron/updatePackaging.test.ts` guards both, and
  `scripts/verify-mas-compileout.mjs` asserts it against a built artifact.
- **A downloaded update stays ready.** The background checks keep running
  while an update waits. They must not take the Restart button away, whether
  they find the same version, nothing, or fail.
- **A failure is shown only when the user asked.** A background check that
  fails returns to where it was. A background download that fails falls back
  to offering the update, so the next step is the user's and its failure is
  then shown.
- **On macOS a restart waits for Squirrel.Mac, and its failure is shown.**
  electron-updater reports the update downloaded as soon as the zip is on
  disk, then hands it to Squirrel.Mac (Electron's own autoUpdater), which
  fetches it from a loopback server, checks its code signature against the
  running app's and stages it. Only then can `quitAndInstall` restart; before
  that the library's call just waits, and after a Squirrel error it waits for
  ever, so the Restart button did nothing. That is what a locally built app
  (`npm run build:electron` without `CSC_LINK`, so signed ad hoc) does with
  every release: an ad hoc signature can be satisfied by no other build, so
  Squirrel refuses them all. A release build updates from a release. The controller listens to
  Squirrel too (`stager`): a press before it is done shows "Installing…" and
  restarts when it is; a press after it failed asks it again; a failure while
  the user waits, or no restart within `STAGE_WAIT_MS`, goes back to ready
  with the reason and the release link. Squirrel's own log is
  `~/Library/Caches/com.dayglance.app.ShipIt/ShipIt_stderr.log`.
- **A feed that does not answer falls back to the release notice.** While the
  last check got no answer (`checkFailed`), the page runs the old notice as
  well. A broken feed then costs the in-app install, not the news that a
  version exists. Without this, a release published without its feed files
  would silence every updating app.
- **The quit for an update is announced by Electron, not assumed.** The main
  window hides instead of closing on macOS, and on Windows while "keep
  running" is on. `appUpdater.ts` sets `isQuitting` from Electron's
  `before-quit-for-update` event, which fires when the quit really starts. On
  macOS the windows are closed *before* `before-quit`, so without it the
  window would hide and the app would never quit. It is not set before
  calling `quitAndInstall`, which can decline without throwing.
- **On Linux the kind of install is established, not read from the app's
  files.** electron-updater picks its Linux class from
  `resources/package-type`, which the deb target writes into the directory
  the AppImage is built from as well, so nothing in the app's own files says
  which one is running. `updateMode` decides from outside: the `APPIMAGE`
  environment variable is an AppImage; otherwise `dpkg-query -S` on the
  running executable answering with the `dayglance` package is the installed
  `.deb`; anything else does not update itself. `appUpdater.ts` then
  constructs the class by name.
- **A `.deb` is installed by this code, not by the library, and only when the
  user asks.** electron-updater checks, downloads and verifies; its own
  install is not used, because it runs synchronously (the app freezes behind
  the password prompt) and through a shell. `appUpdaterDeb.ts` runs
  `pkexec apt-get install -y <file>` asynchronously, arguments as arguments.
  `apt-get` because it is what the README installs the `.deb` with, it
  resolves a dependency a new version gained, and when it cannot it refuses
  before changing anything. `autoInstallOnAppQuit` is off for a `.deb`, and
  the snapshot says so (`installsOnQuit: false`), which is what changes the
  wording on the page.
- **What runs as root is checked and found by rules of its own.** The file is
  hashed against the release's checksum again immediately before it is handed
  to `apt`: it has been in the user's cache directory since the download was
  verified. `pkexec`, `apt-get` and `dpkg-query` are looked for in a fixed
  list of system directories and never on `PATH`, so a directory the user can
  write to cannot supply the program that asks for their password.
- **A dismissed password prompt is not a failure.** `pkexec` exits 126 for
  it; the update goes back to ready with nothing reported. A real failure
  (no agent to show the prompt, `apt` refusing) also leaves it ready, with
  one line of the reason beside the Restart button.
- **The download the library starts is handed back, not awaited.** With
  auto-download on, `checkForUpdates()` resolves with a `downloadPromise`
  nothing inside the library awaits. Its failure is reported as an `error`
  event; the controller only keeps the rejection from going unhandled in the
  main process.
- **The page asks; the main process decides.** Only the main window is
  answered on the `updater:*` channels, and the page never supplies a URL or
  a version: the feed is baked into the build.

## Testing it

Unit tests cover the decisions (`appUpdaterController.test.ts`), the page
(`useAppUpdates.test.jsx`, `DesktopUpdateSection.test.jsx`,
`useAboutTopic.updates.test.jsx`), the `.deb` install
(`appUpdaterDeb.test.ts`), the packaging
(`updatePackaging.test.ts`) and the release check
(`scripts/update-metadata-lib.test.js`).

### Against a local feed, without a release

A development run can be pointed at a folder served over loopback. This
exercises the real library, the real IPC and the real page: check, download,
checksum, and the ready state. It is ignored in a packaged app, and accepts
loopback addresses only.

1. Put a feed in a folder: an installer (any file will do for the download
   path), and the feed file for your platform (`latest.yml`, `latest-mac.yml`
   or `latest-linux.yml`) naming it with its real size and base64 sha512, and
   a `version` higher than `package.json`'s.
2. Serve it: `python3 -m http.server 8765 --bind 127.0.0.1` in that folder.
3. Run the app: `DAYGLANCE_UPDATE_FEED=http://127.0.0.1:8765/ npm run dev:electron`
   (on Linux also set `APPIMAGE` to the path of any file, to stand in for the
   AppImage being replaced).

The updater's milestones and errors go to `dayglance-startup.log` in the
app's data folder, on every platform and in release builds too. That file is
the first thing to ask for when a user reports an update that did not happen.

### Rehearsing a macOS update, without a release

The development run above cannot install on a Mac: Squirrel.Mac only installs
an update signed like the app that is running, and a development run is
Electron's own unsigned bundle. Two signed local builds can, with their feed
baked in as a folder on the same Mac (`DAYGLANCE_UPDATE_TEST_FEED`, loopback
only, refused under CI; a release build with such a feed also fails
`verify-update-metadata`).

Needs a Mac with Xcode and the Developer ID Application certificate in its
keychain (`security find-identity -v -p codesigning` lists it). Notarization is
skipped: nothing built here is downloaded, so nothing is quarantined. The
rehearsal app uses the real app's data folder, so do it in a separate macOS
user account, or back that folder up first.

1. Build the version to update FROM (it must contain the code under test):

   ```
   export CSC_NAME="Developer ID Application: <name> (<team id>)"
   export DAYGLANCE_UPDATE_TEST_FEED=http://127.0.0.1:8765/
   npm run build:electron:release -- -c.extraMetadata.version=9.0.0
   ```

   Install the 9.0.0 `.dmg` from `dist-app` (your Mac's architecture) into /Applications,
   then move `dist-app` aside.
2. Build the version to update TO, the same way with `9.0.1`.
3. Serve it: `cd dist-app && python3 -m http.server 8765 --bind 127.0.0.1`.
4. Open 9.0.0, **Settings › About & Help › Check for updates**, wait for
   **Restart to update**, and press it. It should say "Installing v9.0.1…",
   quit, and reopen as 9.0.1. Repeat with quitting instead of pressing.
5. The failure, which is what a locally built app meets: rebuild 9.0.1 with `CSC_NAME`
   unset (ad-hoc signed, which Squirrel rejects) and press Restart again. It
   should come back to the button with the reason and the release link, not
   do nothing.

`dayglance-startup.log` has the updater's lines (`update:` and `updater:`);
Squirrel's own are in `~/Library/Caches/com.dayglance.app.ShipIt/`.

### The real thing

An updater can only be proven by updating. The first release that contains
it (call it N) has to be installed by hand like every release before it; the
test is N+1.

1. Dispatch `release-desktop.yml` by hand on the branch. No release is
   touched; it builds every platform and runs `verify-update-metadata` on
   each, which is the first check that the Windows and macOS feeds are right.
2. Release N as usual. Install it on Windows, on a Mac, as an AppImage, and
   as a `.deb`.
3. Release N+1. Within six hours of it being published (or at once with
   **Check for updates**), each of those should download it and offer the
   restart. Check all four, and on each: restart from the button, and
   separately quit with an update waiting and reopen. The `.deb` differs on
   purpose: the button brings the system's password prompt and the app
   reopens updated; dismissing the prompt leaves the update ready; quitting
   installs nothing, and the update is offered again at the next launch.
4. On Windows also check the cases that are its own: the window closed to the
   tray (the tray menu's item), and a start at login.

## Porting to another GLANCE app

1. Add `electron-updater` to `dependencies` (not dev) at a fixed version.
2. Copy `electron/appUpdaterController.ts` and its test unchanged except for
   `RELEASES_URL`, and `electron/appUpdater.ts`. Wire it from the main
   process the way `main.ts` does: the main window, a stored boolean for
   auto-download, and `isQuitting`.
3. In the electron-builder config: `publish` with the app's repository; an
   installer `artifactName` with no spaces; a `zip` target on macOS; and, if
   the app has a Mac App Store build, the two exclusions and `publish: null`
   for it. If the app ships a `.deb`, copy `electron/appUpdaterDeb.ts` and
   set `DEB_PACKAGE_NAME` to the app's package name.
4. Copy `scripts/update-metadata-lib.mjs` and `verify-update-metadata.mjs`,
   adjust the expected repository and artifact patterns, and add the verify
   and upload steps to the release workflow.
5. Add the preload API, and a page-side section. The snapshot shape is the
   contract: `{ supported, installsOnQuit, phase, version, percent, error,
   checkedAt, checkFailed, autoDownload, currentVersion, releaseUrl }`.
6. Check where the app's releases live: if several apps release from one
   repository, "latest" stops meaning one app's release, and the GitHub
   provider needs a per-app channel or a generic feed instead.
