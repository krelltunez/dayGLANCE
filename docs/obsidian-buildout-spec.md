# dayGLANCE Obsidian Build-Out

**Status:** Draft, revision 1
**Date:** 2026-08-10 (status refreshed 2026-09-09)
**Scope:** Extending dayGLANCE's Obsidian integration from direct filesystem access to a full bridge, including a first-party Obsidian community plugin.

**Current position (2026-09-09): released. dayGLANCE 5.0.0 and the bridge plugin 0.9.0 are out; the post-release list is worked down to one item.**
Phases 0 through 8 are built, deployed and released. The 5.0.0 release
(GitHub v5.0.0, App Store, Mac App Store and Play in review) carries the
whole Obsidian build-out: the plugin as transport with live sync over SSE,
the agenda sidebar, project and goal notes with routing, vault task scope,
daily note templates, completion timestamps, Tasks-plugin metadata, editor
hiding, and multi-user scoping. The plugin ships unlisted as release
assets (`manifest.json`, `main.js`, `dayglance-bridge-0.9.0.zip`; manual
install into `.obsidian/plugins/dayglance-bridge/`). The bridge scenario
harness (`dayglance-obsidian-plugin/test/`, 21 scenarios) remains the gate
for every change to what the plugin stamps, reports or applies.

The release week's field findings each closed with a record: the daily-note
ping-pong (2.7: the modal guard, the equal-stamp rule, and now the
late-observation gate under the 2026-09-09 ruling), the 24-row tombstone
replay (2.6), intents replaying over completed tasks on an idle device (the
drain now waits for the first pull to settle, `sync/initialPull.js`,
`intents/intentDrainGate.js`), CRLF notes under the intent applier, the
project task order as a field on the task (`utils/projectOrder.js`), and
the iOS web-storage purge (2.5: the Keychain mirror is built).

What is NOT done, in order: (1) the project note's Tasks section following
the app's order (2.5: one-way design recommended, owner chose to wait);
(2) the direct-tier half of project routing (companion 4.3: desktop has
path-addressed reads and writes, each mobile bridge needs two native
methods), wanted only where direct mode is relied on; (3) the directory
submission milestone (7), which is also what enables BRAT: the plugin
needs its own repository with `manifest.json` at the root. Watch items
from the daily console reviews: the identity move's second write six
seconds after the first (cosmetic), and the startup backwards-stamp race,
which the late-observation gate should now cover (look for "late
observation skipped" at startup). Deferred by design, not planned:
companion 5.

---

## 1. Purpose

dayGLANCE's Obsidian integration currently works by reading and writing vault files directly. That approach is fast, private, and requires no plugin or server, and it should remain the default wherever the platform permits it.

It has two limits:

1. **Platform coverage.** Direct filesystem access is unavailable on iOS entirely, and on Safari, Firefox, mobile browsers, and tablet PWA installs.
2. **Sync propagation.** Obsidian Sync only runs while Obsidian is open. Changes dayGLANCE writes to a vault while Obsidian is closed do not propagate to other devices until Obsidian is next launched on the originating machine.

This document specifies a phased build-out addressing both, plus the format and correctness work that should precede any expansion of write surface.

---

## 2. Current state

As established by codebase audit, August 2026.

### 2.1 Transport by platform

| Platform | Mechanism | Notes |
|---|---|---|
| Browser / PWA | Real File System Access API | Feature-detected via `'showDirectoryPicker' in window`. Chromium only (Chrome, Edge, Brave). |
| Electron: dev | Main-process IPC | `dialog.showOpenDialog` + `obsidian:*` handlers in `electron/obsidian.ts`. |
| Electron: Developer ID | Main-process IPC | Same. No security-scoped bookmark; `beginAccess` is a documented no-op. |
| Electron: Mac App Store | Main-process IPC | `securityScopedBookmarks: true`; bookmark persisted to `userData/obsidian-vault.json`; `obsidian:restore` calls `app.startAccessingSecurityScopedResource` each launch. |
| Electron: Windows / Linux | Main-process IPC | Enabled by PR #1357. Plain absolute path persisted, no bookmark. |
| Android | SAF bridge | `window.DayGlanceObsidian`. |
| iOS | **None** | No Obsidian integration exists. |

The gate for the Electron path is simply the presence of `window.electronAPI.obsidian`, which `preload.ts` exposes unconditionally. It is not MAS-gated.

`src/obsidianElectronHandle.js` is a shim mirroring the FSA surface (`getDirectoryHandle`, `createWritable`, `NotFoundError` semantics) so that all of `src/obsidian.js`'s markdown and sync logic runs unchanged across the browser and Electron paths.

### 2.2 What syncs today

- Tasks, as markdown checkboxes with `HH:MM-HH:MM` durations and wikilinks. Moves, reschedules, and title edits are written back.
- Daily notes, bidirectionally.
- Wiki notes, created from `[[...]]` targets found in task titles.

### 2.3 Sync triggers

App open, visibility change, 5-minute poll, and a manual "Sync Now" control.

### 2.4 Recently landed

**PR #1356** (`chore/obsidian-comment-accuracy`). Corrected three stale comments describing superseded behavior: the `isMAS` comment in `preload.ts`, the `files.bookmarks.app-scope` comment in `entitlements.mas.plist`, and the `obsidianElectronHandle.js` header. Also corrected the ARCHITECTURE.md desktop section.

**PR #1357** (`feat/obsidian-vault-win-linux`). Three changes:

- Removed the `process.platform !== 'darwin'` gates in `obsidian:pick` and `obsidian:restore`, giving Windows and Linux Electron real vault access. Previously those platforms advertised vault support via `isFileSystemAccessSupported()` but the picker silently did nothing.
- Added a filename portability validator, plus a reachability check on `obsidian:restore` for non-darwin (where there is no bookmark to fail against).
- Un-gated restore retry. The retry logic in `performObsidianSync` was correct but unreachable, because both automatic triggers checked for an existing handle before calling it. A failed startup restore was terminal for the session.

Verified on Linux under xvfb (pick, write, quit, relaunch, restore, write, plus moved vault) and on Windows hardware.

**Phase 1 (launch-on-write), shipped with 4.7.0.** Four PRs:

- **PR #1435** — the core feature: per-platform launch mechanisms, the desktop 8s debounce in the Electron main process, the single `obsidian:set-launch-on-write` IPC channel, the device-local tri-state toggle, and the Settings surfaces. Verified under xvfb (write → silent debounce fire with no `obsidian://` handler → clean quit with a pending launch flushed).
- **PR #1444** — replaced the Android timer with armed-on-write / delivered-on-exit, after establishing that a timer either interrupts the user in-app or is dropped by the background-activity-launch restriction once they leave.
- **PR #1445** — split Android delivery by exit path after hardware testing: back-exit direct-launches; Home/Recents exits post a tap-to-open notification, because the Home press triggers `stopAppSwitches` and the direct start is silently discarded.
- **PR #1446** — resolves the notification offer on app resume (gone from the shade = tapped/swiped/expired = offer spent, arm consumed), closing the redundant-launch gap left by the tap being unobservable under the Android 12+ trampoline ban.

The Phase 1 section below reflects the delivered design, not a proposal.

**Release week and after (2026-09-07 to 2026-09-09), shipped in 5.0.0 or
just behind it.** The daily-note ping-pong fixes (#1573 modal guard, #1574
and #1575 the equal stamp; 2.7); the intents drain gate behind the first
pull plus the recycle-bin guard in the intent applier (#1577); CRLF notes
under every bridge intent (#1578, harness scenario 20); the project task
order as a per-task field carried by both tiers and the Obsidian cycle
(#1580); the open-book chip for project and goal notes (#1579); the version
bump (#1586, plugin 0.1.0 to 0.9.0). After the release: the iOS Keychain
mirror of the vault connection, the cloud sync preference and both cached
key records (#1588; 2.5 records what is not mirrored), and the
late-observation gate (#1589; 2.7 records the ruling and the options not
taken, harness scenario 21).

**2026-09-13 and 2026-09-14.** The double-apply incident (2.8): one applier
per vault in the plugin (#1645, plugin 0.9.1 in #1647) and the
live-collision refusal in the app (#1646). The notes icon rule, the open
book only for a note in the vault (#1658), and task notes in a linked
project becoming a vault note in the project's folder (companion 4.3,
harness scenario 12).

**2026-09-16 and 2026-09-17.** The re-append of a task that outlives a
wipe of its note (#1681, scenario 13); the Planner card's notes icon
(#1689); local notes shown beneath a linked note (#1691); the linked-task
notes migration with the record's note target, the re-assert and the
block-boundary guard (companion 4.3, scenarios 14 to 20; the report in
PR #1690, https://github.com/krelltunez/dayGLANCE/pull/1690, closed
unmerged, so the report lives on that PR's branch).

### 2.5 Known deferred items

- **Issue #1358.** Surface unportable existing vault filenames in Settings, read-only, phrased as a portability note rather than an error.
- **Path length.** No total-path-length check. Decided to let it fail honestly, since the real limit depends on vault depth plus folder plus filename plus whether long-path support is enabled, so any validator constant is wrong in one direction. If the raw `ENAMETOOLONG` proves cryptic in practice, a targeted catch-and-rephrase is a small follow-up.
- **Windows edge cases not tested.** Mapped drive letters, UNC paths, OneDrive Files-On-Demand vaults, non-ASCII vault paths, and 260-character paths. Path resolution logic was verified against `path.win32` semantics across 13 cases including UNC, but not exercised on hardware. Deferred deliberately: these are real failure modes, but they are better fixed in response to a bug report from someone who has that setup than by building a test environment speculatively.

- **Vault tombstone into the device's own Obsidian tombstone map (parked
  2026-09-08).** When the DB tier applies a remote tombstone for an Obsidian
  task or daily note, the device could record the key in its own
  `deletedObsidianKeys` so every gate on that device agrees with the fleet
  even when the synced map lags. Parked because doing it right needs the
  tombstone's own `deletedAt`, which the sync engine's delete callback does
  not pass today; stamping with the apply time would gate out a note
  deleted and then legitimately re-created on another machine before this
  device synced, and the DB-tier apply gate would then propagate a delete
  of the revive fleet-wide. That is a shared-package change plus an
  adoption, for a case not yet observed in the field. Revisit with the
  next `@glance-apps/sync` bump.

- **Project note line order following the app's project order (deferred
  2026-09-08).** The order of a project's unscheduled tasks became a field
  on each task (`projectOrder`, `utils/projectOrder.js`) after the owner
  found reorders reverting: the order had been the inbox array's positions,
  which the DB tier never carried and every Obsidian cycle rebuilt. Ruling:
  the order is the app's; the linked note keeps its own line order and
  neither reads nor writes the field. The owner would ideally have the
  note's Tasks section follow the app's order. What that takes: a
  `task_reorder` intent that permutes the task lines within one section by
  block id, emitted by the writeback whenever the project's order changes,
  applied by the plugin like any other intent; an amendment to the 4.3
  ruling that a project note's sections are never sorted; and a decision on
  the reverse direction (a line moved in Obsidian does not move the task in
  the app under this design). Deferred as a separate commission; the app
  side is complete without it. **Recommendation recorded 2026-09-09, owner
  chose to wait.** One way only, app to note: the intent carries the
  ordered block ids as the app shows them (scheduled first in schedule
  order, then unscheduled by the field; completed lines unnamed and left in
  place); the plugin re-sequences only the named task blocks into the slots
  those blocks already occupy, each task line moving with its indented
  continuation lines, every other line keeping its position; the app emits
  one intent per affected note, coalesced across a burst of drags; the 4.3
  never-sorted ruling is amended to "never sorted on the plugin's own
  initiative". The note-to-app direction is declined: it would make every
  observation a possible reorder and need a what-wins rule between a line
  move and a drag. Cost is a permutation function in the format package, one
  intent kind through the stream with a harness scenario, and the emitter
  in the writeback; the side effect is one note rewrite per app reorder,
  which the order field and the late-observation gate absorb. Worth building
  only if the note's Tasks section is read in Obsidian as a working list.

- **iOS web storage is the only copy of the app's data and vault
  connection (recorded 2026-09-09).** After a routine iPhone reboot the app
  opened to onboarding with no settings and an empty GLANCEvault
  configuration. The iOS shell (`dayglance-ios/DayGlance/WebView/WebView.swift`)
  builds its `WKWebViewConfiguration` with the default website data store,
  and every app record plus the `dayglance-vault-config` entry lives in that
  store's localStorage; nothing native mirrors it. The Obsidian vault
  bookmark, folder and pattern do live in `UserDefaults`
  (`ObsidianBridge.swift`), so a purge of the web store alone leaves the
  vault pairing intact while the app itself starts empty. iOS treats WebKit
  storage as evictable and a reboot is one of the moments it may reclaim it.
  No data was lost: the DB engine pulls before it pushes, so an empty device
  reconnecting to the vault repopulates from the fleet and pushes nothing
  (a new device id appears in the devices table). **Built after 5.0.0**
  (`SecureStoreBridge.swift`, `src/utils/nativeSecureStore.js`): the shell's
  Keychain holds a device-local mirror of the vault connection, the cloud
  sync preference, the file-tier key record and the DB root key record,
  written on every change and read back at launch when web storage has none;
  existing installs move their IndexedDB key records across once. What is
  NOT mirrored, by choice: the sync passphrase itself, and the vault intents
  root key (a non-extractable HKDF key the intents package derives; it
  cannot be exported). So a purged phone with vault intents enabled restores
  its connection and its sync keys and then prompts once for the passphrase,
  which re-derives the intents key; a phone without intents restores
  silently. Storing the passphrase in the Keychain would remove that one
  prompt and is a one-slot change if the owner rules for it. Android's
  WebView store did not exhibit this and is not in scope.

### 2.6 Field incident record (2026-09-07): the 24-row tombstone replay

Eight daily notes and their sixteen tasks, all deleted from the vault
weeks earlier, replayed through the DB tier for most of a day: every
desktop pulled them live, deleted them, and pulled them live again about
every half hour, with the account seq climbing by roughly fifty per round.
Recorded here because the diagnosis went through three wrong suspects
before the right one, and each wrong turn is a lesson about the sync
model.

**What it was.** A MAS build from before 2026-08-26 on another family
member's Mac, sharing the account. Every 15 seconds that build merges the
iCloud sync file (`dayglance-sync.json`) into local state with no
tombstone gate on that path; the gate was added to `mergeSync.js` on
2026-08-26, two days after 4.7.0 was cut. The file still held the 24 rows,
so each vault delete was undone by the next iCloud poll, and the next sync
cycle uploaded the rows as new (`snapshot-diff new`, `written:21`). The
desktops, which have the gate, deleted them again. The server assigned a
fresh seq to every re-delete, which re-listed the tombstones above every
cursor and kept the cycle turning. The 16-row live batch an iOS device
pushed on first open the same morning was the same mechanism.

**What it was not, and why each looked plausible.**

- *The desktops.* All three showed `written:0 deleted:24`; the deletes
  were the correct reaction of the DB-tier apply gate to live re-uploads,
  not a bug. The `[vault] WRITE LOOP?` detector stayed quiet because each
  desktop deleted a given row once per round and rounds were half an hour
  apart, under its window.
- *The server.* Read end to end: a state table, not a log; a tombstone
  keeps its envelope and the list endpoint returns current row state. The
  only way a tombstone becomes live is a client batch upsert.
- *The plugin.* Its agenda reads the `dayglance` app and never writes it.
- *The device that reported the live rows' seq first.* A push does not
  move the pusher's cursor; a pull does. The first cursor to reach the
  live rows' seq was the first deleter, not the writer. The device that
  pushed was the one whose cursor did not move at all.

**How it was found.** The server's `devices` table (per-device cursor and
last-active time) narrowed the fleet to five active ids; `dayglance-device-id`
in each desktop's localStorage matched three; the fourth was the writer's
console once `dayglance-debug-push` was on there, which showed the
`written:21` cycle and the iCloud recovery lines above it.

**How it was ended without a release.** In the writer's own console:
pause the iCloud merge (`dayglance-icloud-sync-enabled` = false), remove
the rows from the three localStorage slices, read and rewrite the iCloud
file through the app's own `electronAPI.readICloud` / `writeICloud`
bridge without the rows, re-enable iCloud, reload. Both places the ungated
merge reads were then clean, so it had nothing to restore. No storage was
wiped.

**What changes.** Nothing in the code. The durable fix for the stale
build is the gate that already exists, reaching it with the next MAS
release. Three proposals were withdrawn once the mechanism was known.
Two assumed the desktops were re-deleting tombstones, which they were
not: persisting the acked-delete memory, and refusing to re-push a delete
for a row the last pull showed tombstoned. The third, making a repeat
delete of an existing tombstone idempotent on the server, had already
landed in glance-vault on 2026-08-30 (its PRs #33 and #34: same seq back,
no nudge, and a newer `deletedAt` on a repeat deliberately ignored, since
rewriting it with no seq would change an LWW outcome no device past the
cursor could see). The deployment was already on it: when Windows deleted
the 24 rows at seq 390505 to 390528, the other two desktops' repeat
deletes of the same rows consumed no seqs at all. A patch written against
a stale August checkout of that repo was withdrawn unapplied.

**Standing lesson.** A row cannot loop by itself. When tombstoned rows
come back live, some device holds them in state and its build lacks a
gate on one of the three ingress paths (DB-tier apply, file-tier merge,
scan merge). Find the writer by cursor behavior, then read that build.

---

### 2.7 Field incident record (2026-09-08): the daily-note ping-pong

On the day the fleet was rebuilt, one desktop's console showed today's
daily note swapping between two fixed versions, one vault write each,
several times a minute: the raw template (unrendered Templater syntax,
blank lines between headings, stamped 19:22:43.742Z) and the real note
(rendered link, the day's completion entry, stamped with the file's mtime
18:33:02.841Z). Neither version changed, only the record did.

**Two writers on one device.** The real note came from the Obsidian cycle,
which takes the plugin's observation as the note's text and stamps the
record with the file's mtime. The template came from the iCloud file merge,
which runs on a 15 s timer, logs nothing, and applies whichever copy has
the newer stamp per date. The template copy's stamp was newer, so the merge
re-applied it every 15 s; the next observation put the real note back with
its older mtime; the merge re-applied the template. The server's sequence
numbers were consecutive across a swap, ruling out any other device.

**Where the template came from.** A tablet that had not synced since the
day before, with no vault and no copy of the date yet, opened the daily
note. The modal found nothing, seeded the template, and saved it on close
as the date's record, stamped with the close time. It pushed once and went
to sleep (its cursor never advanced past that push, the signature of a push
without a following pull). That record reached the desktop through the
vault database and the iCloud file.

**Not an Obsidian Sync incident.** The 2026-09-07 empty-note incident was.
This one is entirely inside the app: a modal that persisted a seed it never
showed the user as theirs, and a merge that stamped the vault's text older
than the record it replaced.

**Fixes.** Two, as separate PRs.

1. The modal seeds from the vault read, then the app's own copy of the
   date, then the template (the 2026-09-07 completion-log rule applied to
   the modal), and every save path writes back only a change to what was
   loaded or last saved. An untouched seed is never persisted.
2. Ruling, `utils/mergeObsidianDailyNotes.js`: an observed note whose text
   replaces a record stamped after the file's mtime keeps that record's
   stamp, not the mtime. Every tier keeps local on a tie (the DB pull and
   the file-tier merge both apply a remote copy only when strictly newer),
   so the equal stamp ends the loop on the observing device: nothing
   re-applies the stale copy over it. A device still holding the stale copy
   keeps it until the note next changes in the vault; that divergence is
   accepted. The alternative, stamping the observed text strictly newer, was
   built first and withdrawn the same afternoon: the console showed an
   observation delivered late (the 9/06 note's stamp went back to a value
   it had held four minutes earlier, through the observation path, since the
   DB pull cannot apply an older row), and a strictly newer stamp would have
   pushed that late observation's text to every device as the newest word.
   The note's real mtime is unaffected: it travels separately as evidence
   (noteMtimes) for the tombstone and revival rules, which read the mtime,
   not the record.

**The late observation itself: ruled and built (owner, 2026-09-09,
Option B, "newest mtime wins for text").** An observation of a daily note
whose real mtime is strictly older than the mtime of the last observation
this device applied for that date is stale evidence and is dropped, text
and revival evidence both (`utils/lateObservationGate.js`, harness scenario
21). Equal or newer applies as before; an observation with no real mtime
carries no evidence either way and always applies. One rule for both
delivery paths, the bridge stream and this device's own scan (a lagging
local copy is stale too). The memory is device-local
(`dayglance-obsidian-last-applied-mtime`, dates older than 400 days
pruned), never synced: a storage purge resets it and the next observation
applies. This extends §3.10 ruling 6 (the note's mtime is the vault's
statement time) from existence to text. Options considered: leave it
(stale text shown on one device until the next change, a push every peer
ignores); skip only an exact re-arrival of a copy this device already
displaced (never drops new content, but a lagging peer's edit on top of a
stale copy still gets through). Accepted edge: a note put back to an older
version by a tool that preserves the old mtime is not seen until its next
edit; Obsidian's own writes and restores set a fresh mtime.

**Extended to scoped notes and parsed tasks (2026-09-17).** The gate had
judged daily notes only, and only their text: the tasks parsed from a
stale report still merged, and a scoped note (a linked project note, a
note in the vault task scope) was never judged. A second plugin copy
reporting its lagging Obsidian Sync copy of a project note could revert a
dayGLANCE retitle for a round, or for good if that copy's last report was
the stale one (#1692's assessment). Now every observed note is judged,
keyed by date or path, at the head of the batch, and the tasks parsed
from a skipped note leave the batch with its text; on the direct-scan
path the skipped notes' tasks leave the merge while the vault-wide
deletion detector keeps the full key set, so nothing reads as removed.
The signal is unchanged: the file's own mtime as the plugin reports it.
Obsidian Sync carries a file's mtime with the file, so a lagging copy
reports the old version's time, not its arrival; the plugin's one
exception (a note that arrived at a path by create or move reports its
arrival time) is deliberate revival evidence. Clock skew between two
devices that WRITE the same note remains the accepted edge above. The
record-level check that guards a task's note target (#1692) keeps its own
comparison against the same signal: the gate's memory is device-local,
the record's is synced, so a device with no memory for a note is still
protected. Pinned by project-notes scenario 21 and scope scenario 24.

**Manual end to a running loop.** A small edit to the note on the desktop,
saved from the app, stamps the real text newer than the stale copy and
every tier converges on it.

### 2.8 Field incident record (2026-09-13): the double apply

**What happened.** Four project tasks were auto-scheduled from the app in
quick succession while Obsidian ran on the Mac AND the Windows PC, both
plugin copies paired to the same vault. Each copy drained the same four
intent rows within a second of each other, before either had deleted any,
and each applied them to its own copy of the project note. Obsidian Sync
then merged two independently edited versions of the same lines: two
lines were duplicated with their tokens intact, two were removed from
their place and re-added lower down, and one lost the space after its
checkbox (`- [ ]17:15-17:45`, no longer a task line to any parser). The
same double drain doubled every list call, which is where the week's two
429s came from.

**What the app did with the damaged note.** The malformed line read as a
vanished task while an older observation still showed it unscheduled, so
the scheduled copy and a resupplied unscheduled copy fought through the
cross-list reconciler until the war guard parked both after three rounds
(correct). The duplicate token lines are a real app defect the damage
exposed: a second line carrying a live token is treated as tokenless,
minted, and for one line the derived token collided with the live task and
the identity move overwrote the live record with the fresh import (notes
emptied, color reset, order dropped); for the other a new token was minted
and a duplicate task created. The re-mint refusal guards a tombstoned
successor, not a live one. Its fix follows in its own PR.

**The design gap.** Device-local plugin state (Phase 6's build record)
reasoned that "applied intents are deleted from the stream, so a copy
re-applies nothing that was applied elsewhere". That holds when copies
drain minutes apart, and stream speed made them drain together. The
harness reproduced the same burst on one plugin copy cleanly: four
in-place edits, no moves, no duplicates. The vector is the second copy.

**The ruling (owner, 2026-09-13): an intent has ONE applier per vault.**
Built as a plaintext lease row, `meta:applier` (`BRIDGE_APPLIER_META_ID`),
naming the copy that applies: claimed when absent or expired, renewed at
half its five minutes by the holder while Obsidian runs, lapsing by expiry
on a quit or crash (no release on unload: a plugin reload or update is an
unload too, and the same copy resumes its lease on return). Every other
copy leaves intent rows listable through the cursor floor and receives
the result through Obsidian Sync, exactly as it receives the user's own
edits. A fresh claim is acted on only after a two-second settle: the
server has no compare-and-set, so two copies that claim within the same
second both write, the later write wins the row, and both read the winner
back before either applies. Convergence, not mutual exclusion; the settle
covers the write-to-visibility gap of the second claim. Within a drain the
holder applies every intent for one note in a single `Vault.process`
write, so a burst of four is one edit and one editor reload. Costs stated:
the lease is the one write an idle plugin makes (two per five minutes,
own-ack suppressed, waking nothing that writes; scope scenario 8 now says
so), and a quit hands over within five minutes plus a tick rather than at
once. Pinned by scope scenario 22: two plugin copies over one vault, the
burst applied once in one write, the second copy consuming nothing, the
takeover after expiry.

**Considered and not built.** Claim by deleting the row first: the server
re-tombstones an already-deleted row with a fresh seq and answers success
to both deleters, so a delete carries no claim. Applying an open note
through an editor transaction built from a line diff: the merge damage
came from two copies, not from one copy's reload, and one applier with one
write per burst leaves the current open-clean path in the case it was
designed for. Cleanup of the damaged note was by hand: the space restored,
the two duplicate lines removed.

**The app half: the live-collision refusal (built, PR #1646).** The
damage exposed a second defect, in the app. `deriveBlockId` is
deterministic on (note key, title), so the duplicated line's copy derived
the id of the task that already owned the line. Stamp-on-sight treated
that as an identity move: it recorded a retirement onto a LIVE successor,
and the retirement apply then redirected the copy's content over the live
task by whole-row LWW, the fresh import being newer. That is how notes
emptied, colors reset and order dropped. `isLiveCollisionMint` names the
case (the derived id is live as a different task) and both mint sites
consult it. Stamp-on-sight refuses, logs once, and leaves the row on its
legacy id with the line untagged: a duplicate line is a human's to
remove, and a copy still syncing from another device resolves on its own
once the tokenized line arrives. The placement step, where a second app
task with the same title enters the same note, derives an alternate token
from the title and the task's own app id, deterministic on every device,
so two distinct tasks get two tokens rather than a silent merge. The
live-successor exemption in the re-mint refusal (2.6) stays: the
lagging-device bridge that relies on it runs through the scan, never
through a mint. Pinned by scope scenario 23: a tokenized line doubled, the
live task's fields intact, the refusal logged, one token in the note, and
the removal of the duplicate converging back to one task.

**The wipe, found on 2026-09-16.** The same evening, at 7:04 PM, a single
revision from the Windows machine replaced the project note's Tasks
section body with four completed lines from its middle, after a shared
`- [` prefix: 21 lines gone in one write, 45 minutes after #1645 merged
and before 0.9.1 ran on both desktops. The shape is an Obsidian Sync
merge on that machine, not an intent: nothing in the app writes a note
that way. The app saw the lines missing, pended the tasks, and tombstoned
them at the note's mtime; every task edited after that mtime (the
evening's scheduling and cleanup, the 2026-09-14 notes migration) then
kept its record under the channel's last-writer-wins, as ruling 6 says.
And there it stopped: a task that says it is home is never placed, and
the ordinary write path treats a missing line as the next scan's to
reconcile, so six open tasks sat in the app for three days with no line
in the note. **Ruling (owner, 2026-09-16): a task that survives the
existence rule because its record is newer than the note has its line
re-appended on the next pass.** Built in the placement step
(`utils/obsidianLineReappend.js`): the tombstone stamp names the wipe,
the record beats it, the line goes back under its own token, once per
stamp, remembered per device; a record older than the wipe follows the
vault and is dropped as before. Open tasks only. Pinned by project-notes
scenario 13. Recovery of the damaged note is the owner's choice: restore
the version before the wipe by hand (all 21 lines, the app's completed
state wins on merge), or let the re-append return the six open lines.

### 2.9 Field incident record (2026-11-15): the durations that kept reverting

**What happened.** Tasks in Obsidian-linked projects were scheduled over MCP,
several in a row, each with a length. They kept coming back at the 30-minute
default, and held their length only after three or four more tries.

**Why.** Four gaps on the stream path, found by replaying the case in the
scenario harness. Each write an assistant makes produces a report of the
note, so the next write, seconds later, lands inside a cycle that is reading
the previous one's report.

1. **The cycle merged against the lists it read before the fetch.**
   `currentTasks` is read when a cycle begins; the fetch then takes as long
   as the network does, and React hands out a new array on every write. A
   task scheduled meanwhile was merged from its pre-write copy: back to the
   inbox, at its old length. When its own timed line was observed it was
   scheduled again FROM THE LINE (a schedule seen in the vault is adopted),
   at the right time, with the old length, since the length is the app's and
   was copied from the stale copy.
2. **A report of the line as it read before our own pending write looked
   like a vault edit.** The app records a line's new text on enqueue, so a
   report generated before the plugin applied the write shows a line that
   "differs from what we last wrote": the schedule just written looked
   removed in Obsidian, and a retitle looked reverted.
3. **A task the scan moves between lists lost everything the line does not
   carry.** The commit merges each list by itself, so a task arriving from
   the other list was the bare parse: no project. For a linked project's
   note the placement pass then read it as no longer assigned there and
   removed its line. This one needs no race: typing `[scheduled:: …]` on an
   inbox line of a project note did it.
4. **A change made during a cycle was recorded as written.** The writeback is
   held while a cycle runs; the cycle's snapshot refresh for the tasks it
   observed is built from the merged task, so the waiting change was
   absorbed and the re-run found nothing to write.

**What changed.** (1) The stream path reads the lists again after the fetch
and merges and commits against those; nothing awaits in between. (2) Line
writes sent and not yet seen back are remembered per task, in memory
(`utils/obsidianOwnWrites.js`): a report showing exactly the text a line had
before such a write is given the text the task already holds, so no rule
finds a vault edit in it. The report that shows the write, the task's text
moving on by another route, or ten minutes ends the wait. (3)
`mergeObsidianTasks` is given the other list and carries from it. (4) An
observed task whose snapshot entry already disagrees with the app's copy
keeps its entry (`hasUnwrittenChange`).

**Not changed.** The direct-access scan still merges against the lists it
was started with, and rebuilds its whole snapshot afterwards: the same two
gaps as (1) and (4), over a longer window, on the path that has no linked
notes. Another DEVICE has no record of this device's pending write and can
still misread the same report; its copy then meets the newer one in sync,
and (3) means it no longer loses the project on the way.

**Scenarios.** `scope.scenarios.test.ts` 30 and 31,
`projectNotes.scenarios.test.ts` 26, 26b, 26c and 27. Scenario 30 hands the
hook React's shape for one cycle (a copy of the lists at the start, the live
ones after the write), because the harness mutates its lists in place and
would otherwise hide gap 1.

---

### 2.10 Field incident record (2026-12-31): the block that came twice

**What happened.** A linked project note gained a second copy of seven
task lines, tokens, note links and completion stamps included, and an
eighth line gained its `[completed:: ]` stamp twice. Four of the seven
were finished tasks. Purple duplicates showed in the app, since a second
line with a live token is read as untagged.

**What Obsidian's version history showed.** Two Macs share the vault. All
revisions from December 29 to the morning of the 31st came from the
MacBook. The Mac Studio's last was on December 28; its next, at 9:06 AM on
the 31st, within minutes of the owner sitting down at it, is the doubled
one. Beside the doubling it holds one real change: a completion made at
7:58 AM that the MacBook had not written.

**The mechanism.** A three-way merge of the MacBook's version with the same
version plus that completion, from the Mac Studio's December 28 version as
the base, gives the 9:06 revision line for line (run with
diff-match-patch): the seven lines twice, the ticked copy first, and the
doubled stamp. From the right base the same merge is clean. So the Mac
Studio's file held the MacBook's lines while Obsidian Sync still held
December 28 as the shared version. Sync writes a delivered file first and
records it after; the plugin, woken by the same wake, wrote the waiting
completion in between. That last step is inferred, not observed: Obsidian
Sync is closed and its log was not kept. The merge is what is proven.

**The rule (built).** The plugin writes to an existing note only once it
has gone `FOREIGN_CHANGE_QUIET_MS` (ten seconds, the stamper's settle
floor) without a change the plugin did not make. Until then an intent is
`deferred`, as for a dirty buffer: its row stays listable, and a timer
drains again when the note is quiet. A note that moved between the read
and the write is deferred too, where it used to be written over the newer
content. The plugin's own writes are known by their mtime and hold nothing
up. The maintained frontmatter map and link writes ask the same question.
Not covered: an editor transaction by the stamper in a focused note, which
keeps its cursor rules. Pinned by scope scenarios 22b to 22d.

### 2.11 Missing is not removed (2026-12-31)

Found while tracing 2.10, and reproduced in the harness. A computer that
was asleep holds its own copy of a note, days behind. If anything touches
that copy before Obsidian Sync catches up (a typed line is enough), the
plugin there reports it with a new mtime, and every line added elsewhere
meanwhile is missing from the report. The note-scoped deletion inference
read each as removed: after its 90 seconds the task was tombstoned, or, if
the app's record was newer, kept and its line appended a second time.

**The rule (built).** A line is removed only where the reporting copy had
it. Each copy keeps the tokens of the text it last reported, per note, in
its device-local state, and a report carries `gone`: token to the time this
copy first saw it gone, repeated for 30 days, since a note has one row in
the stream and a report nobody pulled is replaced by the next. dayGLANCE
takes a missing tagged line as a candidate only if it is in `gone`, stamped
at that time, or if its token is still in the text (a cancelled line is no
task). Without `gone` it judges by absence alone, as before: a report from an
older plugin, and a copy's first report of a note. `gone` is ignored by an
older app.

When a removal is not reported (the line came and went between two reports of
every copy that had it), the task stays. That is the side to be wrong on.
Pinned by scope scenario 22e, `heldLines.test.ts` and
`obsidianNoteScopedDeletions.test.js`.

### 2.12 A change waits for its line (2026-12-31)

The other half of 2.11, reproduced in the harness. A completion made in
dayGLANCE that reached a computer before Obsidian Sync had brought the line
found nothing to tick, counted as applied, and its row was deleted; the line
then arrived unticked and stayed so.

**The rule (built).** A change to a tagged line (state, retitle, removal,
cancel) that finds no such line is held, as one to a note being typed in is,
if this copy has never had the line (`everHeld`, from 2.11's record). A line
this copy had is removed, and the change is spent as before. The wait ends
after an hour (`LINE_WAIT_MS`), counted from when this session first met the
change: a line deleted elsewhere never comes. Changes to other lines of the
note go through meanwhile. Pinned by scope scenarios 22f and 22g.

## 3. Decisions of record

These were arrived at rather than being obvious, and are recorded so they are not relitigated by accident.

### 3.1 GLANCEvault only, no WebDAV path for advanced features

The basic direct-filesystem integration continues to work for everyone regardless of sync backend. Everything specified from Phase 5 onward assumes GLANCEvault.

**Rationale.** Supporting both transports in the plugin roughly doubles its configuration surface and support burden for a solo maintainer. GLANCEvault is expected to become the default for all self-hosters running GLANCE apps.

**Consequence.** The plugin becomes another device in a GLANCEvault account and inherits per-device credential binding, account-scoped route enforcement, quota accounting, and individual credential revocation with no new server work.

### 3.2 The plugin is authoritative where installed and paired

If the bridge plugin is present and paired to GLANCEvault on a device, the plugin owns the vault on that device and dayGLANCE does not write directly.

**Rationale.** Installing a plugin is a deliberate act, so a behavior change is not a surprise. A single ownership rule is far easier to document and debug than a capability-negotiated split.

**Critical qualifier: paired, not merely installed.** Obsidian Sync propagates installed community plugins across devices when that option is enabled, which most users leave on. A single deliberate install on one device therefore lands the plugin on others without a second deliberate act. An unpaired plugin must be inert: direct access continues, plugin does nothing. Authority transfers on successful pairing.

**Amended (Phase 6 ruling): pairing granularity is per-vault, not per-device — "installed and paired" means *per vault-copy where the plugin runs*.** The plugin's credentials live in its `data.json`, which rides Obsidian's plugin-settings sync to every copy of the vault. Per-device credentials in a fleet-shared file would be either one token pretending to be many identities or every device's token visible in every copy — both worse than being honest about the actual unit. So one pairing pairs the plugin wherever that vault's copies run, every copy presents the same credential, and revocation is vault-wide: revoke the device token server-side and re-pair (which also rotates the subkey — §3.4/§3.12). Authority is still *evaluated* per reading device — each dayGLANCE install honors the heartbeat of the vault copy it can see — but the paired identity behind that heartbeat is the vault, not a device.

**Dependency the per-vault ruling assumed without writing down (field incident, 2026-08-31):** `data.json` reaches a device only through Obsidian Sync's community-plugin-settings sync — a user-toggleable setting that can flip without notice (observed: it turned itself off on one device). When it does, that vault copy's plugin loses its credentials, beats `paired: false`, and the device falls back to direct mode — SAFE (an unpaired plugin is inert by this ruling's own qualifier, and direct mode is the designed fallback), but the fleet silently splits between modes, and before the per-device bridge status indicator the only way to notice was opening plugin settings on each device individually. So: the per-vault ruling propagates *conditionally*, the condition is a setting the user can flip, and the running system must keep the resulting per-device state legible — the three-state bridge status block (active-and-paired / plugin running but NOT paired here, with the plugin-settings-sync check named as the known cause / no plugin detected) exists for exactly the middle state. `components/BridgeStatusPanel.jsx` (native devices), `components/BridgePairingPanel.jsx` (desktop).

**Posture ruling (2026-09-06): a paired device with a stale heartbeat neither scans nor writes the vault.** It keeps reading the stream, so tasks continue to sync; its writes queue as intents exactly as in plugin mode; and the settings status line says the vault side is waiting on Obsidian. The condition is "stale heartbeat", not "is a phone" — the same rule everywhere, near-permanent on mobile and rare on desktop. (`utils/obsidianVaultPosture.js`: `'plugin'` / `'holding'` / `'direct'`; every arbitration site reads the cycle's posture through `isStreamPosture`, never `pluginAuthoritative` directly. Pinned by harness scenario 12.)

*The reasoning.* A device's vault copy is only fresh while Obsidian is running. Obsidian Sync does not run in the background on mobile, and not at all on a closed desktop. So direct scanning on a stale heartbeat was never reading current data — it was reading a snapshot from whenever Obsidian last had focus and treating it as authoritative. That looked like a capability and was actually a source of confidently wrong data. The evidence is specific: the Mac completed a task at 19:33:33, an Android with Obsidian backgrounded re-stamped the uncompleted copy at 19:36:55 from its stale line, and the fabricated timestamp won — a real edit lost to a stale file. The phantom re-stamp itself is fixed (Phase 7's 2026-09-06 record: the field carry by exclusion), but a stale copy still re-creates lines the fleet deleted and tombstones lines the fleet added — the 24-row resupply storm — and only the posture change stops that. *What is lost:* nothing a user notices. Obsidian edits still reach dayGLANCE through the stream while Obsidian is open anywhere; dayGLANCE edits still queue as intents and apply when Obsidian next opens, which is what mobile always did.

*The status line* (both bridge panels, `utils/bridgeStatus.js` state `waiting`, neutral colour — nothing is broken): "Obsidian is not running on this device. Your tasks still sync between devices as usual. Edits that touch your notes are queued and written to the vault when Obsidian runs with the bridge plugin on any paired device." with "Obsidian last synced here 3 hours ago." beneath it from the stale beat's own timestamp, or "Obsidian has not synced with the plugin on this device yet." when there is no beat. *(Reworded 2026-09-08. The first wording said "through the Plugin Bridge", which is the Settings section's name and so read as "through the plugin on this device", the one thing not running; and "the next time Obsidian runs here" was wrong whenever another paired device's Obsidian was running, which applies the edits within seconds. The sync toast in this posture says "Syncing tasks…" and "Tasks synced" for the same reason: the cycle is not syncing this device's vault.)* A count of pending intents was considered and skipped as more than a small addition: the local outbox flushes to the stream at once, so the honest count is the live `int:` rows on the stream, which is a list request per render, and "not yet applied" is per-plugin-copy, not per-device.

*Unpaired devices — a deliberate answer, not an omission.* The ruling says *paired* because a paired device has the stream to fall back on. An unpaired vault has the same stale-copy exposure and no alternative path: nothing reports notes and nothing applies intents. It keeps today's behavior — the frozen direct-access tier (§3.9; the companion spec's scope) scans and writes its own copy — because a device converging on the copy it has beats a device with Obsidian sync stopped entirely, and the remedy for an unpaired stale copy is pairing. A plugin that is *running* here but not paired here (the lost-credentials middle state above) also stays direct: its heartbeat is fresh, so its copy is fresh, and the panel already flags the split for remediation.

*What this is not.* A posture change only: identity, the merge semantics, the ownership rulings of §3.10 and the stream are untouched. §3.3's revert path now exists only for an unpaired vault.

### 3.3 Pairing state is carried in the heartbeat payload

The plugin writes `.dayglance/heartbeat` on an interval while Obsidian is open. Payload: `{paired, accountId, deviceId, ts}`.

**Rationale.** Arbitration only matters on devices where dayGLANCE could write directly, and on precisely those devices dayGLANCE has vault access and can read the file. *(Corrected: this rationale originally continued "On iOS there is nothing to arbitrate and correspondingly no way to read it" — written before the native iOS ObsidianBridge existed. iOS has had bookmark-scoped vault access — heartbeat reads included — since that bridge shipped, so arbitration covers it like any other vault-access platform.)* The genuinely vault-less platforms are the sandboxed browsers (Firefox/Safari web), where no direct write can happen and there is nothing to arbitrate. The mechanism degrades exactly where it is irrelevant, and no separate signalling channel is needed.

**Revert path.** A stale or missing heartbeat resumes direct writes, treated identically. Staleness threshold should be comfortably longer than an Obsidian restart, so minutes rather than seconds. *(Amended by the 2026-09-06 posture ruling, §3.2: the revert applies only while the VAULT is unpaired. On a paired vault a stale or missing heartbeat HOLDS the device — stream in, intents out, no scan and no direct write — because the copy a closed Obsidian is not refreshing is not current data.)*

**`deviceId` semantics (Phase 6 note).** The wire key `deviceId` predates the per-vault pairing ruling and is kept — the payload shape is final. Its semantics are *per vault-copy install id*: minted once per plugin install into `data.json`, which Obsidian settings-sync shares across the vault's copies exactly as it shares the pairing. It identifies which vault copy is beating (the heartbeat file itself never syncs, so liveness stays local), not a paired device.

### 3.4 HKDF bridge-scoped subkey, never the root E2E key

The plugin is provisioned with a bridge-scoped subkey derived via HKDF from the root sync key, and the Obsidian intent stream is encrypted under that subkey.

**Rationale.** The plugin's settings live at `.obsidian/plugins/dayglance-bridge/data.json`, in plaintext, inside the vault, which Obsidian Sync propagates to every device. Obsidian's mobile plugin runtime has no keychain equivalent. Storing the root key there would put the entire dayGLANCE dataset at risk from a single leaked vault file. A scoped subkey limits the blast radius to the Obsidian bridge stream.

Combined with per-device credentials on the transport side, a compromised vault costs one revocable device credential and one scoped stream, not the account.

**Additional mitigations.** Recommend excluding the plugin data file from Obsidian Sync in documentation. State plainly in the plugin settings tab what is stored where. The plugin source is public under community directory rules, so this design will be read by people who care.

### 3.5 Block IDs are a hard prerequisite for Phase 6

Phase 2 must be complete and running long enough that most vault content carries IDs before Phase 6 begins.

**Rationale.** The transport handoff is the risky moment. At cutover the vault may contain tasks dayGLANCE wrote via direct access that GLANCEvault holds under different identity. With `^dg-` IDs that reconciliation is a scan-and-match. Without them it is text matching across two sources of truth, which is the shape of the duplication bugs addressed in PRs #1146 through #1148.

### 3.6 Semantic intent stream, not reuse of the FSA handle shim

Phase 6 does not add a third implementation behind `obsidianElectronHandle.js`. dayGLANCE and the plugin exchange semantic task and note changes over a bidirectional GLANCEvault intent stream.

**Rationale.** A GLANCEvault-backed handle would satisfy the write path cleanly but has nothing to read unless the plugin maintains a mirror of vault content in GLANCEvault, which is real storage and real staleness for little benefit. dayGLANCE already knows its own task state from GLANCEvault; the only thing it needs from the vault is Obsidian-side edits, which arrive as inbound intents. This is a fork of the reconcile path rather than a reuse of it, but a smaller one than maintaining a mirror, and the boundary matches the ownership rule in 3.2.

**Reversibility note.** This is the most reversible decision in the plan. If Phase 6 work repeatedly wants to change shared logic in `src/obsidian.js`, that is the signal to reconsider, and it is much cheaper to unwind early.

**Amended (Phase 6 ruling): the stream is semantic *outbound* and observational *inbound* — a deliberate asymmetry, not an oversight.** Outbound (dayGLANCE → plugin) intents are semantic operations (`task_append`, `task_state`, `task_retitle`, `daily_note_write`, `wiki_note_write`): dayGLANCE knows exactly what changed and why, and a pure `(current file, intent) → new file` application is what makes convergence provable. Inbound (plugin → dayGLANCE) is *observations* — the plugin reports the latest observed file state per path, never inferred edits — because inferring semantics from raw vault edits is precisely the job dayGLANCE's scan-and-merge pipeline already does: per-field adoption, base diffing, and every §3.10 ownership ruling apply to an observed file unchanged, regardless of how the bytes arrived. An inbound "semantic" stream would re-implement that pipeline inside the plugin and create a second place where ownership rules live, which §3.10 exists to prevent.

### 3.7 Filename portability: refuse creation, permit writes to existing files

The validator rejects the union of characters illegal on any platform an Obsidian vault may sync to: `[ ] # ^ | * " \ / : ? < >`, control characters `0x00-0x1F`, leading dot, trailing dot or space, and Windows reserved device names (case-insensitive, including with extensions).

Existence is checked **before** the validator gate. An invalid name that already exists is written to normally; an invalid name that does not exist is refused.

**Rationale.** The portability harm is entirely in creating a new unportable name. A file already in the vault is already breaking sync on other platforms whether or not dayGLANCE writes to it again. Refusing that write buys zero portability and leaves the user with a permanent error on a task whose linked note visibly exists.

**Honest framing requirement.** Obsidian's own restrictions are OS-specific and narrower than this union. As of v1.8.10 Obsidian forbids `[ ] # ^ |` on all platforms plus `\ / :` on macOS/iOS/Linux, `* " \ / : | ?` on Windows, and `\ / : * ? "` on Android. Characters like `?` and `*` are perfectly creatable Obsidian note names on macOS. dayGLANCE is deliberately stricter, on portability grounds, and the error copy must say so rather than implying Obsidian would have refused.

**Rejected alternatives.** Sanitizing illegal characters breaks round-trip, because `readWikiNote` resolves links by exact-name search and would never find the sanitized file again; rescuing it with frontmatter aliases adds alias-aware resolution and collision handling for little gain. Renaming the offending file and rewriting the wikilink is worse still, since renaming breaks every other link to that note across the vault, and backlink maintenance is Obsidian's job.

### 3.8 Community directory submission comes after dogfooding, not before

The plugin runs unlisted (BRAT or manual install) through Phases 5 and 6. Submission to the Obsidian community directory happens once the codebase is stable.

**Rationale.** Nothing about running the plugin on your own devices requires the directory. Obsidian's automated review scans every version, not just the initial submission, and a failed release is removed from search within 24 hours. Submitting a thin plugin and then substantially rewriting it means putting each intermediate state through that gate for no benefit.

---

### 3.9 Staged vault-format rollout: read-support first, containment as the safety net

**Standing rule, not a one-time decision.** Any change to what dayGLANCE WRITES into the vault ships in two releases: first a release whose parser fully understands the new format but never emits it, then a release that enables emission. The gate is a build-time constant (`src/utils/obsidianWritePolicy.js`), never a user-facing setting: a setting pushes correctness onto the user, and someone always has a device they forgot about.

**Ordering discipline, not a guarantee.** Read-support-first is the right default for every vault-format change because it maximizes the share of the fleet that understands a new format before anything emits it. But release ordering **cannot be enforced** — a Docker user pulls `latest` after six months and skips every intermediate release, so "the reader has propagated" is a state nobody can observe and no release sequencing can produce. Read-first must not be relied on as a gate; it narrows the exposure window, nothing more.

**Rationale for the exposure being worth narrowing.** The fleet spans five platforms on three release channels (dev, Developer ID, MAS, Play, App Store/TestFlight) whose store approvals never align, plus always-on appliances with vault access that lag behind updates. A client that does not understand a format token reads it as **title text**, hashes it into a brand-new content-derived id, and imports a duplicate that syncs fleet-wide — stable duplicates for the whole mixed window, surviving the update in the heavy-stamp case (analyzed for `^dg-` block ids, then observed live 2026-08-26).

**Containment is the actual safety net.** Before any format's emitting release ships, evaluate whether a naive old parser's misread of that format is **self-identifying** — the way a `^dg-` token swallowed into a mangled title still names the very task it duplicates. Where it is, build containment: recognize the misread at every sync ingress AND at boot (PR #1457's fourth wiring point — a device that never syncs never repairs itself), derive the correct identity from the corruption, and retire the duplicate so it stops propagating and the minting device self-repairs on update. Where a misread would NOT be self-identifying, that is a design signal against the format as proposed — prefer a shape whose corruption carries its own antidote.

**Standing consequence (found during Phase 4 planning, not designed for): the `^dg-` token is a universal self-identifying carrier.** Since the write release (#1458), every task line dayGLANCE writes carries a block-id token — so ANY line-level format we ever write rides a line whose misread is already self-identifying: a pre-block-id parser swallows the decoration AND the trailing token into a mangled title, producing a ghost row whose token still names its successor, and #1457's containment holds unchanged because its rule 4 hashes the FULL mangled text, decorations included. The per-format containment question for line-level formats is therefore answered by inheritance, not per-format design. Limits to remember: the inheritance covers only formats written ONTO TASK LINES (frontmatter and note-body formats have their own, simpler story — a naive parser ignores non-task lines); the ghost redirect sanitizes only the token, so a newer ghost's decorated mangled title can sit in the app title cosmetically until the next retitle; and the guarantee is only as strong as the containment tests, so a new written format should still add a decorated-ghost case to them.

**Read support means the FULL read semantics, not "strip and ignore."** A device that strips a token but still derives the old identity (e.g. hashing the clean title into a legacy id) keeps re-producing retired identities after a write-release device retires them — a milder seed of the same divergence. The read release carries everything except emission: recognition, identity adoption, bridging, dedup rules.

**Fleet-readiness gating: investigated and declined.** A per-account readiness gate (capability bundle in the sync payload, a GLANCEvault devices endpoint, cursor cross-referencing to detect stale clients) would make the ordering enforceable — and was deliberately not built: substantial permanent server-and-client surface for a solo maintainer, to close a gap that containment reduces to a bounded, temporary, self-healing inconvenience confined to the un-updated device's own screen. Recorded here so it is not rediscovered as a novel idea later.

**Applies next to Phase 4** (Tasks emoji metadata, Dataview inline fields, frontmatter) — a strictly larger write surface than block ids: each of those formats gets a read release before any device emits it, and each gets the containment question asked, format by format, before its emitting release.

**The plugin is part of the mixed-fleet problem, and it is the WORST-updated member (recorded 2026-08-31, from the field).** The bridge plugin has no auto-update during unlisted dogfooding — every fix requires hand-copying a rebuilt `main.js` to each desktop's vault plugin folder and reloading Obsidian, and a machine forgotten in that round is a machine running OLD IDENTITY LOGIC against a shared vault. Observed consequence, day one after the timescale-guards fixes: an updated Mac left a merge-corrupted line alone (the `^dg-`-anywhere rule) while a pre-fix plugin on another desktop, observing the same vault through Obsidian Sync, re-stamped it — the exact compounding the fix closed, re-opened by version skew alone. This is the same staged-rollout exposure this section exists for, and it caught a fully-controlled fleet; the general lesson is that "the fleet" includes every Obsidian install with the plugin enabled, not just every dayGLANCE install. Mitigations that exist today: plugin-side changes that only REFUSE actions (skip rules, write gates) degrade safely under skew — a stale plugin does old harm, never new harm from the fix — so identity-affecting plugin fixes should keep the paired dayGLANCE-side half (as fix 3 did with `blockIdSuffix`), which auto-updates and can refuse to compound what a stale plugin writes. *Corrected from the field (2026-08-31, next morning): the fleet DOES have an auto-update channel during dogfooding — Obsidian Sync's "installed community plugins" sync carries `main.js` itself, so a rebuilt plugin copied to ONE desktop's vault propagates to every synced desktop. Two caveats keep this record's spirit: a running Obsidian does not hot-load updated plugin files — each device executes the old build until its Obsidian restarts (the per-device tell is the bridge panel's stamping line, which only a new build's heartbeat carries) — and it is the same sync toggle whose silent flip stripped the pairing in the data.json incident, so it is load-bearing in both directions. The deploy checklist becomes: rebuild, copy once, let Sync settle, then restart Obsidian on each desktop as it is next used, verifying the stamping line.* BRAT or directory distribution (auto-update proper) still arrives with the §3.8 submission milestone.

### 3.10 The ownership model — the seven rulings in one place

Seven ownership rulings landed across Phases 3, 4, and 6. Each was made deliberately, with its reasoning recorded where it landed; this section exists so the MODEL is legible in one place instead of seven. The rulings are coherent because they all answer the same question — *whose record is this?* — and the answer differs by what kind of thing the value is, not by which side touched it last.

**1. The vault owns titles.** (Two-sided retitle policy, Phase 3 / #1465; `utils/obsidianTitleConflict.js`.) A title is user-authored content and the vault line is its document. One-sided edits resolve silently in the editor's favor; a two-sided conflict is won by the vault, with the dayGLANCE rename preserved as a durable record in `task.notes` — a lost sentence needs preserving.

*Except a damaged line (2026-11-27 and 2026-11-28, device tests).* A line whose title still carries `^dg-` once its trailing token is split off (two lines run together, a doubled token, a token typed mid-line) says nothing about the title: the merge keeps the title the task holds and reads the rest of the line (`carriesStrayBlockToken`, `mergeParsedObsidianTasks`). A device on a build without that rule takes the damaged text and stamps it, and its newer copy won last-writer-wins whole on every device. So a copy whose title or line text carries `^dg-` now keeps the clean text of the copy on the other side of any merge (`carriedObsidianTitle`, `packages/dayglance-vault/src/obsidianTitle.js`, used by both tiers and the apply step), each field on its own; a clean winner, a real retitle, is never overridden. The carry cannot help a device that holds only the damaged copy: its title stays until a clean report of the line, or every device runs a build with the rule.

**2. The vault owns the metadata fields it demonstrably edited.** (Per-field vault-edit adoption, Phase 4 Step 2; `vaultMetadataEdits` in `src/obsidian.js`.) Mapped Tasks metadata (due, scheduled, priority) adopts from the vault when — and only when — the field's serialized value actually changed in the line since our last observation, detected by the same base comparison the title policy uses, at field grain. An untouched ⏳ sitting in an edited line never clobbers a dayGLANCE reschedule; add, change, and REMOVE all adopt; the same-field two-sided race resolves vault-wins, consistent with titles. **Deliberately without a notes record** — a decision, not an oversight: a lost priority is one of four values, re-set with a tap, and the vault's version is still visible on the line; a lost sentence of prose is neither. The rejected alternative (first-import-only mapping) recreated exactly the failure mode rejected for 🔁 — a user annotates an imported task in Obsidian and dayGLANCE silently does nothing. Read support that only reads once, at first import, doesn't do what its name promises.

**3. dayGLANCE owns completion timestamps.** (Completion-timestamps feature / #1470.) App wins when it has a value; the vault marker fills the blank. A completion timestamp is dayGLANCE's own record of an action dayGLANCE performed, and the vault marker is an *echo* of it — letting a stale echo overwrite the source would be backwards. The adoption case (marker present, app blank) is import, not conflict.

*Amended 2026-11-27: a completion the vault makes is dated by the vault.* When the app's copy is open and the line arrives checked, the app's blank `completedAt` describes the open task, not this completion, so it does not win. The record takes the line's marker when it carries one, else the note's real mtime, else the time of the merge, and never a time earlier than the app copy's `lastModified` (the last moment the task is known to have been open), so a stale mtime or an old marker on a reopened line cannot date the completion before the reopen. A box ticked by hand without the Tasks plugin's done date used to import with `completedAt: null`. The rule lives in `vaultCompletedAt` (`src/utils/mergeObsidianTasks.js`); once the app copy is completed the next pass carries the stamp, so it is decided once and writes nothing back to the line.

*And kept through sync (2026-11-27, device test).* Every device applies the same observation, and a device on a build without that rule records the completion with no stamp. Its copy is newer, so it won last-writer-wins whole and the stamp was gone everywhere. A done copy without `completedAt` now takes the stamp of a done copy on the other side of any merge (`carriedCompletedAt`, `packages/dayglance-vault/src/completedAt.js`, used by both tiers and the apply step). A reopen and the winner's own stamp are never overridden. The carry cannot help when the stampless copy reaches a device before that device has applied the tick itself: that device then sees a done task and has nothing to carry, so the stamp is missing until every device runs a build that stamps.

**4. dayGLANCE owns task state.** (The founding rule, pre-Phase-2: "Obsidian controls task existence and initial values.") Completion is OR-merged: a box checked on either side completes the task, and **unchecking a line in Obsidian does not reopen it in dayGLANCE** (kept on review, 2026-11-27). A reopen is made in the app, which clears `completedAt` and writes the unchecked box back to the line. Scheduling, colors, durations, notes, subtasks, project links and the rest belong to the app once a task is imported — except where rulings 1–2 carve out the line-derived values the vault demonstrably edited.

**Correction record (2026-09-02) — owned scheduling is enforced in the vault, not only in memory.** Ruling 4 says dayGLANCE owns scheduling once a task is imported, and the merge enforced it by copying DG's time over the line's in app state. But the WRITEBACK only fires on a DG-side transition — it diffs the task against a snapshot — and the post-scan snapshot was built from the merged, already-DG-valued task, so a line whose time disagreed with DG's read as "no change" and was never written. The field case: the y0bm31lo war ate the writeback of a DG-side move (10:15 → 09:30), leaving the line at 10:15 and DG at 09:30 with nothing left to trigger a write, indefinitely and silently — ownership true in memory, false in the file the user reads. *The rule now:* the scan and observation pipelines report a line that CARRIES a time different from DG's (`lineSchedule`), and the writeback snapshot records the LINE's time for that task (`utils/obsidianWritebackSnapshot.js`); the ordinary writeback diff then sees DG's time as a change and writes it through the existing path — no new write code, the same latch, pattern, and commit-on-enqueue discipline. Consequence, deliberate: a time edited by hand in Obsidian is reverted on the next scan. It was already discarded from DG state under this ruling; the vault now shows the ruling instead of hiding it. Narrow by design: only a line that carries a DIFFERENT time; an untimed line of a DG-scheduled task is not a different time and is left alone (its own ruling, if ever); a vault ⏳ edit the merge adopts under ruling 2 makes the two agree and reports nothing, so adoption and enforcement cannot fight. The rejected alternative — adopting the line's time as a "demonstrable edit" like ⏳ — has no record of what DG last wrote to the line (the leading time is not part of the raw title), so it cannot tell a vault edit from a lost writeback, and it would carve scheduling out of DG ownership in a second place. Pinned by `obsidian.ownedScheduleEnforce.test.js`.

**5. The vault owns existence, and the recycle bin loses to it — visibly.** (Bin-versus-vault, Phase 6; `utils/obsidianBinRestore.js`.) A task binned in dayGLANCE whose line still exists in the vault is restored from the bin, with the reason attached to the task. This is ruling 4's founding clause executing correctly — the vault controls task existence, and the re-import IS that rule; the bug was never that the vault wins, it is that it won silently and repeatedly (the bin copy's deliberately-fresh delete stamp beat the re-import's epoch `lastModified` in the cross-list reconciler, which deleted the imported copy every cycle while the next scan resupplied it — a #1455-class delete/resupply loop). Bin-wins was rejected because it would mean dayGLANCE suppressing a line that exists in the user's file — the app deciding a vault line shouldn't count, the shape refused throughout — and would require a tombstone channel the vault never sees (there is no delete intent by the Phase 6 scope ruling): exactly the split-brain state the availability note below warns about. The honest cost, accepted: binning is an explicit user action and telling the user no is unfriendly; but the alternative is a line sitting in their daily note that dayGLANCE deliberately ignores forever, which is the invisible divergence vault-is-ground-truth exists to prevent. Surfacing follows ruling 1's precedent (#1465): the restored task carries a durable line in `task.notes` — lighting the card's notes button on the exact object the user is confused about — plus a transient toast. The un-bin necessarily repeats while the line exists, but the notes record is deterministic and idempotence-guarded, so repeated binning (or N devices racing) never stacks a second entry. In plugin mode the restore fires when the note is next observed (observations are per-changed-note), the same availability bound as deletion detection. This ruling is the clearest illustration of the model's through-line: the vault owns existence, and where dayGLANCE disagrees, dayGLANCE explains rather than overrides.

**Correction record (2026-09-01) — the cross-list survivor rule.** The restore, as first built, had a hole and the scan tier had a latent war primitive; together they produced a single-machine delete/resupply war (`obsidian-dg-y0bm31lo`, the war guard's first live catch). *The hole:* the restore indexed only the scan pass's own output and placed the un-binned copy by `_deletedFrom` with a stamp fresher than everything, without asking whether a LIVE copy of the id already existed in the other list. The user had two copies (a scheduled one and a project-card inbox one), binned the inbox copy, and the restore resurrected it beside the live one — a second live copy with the winning stamp. *The primitive:* the scan's merge context built its lookup in two passes and let the inbox pass silently overwrite the scheduled entry, leaving the id in BOTH move-sets; routing then inverted against the line (a scheduled-shaped line became an inbox record carrying a `startTime`), and the outer merge dropped the copy the DB tier had just chosen to keep. The DB tier (`reconcileCrossList`, newest-wins) and the scan tier resolved the same collision in opposite directions, each undoing the other every cycle, indefinitely, with no peer involved. *The rule now:* (i) a bin entry whose id is still live in app state, either list, is a binned duplicate — dropped and reported as `superseded`, never restored (ruling 5 is untouched for a task whose ONLY copy was binned); (ii) an id live in both lists is resolved by the scan exactly as the DB tier resolves it — newest `lastModified` wins, ties to the scheduled list per `CROSS_LIST_PRIORITY` — so both tiers pick the same copy and the state converges in one cycle. The alternative, the line's shape deciding, was rejected because it leaves the DB tier disagreeing whenever the newer copy sits in the other list: the same war with the polarity flipped. Membership in a list is evidence of a user's move only when it is unambiguous. Pinned end to end by `obsidian.crossListWar.test.js`, which replays the field objects through the real parser, context, merges, and reconciler and asserts a one-cycle fixed point.

**Correction record (2026-09-06, the night of the SSE re-arm) — the inbox exception keeps the inbox copy's RECORD, and an inbox task scheduled onto another day gets its date prefix.** Six inbox tasks scheduled on the Mac for the next day flipped back to the inbox fleet-wide within a minute, and one line lost its middle to an editor merge on the way. Two defects, one incident. *(a)* The writeback decided "rescheduled to another day" by comparing the task's date with its snapshot date, and an inbox task's snapshot has none — so the six lines got a time and NO inline date prefix, and every parser read them as today (`dateChanged` in the writeback now falls back to the note's own date; the writer clears the prefix when a task moves back onto the note's day, `noteDate` in `updateTaskLines`; harness scenario 13). *(b)* A second desktop's plugin reported the rewritten note before that desktop's DB pull had delivered the schedule, so its merge met a timed line with an inbox copy. The user-move rule kept the task in the inbox — correctly, that rule is what protects a fresh unschedule from a stale read of the still-timed line — but built the inbox copy FROM THE TIMED LINE: an inbox record carrying a date and a start time, the war shape `buildExistingObsidianTaskContext` already names. That record differed from the stored copy, re-stamped with a fresh `lastModified`, pushed, and outranked the real schedule. **The ruling (three options weighed: vault wins on a timed line — fixes this and reintroduces the bounce; judge by statement time — right both ways, needs an mtime observations do not always carry; keep the decision, fix the record): the inbox exception keeps the stored inbox copy's shape, byte for byte.** No winner changes; the losing side simply stops fabricating a timestamp, the same defect class as the phantom re-stamp of the same day, and the DB tier delivers the answer on the next pull. The mirror case is a no-op for the same reason. Harness scenario 14 replays the sequence on a second device; `obsidian.inboxRecord.test.js` pins the record. *A third defect surfaced in the ruling's first test run:* the legacy hint (`obsidianLegacyId`) is recomputed from the line's content AND date every parse, so an inline date prefix, or a note moved to another path, flips it on a task already matched by its id — the stored copy said one hint, the re-parse another, the compare read an edit, the task re-stamped (the three App Store Connect rows ping-ponging after their note moved were this). An id-matched task now keeps the hint it has; a copy with no hint takes the parsed one, because the vault-wide deletion detector reads hints off the scan to rescue a stamped legacy key (`keepExistingHint`). That closes the first piece of the legacy-hint item; the plugin's duplicate-token dedupe scope remains. *Recorded beside this, unresolved:* a time typed BY HAND in Obsidian onto a task that sits in the inbox is silently ignored until the app schedules it — the time prefix is not among the fields the vault-edit adoption (ruling 2) covers. Whether it should schedule the task or be visibly refused is its own ruling (§8); "nothing happens" is not the answer either way.

**6. Existence divergence is judged at the vault's statement time — the note's mtime.** (Revival stamping, Phase 6; `reviveScannedAgainstTombstone` in `utils/mergeObsidianTasks.js`.) **The tombstone question is an EXISTENCE question, and the honest timestamp for "does the vault say this line exists" is the note's mtime — the vault's statement time. The task record's `lastModified` answers a different question: content LWW. Those two questions happened to share a field, and that is what made the documented "a later re-creation in Obsidian wins" rule nominally true but mechanically inert for tasks** — a fresh import carries an epoch `lastModified`, so a line deleted and retyped verbatim (same content hash; or, for a stamped task, the deterministic `deriveBlockId` re-minting the tombstoned token — the come-back-then-vanish flicker) lost to its tombstone until the 60-day GC, a latent direct-mode trait that note-scoped inference (the availability note below) made common. The ruling: when a SCANNED row — a line the batch actually read out of its note — would be dropped by a tombstone OLDER than that note's mtime, the row is admitted with `lastModified` lifted to the note mtime, in that one case only. The lift is what makes the revival propagate: the revived row out-LWWs its tombstone at the `applyEngineData` gate, the `mergeSync` cleanse, and the push guard with no changes to any of them. **This makes the documented rule actually true, which is ruling 4 (the vault controls existence) working rather than being amended.** Two recorded rejections, because both will be proposed again: *(i) stamping every fresh import with its note's mtime* — epoch on fresh imports is LOAD-BEARING: a bare re-parse carries none of the app-only fields (projectId, color, notes, assignedUserSyncIds, completedAt), so an mtime-stamped default-filled copy from a cold-open or vaultless device would beat another device's real record in row-level LWW and wipe those fields fleet-wide; epoch guarantees a parse never beats a record — don't change it, and note that WIDENING the revival condition beyond "tombstone exists AND the note was written after it" reintroduces exactly this hazard; *(ii) clearing the tombstone key on reappearance* — `deletedObsidianKeys` merges grow-union, newest-per-key, so a local removal is re-added by every other device's copy; removals structurally don't stick in that channel, and out-timestamping the tombstone is the only durable win. Retained rows are deliberately not revived (their notes are not in the batch, so there is no fresh vault statement to lift from); a stamped task transiently dropped that way returns on its note's next observation, which the stamp's own write guarantees exists. *(Amended 2026-09-05, audit M10, the revival half: the evidence is REAL mtimes only. Two writers fabricated one — the native scan falls back to "now" for a bridge build that reports no mtime, and the inbound module falls back to the observation time for a note reported without one — and either, read as the vault's statement time, is always "after the deletion": every tombstoned row in such a note revived on every scan. The text stamp keeps its fallback (it is a note-text LWW stamp, and was never wrong as one); the revival map is now built separately from real mtimes alone (`noteMtimes` on the scan and observation results), and a note without one is no revival evidence at all — the row stays gone until a device with a real mtime sees it. The deletion-stamp half of M10, a missing observation mtime making a deletion stamp read as observation time, is a plugin matter — the plugin always reports the mtime — and a deleted note is deliberately stamped at its sighting.)*

**7. The plugin stamps before it reports — NORMALIZE-THEN-OBSERVE.** (Phase 6, the duplicate-class closer; `stampUntaggedTaskLines` in the shared package, wired in the plugin's `emitObservation`, gated by the config row's `blockIdWrites`.) **This is the class-level fix, and the record should say why. All four duplicate incidents share one root — an untagged line existed long enough for something to act on it. The three prior fixes each repaired a layer: bookkeeping (#1482, #1490), guard evidence (#1492), janitor (#1491's note-scoped inference). This removes the root: with the plugin stamping before reporting, no observation dayGLANCE receives contains an untagged task line, so "visible in dayGLANCE" structurally implies "already stamped" with no timing involved. Racing to stamp faster can never close the window, because visibility precedes the round trip by construction — that kills the alternative rather than merely losing to this one. And the "identity assignment in two places" objection doesn't survive inspection: `deriveBlockId` is deterministic from (date, rawTitle) precisely so any number of minters agree unanimously. The policy stays in one place — the shared package. Only the trigger exists in two.** *Consistency with §3.6, stated explicitly rather than carved out: stamping is not interpreting. It writes a fact — a derived, unanimous block id — and then reports state. It never classifies an edit as a rename or a delete, which is the thing §3.6 was drawn to prevent; observations still report file state and nothing else (the state now includes a token the plugin wrote, which is a real vault fact). The boundary moves where identity assignment FIRES, not where it's defined.* Mechanics that keep it safe: parse parity is the stamper's contract (it lives beside `parseTasksFromMarkdown` and stamps exactly the lines the parse would import untagged, deriving from exactly the parse's rawTitle — otherwise unanimity breaks in the race window against the backstop); **the WRITE RULE (corrected — see below): never write a note whose editor buffer differs from disk; write open-clean notes through an EDITOR TRANSACTION (`planStampInsertions`, the stamper re-expressed as per-line edits so the two paths cannot diverge — an editor transaction composes with concurrent typing instead of racing it, eliminating the check-then-write window rather than narrowing it); write closed notes through `Vault.process` (no buffer exists to clobber). Dirty is detected DIRECTLY — `MarkdownView.getViewData()` is the live buffer, unsaved keystrokes included, so buffer ≠ disk IS the condition — and a dirty note defers the stamp AND its observation together (unstamped state is never reported), uncapped: deferral is bounded by human behavior, since Obsidian's own save lands ~2s after typing pauses and clears the condition. A clean buffer is necessary but not sufficient — the CURSOR GATE (the fifth lesson, below) additionally defers any line holding a live cursor, because a save certifies a pause, not a finished line.** The write gate is FAIL-CLOSED: stamping requires the config row's `blockIdWrites` to be exactly `true` — no config row seen, or a row from a build predating the field, means no stamping, because not stamping is recoverable (the backstop covers it) and stamping against the user's setting is not. dayGLANCE-side stamp-on-sight STAYS as the backstop, deliberately not removed as redundant: it covers everything the plugin isn't positioned to see (plugin closed, mobile vault), and direct mode is unchanged. Lines dayGLANCE already imported untagged still resolve through the existing hint adoption and the stamped-orphan sweep.

**The write rule is a corrected ruling, and the correction itself is the record (the 2026-08-31 truncation — this project's first and only unrecoverable data loss).** *What was claimed:* the stamp fired on the observation debounce, "≥2s after the note's last save, when the editor buffer is normally clean," deferred while the note was the FOCUSED editor file, capped at ~10s, then stamped anyway via `Vault.process`; the recorded residual said a dirty-buffer merge might at worst drop *our token*, which would re-stamp on the next save. *Why it was wrong — and the generalizable lesson, which matters more than the cap value:* **the ≥2s-after-save mitigation fired exactly when it was least safe. Obsidian DEFERS saves during sustained typing, so "2 seconds since the last save" is satisfied precisely when the buffer is maximally dirty — a timing heuristic keyed to the wrong event is not merely imprecise, it can be ANTI-CORRELATED with the condition it is meant to detect.** Past the cap, `Vault.process` — atomic against *saved* state only, structurally unable to see the buffer — stamped the last mid-word save; Obsidian reloaded the open note from disk and the user's unsaved keystrokes were destroyed, truncated mid-word with the token appended after the truncation (and the note-scoped inference then correctly tombstoned the full-text task whose line no longer existed — every layer behaved as specified; the cap's specification was the bug). The "token dropped at worst" claim is RETRACTED: the dirty-buffer reconcile can discard the USER'S side, which is the unrecoverable side. The focus proxy also had a blind spot the real rule closes: a dirty note in a BACKGROUND pane was never protected at all. *What replaced it:* the real condition instead of the proxy — dirty by direct buffer-versus-disk comparison, uncapped deferral, editor-transaction writes for open notes — chosen on the trade the cap got backwards: starving dayGLANCE of a note someone is typing in is recoverable; destroyed keystrokes are not. **This is the third time in this project a proxy stood where the real condition was available — after gate (a)'s enumerated triggers (the rule was "every identity move," not a trigger list) and gate (b)'s baseline clearing (the evidence was archivable, not disposable). The pattern is the thing worth remembering: when the real condition is readable, read it.**

**The sibling lesson — cycles versus wall-clock (the 2026-08-31 SSE-speed war, the day after the truncation).** Same family as the proxy lesson, recorded beside it deliberately: **a guard expressed in cycles is a guard whose meaning changes when someone speeds up an unrelated path.** Phase 7 shipped no ownership change and no guard change — it changed the TIMESCALE, shrinking "one cycle" from minutes to ~2 seconds — and three things that were safe at 30 seconds were not safe at 1 second, composing into a two-device feedback war (`s34iqu ↔ dg-` round trips every ~1.5s, tokens auto-merged into the middle of titles, 429 storms) in which every layer behaved per spec. The three, and their fixes, one commission: *(1) intent applies wrote raw into live editors* — at poll speed an intent landed minutes after the user's attention had moved on; at SSE speed it landed ~1s after the dayGLANCE action, exactly when the Obsidian buffer is most likely dirty, and Obsidian's auto-merge became a corruption engine (fixed by extending ruling 7's write rule to `applyOne`: dirty defers, the drain retries — the same rule, the shared dirty check, not a parallel one; and the stamper/`blockIdSuffix` now refuse any line carrying `^dg-` anywhere, so a merge-corrupted line can never be compounded by either minter — damaged lines are a human's). *(2) The deletion confirmation hold counted fetches* — "commit on the NEXT successful fetch" implicitly meant "minutes later" under the 5-minute poll; at SSE speed the janitor OUTRAN the replication it was waiting for, committing mid-flight cross-device states as deletions (fixed: the hold is ≥90s of WALL-CLOCK absence plus a subsequent complete fetch — independent of cycle speed by construction: faster cycles re-check absence more often, never conclude it sooner). *(3) The retire/tombstone pair had no oscillation breaker* — the guard's conservative refuse-then-heal was self-correcting at a cadence where humans and Obsidian Sync converged between rounds; at trigger speed it became one half of a perpetual loop (fixed: the retirement-heal breaker, `#1455`'s streak shape — three same-entity heals in ten wall-clock minutes while the retirement's successor stays tombstoned-not-live — LATCHING to an error rather than cooling down, because that contradiction does not resolve by waiting). The rule going forward, stated once here rather than per-incident: **when the real unit is wall-clock time — replication convergence, human editing rhythm, "long enough that this cannot be the same event" — use wall-clock time. A cycle count is a time proxy that someone will eventually invalidate by making cycles faster, and they will be changing an unrelated path when they do.** A code sweep at fix time found the remaining cycle/count-denominated guards and they are NAMED in the fix PR rather than silently converted — the two worth watching are the plugin's `HWM_PERSIST_GAP` (a data.json persist gap denominated in seq units, sized in the comment as "a normal editing day", which the account-global seq rate can compress) and the own-ack rings (64 entries standing in for "an echo arrives within seconds"). *(Both closed 2026-09-05: HWM_PERSIST_GAP investigated and left as a replay bound — it was never the churn, whose real address was the fleet-shared data.json, closed by device-local plugin state (Phase 6's build record; `localState.ts`, PR #1547); the own-ack rings on both sides re-denominated in wall-clock time, ten minutes, with a capacity backstop that bounds memory rather than standing in for time — a bulk delete of more than 64 rows no longer evicts live acks.)* *(One more member of the family, closed 2026-09-05 — audit M6: the wrapper's glitch-heal had no end. A skipped row the heal could not resolve withheld the post-cycle snapshot so the row stayed in the diff baseline and the heal retried — the right first response to a transient, with no cap at all, so a persistently unhealable row (undecryptable, a per-row failure, a client with no row-get) withheld the snapshot forever, re-ran the whole guard classification every cycle, and kept the frozen baseline re-diffing every since-changed row. The engine's own quarantine caps its retries; the wrapper's heal now does too, denominated per this lesson: three unresolved attempts spanning at least ten wall-clock minutes RELEASES the id — the snapshot saves without it, nothing is deleted, the vault row is untouched, and a later pull that lists it re-admits it. `sync/glitchHealLatch.js`; a streak of three attempts inside the floor does not latch, pinned.)*

**The fifth lesson — PREMATURE IDENTITY ASSIGNMENT (2026-08-31, the "W ^dg-...atch tennis" line; the cursor gate).** Same family as the proxies, one door down: **the stamp trigger fires on save-plus-debounce, and a save certifies a PAUSE, not a finished line.** Obsidian autosaves precisely at pauses, and a pause mid-word is common. The incident: the user typed `21:15-21:45 W` and paused mid-word ("Watch"); the buffer went clean; the stamper — correctly, per every rule then in force — minted identity for the fragment (`21:15-21:45 W` is a perfectly valid task line to the parse) and the editor transaction appended the token at the line's end, which WAS the cursor position; resumed typing landed after the token, splitting the word around the stamp (`W ^dg-bi3n2qafatch tennis on ESPN`). **Stated explicitly: no write rule was violated.** #1498's rule correctly answered "is it safe to write now" and the answer was yes — the buffer was genuinely clean and nothing was destroyed. The question that went unasked was whether the line was FINISHED — the trigger treated "saved" as a proxy for "complete." *The fix (the cursor gate, `partitionStampPlan` in the shared package, wired in the plugin's open-clean stamp path):* skip any plan entry targeting a line that currently holds a LIVE editor cursor, and defer that line to the next pass. Scope decisions of record: **per-line, not per-note** (a "no open editor" rule would effectively stop stamping — leaving notes open is normal — and reopen the untagged-population problem normalize-then-observe exists to solve); **no cooldown** ("don't stamp a line edited in the last N seconds" is the proxy version of this condition, and proxies now have three recorded instances of aging badly); **deferral resolves on its own** (the cursor moves when the user clicks elsewhere or switches away — no timer, no cap). One definitional decision made at build time, stated as a deviation because the commission's mechanism needed "cursor" made precise: a live cursor is one that can actually RECEIVE keystrokes — an editor with focus. Parked cursors in background tabs are deliberately NOT honored: a parked cursor never moves on its own, and because ruling 7 couples the stamp and the observation, honoring it would defer the whole note's reporting indefinitely for the commonest entry pattern (type a line, switch away, cursor left resting at its end) — the exact starvation the per-line scope was chosen to avoid. The accepted residual: a mid-word switch-away-and-back can still split a word around a stamp — rare, humanly bounded, and inert afterward (the `^dg-`-anywhere rule keeps either minter from compounding the damaged line; it imports untagged and waits for a human).

**The sixth lesson — THE CONFIG-NULL FAIL-OPEN HOLE (2026-08-31, later the same night; the fragment factory).** Ruling 7's invariant — no observation dayGLANCE receives contains an untagged task line — turned out to be CONDITIONAL on a cache nobody had named as load-bearing. The plugin's copy of the `meta:config` row lived in memory only, refreshed solely when a drain paged over the row; after any plugin reload the row's seq sat below the persisted drain cursor and was never re-listed, and the dayGLANCE side's publish-once guard was PERSISTED in localStorage, so even "restart dayGLANCE" could not republish it. With config null, `bridgeConfigAllowsStamping(null)` is false — correct, fail-closed, exactly as designed — but the gate guarded the ENTIRE normalize-then-observe block: stamping, the write rule, the cursor gate, AND ruling 7's stamp/observe coupling. The report itself still ran. **Fail-closed for writes had silently become fail-open for reporting**: the plugin shipped unstamped, mid-typing daily-note states at autosave cadence, and dayGLANCE imported each pause as a task ("Testing to see if Claude knows" arrived as three fragments). The diagnosis was also this project's costliest, because the state was INVISIBLE — every panel showed a healthy paired bridge while the one fact that mattered (this plugin has no config) had no surface anywhere; a remote-observer hypothesis and a workaround built on a misread guard both had to be falsified by the user before the code was read closely enough. *The fixes, each aimed at a different leg:* the plugin PERSISTS the config beside the cursor it rides under (`BridgeState.config` in data.json) and recovers it by a single-row GET per pairing generation when null, so config-null can only mean a fresh pairing's first seconds; daily-note REPORTING now fails closed while config is null — the report waits, re-armed per path, making ruling 7's invariant unconditional rather than conditional on a cache; the publish-once guard moved to module memory, keyed on (pairing generation, value) — every dayGLANCE session republishes once, so a republish is always REACHABLE, and a re-pair's rotated subkey (under which the old sealed row is unreadable) republishes too; and the invisible state got a surface — the heartbeat carries a stamping tri-state (`armed` / `off` / `no-config`) that both bridge panels render, with `no-config` loud. The lesson, stated for the next cache: **a fail-closed gate is only as closed as the path it gates — when one condition guards several coupled obligations, verify that failing it disables ALL of them or NONE, and name every cache whose loss changes an invariant's truth.**

**The seventh record — THE DB-TIER RETIRE/TOMBSTONE WAR (2026-08-31, the same night's third incident; the tripwire exercised).** The fragments' cleanup collided with their retirement bookkeeping and produced a war one tier DOWN from the vault-file wars: dayGLANCE's own DB sync, at ~2s a round while Obsidian ran. Three interlocking pieces, each per-spec in isolation, verified against logs and the engine source: **(1) the resurrection primitive** — the engine's push has no delete POLARITY: `pushDirtyRows` re-classifies each dirty id at push time by mirror presence, the pull runs BETWEEN the snapshot diff that authorized a delete and that push, and a push never advances the pull cursor, so the device's own pushed rows re-list on every pull — the pull re-supplied the "deleted" row into the mirror and the blessed delete silently flipped into an upsert (`written:2 deleted:0` on a delete-only dirty set; the client's own WRITE LOOP detector named the `upsert -> delete -> upsert` shape); **(2) the re-mint edge** — stamp-on-sight re-derived the SAME dg successor for each resurrected legacy row (determinism is the unanimity feature everywhere else), re-recording the retirement and re-creating a successor row the tombstones killed at the next apply boundary; **(3) the trigger fuel** — each round's writes produced seqs the maxSeq-only own-ack ring couldn't cover, so SSE nudges ran the loop at trigger speed (closing Obsidian froze it to poll cadence — the plugin's intent-consumption deletes were the metronome). Fix 4's retirement-heal breaker never fired: it guards the SKIPPED/heal arm, and these rows propagated as `retired`/`tombstoned` every cycle. *The fixes:* **the re-mint refusal** at the minting site (`isTombstonedRemint`: a derivation whose retirement is already on the record with the successor tombstoned-not-live is a completed identity move, not a new one — refuse loudly; a live successor or a tombstone-less absence still mints); **the polarity reassert** post-pull (`reassertPropagatedDeletes`: weigh each pull-resupplied copy against the evidence that authorized its delete — tombstone still at-least-ties → evict the copy so the push stays a delete; genuinely newer → the flip IS correct newest-write-wins); **the delete-propagation streak latch** (the same id delete-propagated a 4th time in 10 wall-clock minutes latches for the session — the shape-agnostic wall for the propagate arm, so the NEXT composition of correct rules hits it without needing its own diagnosis first); and **own-ack coverage for every seq** (the server emits one nudge per batch but one per `deleteRow`; the engine's client now records each delete ack's seq, not just the folded max). *Addendum (2026-09-05, the stray row): the apply-boundary gate's third face had a hole of its own. Dropping a tombstoned-and-older pulled row kept it out of state, but a device that never admits a row never snapshots it, so its diff never sees it vanish, the guard never propagates a delete, and the cursor moves past it — the VAULT row outlived every device's tombstone, invisible to dayGLANCE and visible to anything reading the vault directly (the plugin's sidebar mirror showed a task dayGLANCE had dropped a day earlier; a sidebar completion on it was then held for the seven-day stale window). The gate now drops AND marks the entity dirty, the ghost-containment shape: absent from the mirror, the id is pushed as a soft-delete the same cycle. Rows already past every cursor are reachable only by hand — `window.__dayglance.purgeVaultRow('tasks:<id>')` (mark dirty, one cycle) or `window.__dayglance.resyncVault()` (cursor reset and reload, so the full re-pull runs every stray through the gate) — documented in the companion spec 4.2. Pinned by the echo-war suite's stray-row case.* And per the Phase-7 assessment's tripwire — three wars in one night is a new class, not a named leftover — **dayGLANCE's SSE nudge consumption now defaults OFF** (`sseNudgesEnabled`, localStorage escape hatch `dayglance-sse-nudges`), reverting to the 5-minute/2-minute polls and the plugin's 30-second drain until these breakers are proven against live traffic; the plugin's own SSE stays, since every war cycle must pass through dayGLANCE's drain. *Addendum (2026-09-05, audit M9, the fuse): the refusal needs both legs on the record, and each pruned at the same 60-day window keyed on its OWN timestamp — the retirement's `retiredAt`, the successor's `deletedAt`. The tombstone is stamped after the retirement it kills, so the retirement aged out FIRST, the refusal disarmed while the tombstone and the untagged line still stood, and the oscillation could resume, damped only by session latches. Now an aged retirement is kept while a tombstone that itself survives the cutoff names its direct successor (`pruneRetiredTaskIds` takes the post-prune bundles; both transports pass the same ones, so the lockstep holds): the two legs prune together, at the tombstone's age. Bounded, and the end state is convergence, not the war — with the refusal armed nothing re-stamps the tombstone, so at 60 days from the kill both go and the next mint creates a successor no tombstone kills. Pinned in `retiredTaskIds`, `tombstoneRetention` and `mergeSync` tests.* *Addendum (2026-09-05, the phone-soak duplicate — a delete/resupply loop the war guard froze as a visible duplicate, one task on the timeline AND in the inbox on the Mac): the resupply was the apply's rescue pass (`utils/rescueUnsyncedTasks.js`, the ala7ur flicker fix that made Obsidian tasks rescuable). It runs per list and saw only its own list: a cross-list move made on the phone (inbox → scheduled) arrived as "the id is gone from the inbox result", the rescue found the old inbox copy in prev — rescuable, untombstoned, since a move leaves no tombstone — and put it back, undoing the reconcile's choice every cycle; the next diff saw it as new, the push soft-deleted its row, the reconcile dropped it again, the rescue re-added it. Three rounds in ten minutes tripped the guard, which kept both copies — exactly its job, and exactly the tell. The rescue now takes the ids live ANYWHERE in the incoming result (both lists and the recycle bin, the same set the retirement pass uses) and never rescues one: an id the merge placed somewhere is governed by the merge, and its absence from THIS list is a move, not a loss. Not phone-specific: any Obsidian task scheduled from the inbox on one device while another device still held the inbox copy. Closed before the SSE re-arm on purpose — at trigger speed this shape is the war class.* *Addendum (2026-09-05, audit M5 and the cursor gap): two smaller faces of the same resurrection primitive. (M5) Because a push never advances the pull cursor, this device's own pushed rows re-list on the next pull — and the wrapper invalidated the row's push ack on EVERY applied pull row, its own echo included. Under a withheld snapshot the stale baseline then re-marked the row dirty, so an insert-only row (a singleton bundle, a recurring template — kinds whose merge with their own echo is the identical set) re-pushed once, identical, seq-advancing, every other cycle. The ack now survives when the applied mirror row hashes to exactly what was acked — the same hash the snapshot uses — and drops only on real remote content. (The cursor gap) The device-cursor report read the live HWM and ran BEFORE the commit; a commit-phase throw then rolled the HWM back, leaving the server's `lastSeenSeq` ahead of what this device had kept, and a tombstone the server GC'd in that gap was never re-pulled. The report now runs after the commit and the snapshot save, so the server never believes this device consumed more than it committed. Both pinned in the wiring suite.*

**The seventh lesson — PREMATURE IDENTITY ASSIGNMENT, THE CROSS-DEVICE ARM (2026-08-31, the fleet's first stamping-armed morning; the "13: ^dg-q6wlym0v" line).** The fifth lesson's incident, one ring out — and it only became REACHABLE the first morning the whole fleet ran stamping-armed simultaneously, which is worth stating as its own sub-lesson: a guard proven on one device is unproven against the fleet. The incident, token-verified: the user typed three keystrokes of a new task line on one desktop; Obsidian Sync shipped that mid-composition snapshot within seconds; a second desktop found the fragment closed/clean/cursorless — every local rule satisfied — and minted identity for it (`deriveBlockId('2026-08-31','13:') = q6wlym0v`, the exact token on the corrupted lines); the stamped write synced back into the author's DIRTY buffer, where Obsidian's auto-merge anchored on a fuzzy `13:` context and spliced the token into the WRONG line. **The cursor gate could not reach this by construction: it is local — device B cannot see the cursor on device A.** "Clean and cursorless on B" is anti-correlated with "finished on A" during active cross-device typing — the fifth lesson's proxy critique verbatim, with the real condition now unreadable in principle rather than merely unread. *The rule considered and rejected, recorded because the refutation is a mechanism:* stamp only lines observed byte-identical across two passes, no clock. It fails on a receiving device because between Sync deliveries the file is FROZEN — the deferral re-arm loop (2s) re-reads identical bytes trivially, so "unchanged across two looks" is evidence about Sync's delivery quantization, not about the line; it would have replayed the incident at +4s instead of +2s (the frozen-bytes trace). The identity requirement itself survives the refutation — it is what makes the waiting EVIDENCE rather than cooldown — but it needs a floor to straddle a delivery. *The adopted rule (`settleStampPlan`, `STAMP_SETTLE_FLOOR_MS`):* a receiving-posture device stamps a new untagged line only on byte-identical re-observation at least 10 seconds after first record; any change re-records and restarts the wait; state is memory-only (nothing rides data.json) and pruned each pass to lines still in the stamp plan. **The floor is a MECHANICAL constant — sized to Obsidian Sync's delivery quantum (save-gated shipping plus network), not to typing psychology — and that distinction is what keeps it from aging the way the ≥2s-after-save mitigation did.** *The scoping that resolves the felt-latency objection:* the hold applies ONLY where no local editor has focus. Where this device holds the live composition surface, the cursor gate and the buffer-vs-disk dirty check are strictly better evidence and already ruled — the authoring device stamps seconds after the cursor leaves the line, unchanged; the ten seconds lands exclusively on devices nobody is typing at, whose imports are poll-paced anyway. *Starvation shapes, recorded honestly:* (i) a line some tool rewrites continuously never settles, and per ruling 7 it defers its whole note's OBSERVATION indefinitely — same acceptance as the cursor gate's residual, with the bound being "the line stops changing" rather than "the human moves the cursor"; visible in the console if it occurs. (ii) The tail NO finite floor closes: a mid-word pause that ships a fragment, followed by more than the floor of continuous typing (Obsidian defers saves during sustained typing), keeps a receiving device frozen past any T — true of the rejected 15-second timer too. The floor under that tail is the `^dg-`-anywhere containment, which this incident demonstrated working: the corrupted line was inert, visible, and non-compounding — a human fixed two lines and the system never made it worse. *Addendum (field-tested the same evening; ruled recorded-not-built-against): the tail includes REPLICA DIVERGENCE.* A mid-typing snapshot stranded by an immediate quit (Obsidian Sync's upload does NOT reliably flush before quit — a test-procedure assumption falsified in the field) leaves the fragment as the vault's ONLY reachable truth: the receiving devices' bytes are then not merely frozen but genuinely correct, so settling and stamping them is defensible-forever behavior no stamping rule on any device could improve — the authoring replica meanwhile holds its own finished, self-stamped line offline. The corruption enters on RECONNECT, through Obsidian Sync's character-level splice-merge of the two divergent replicas (`Test ^dg-9gbev5xzing again to see what's up ^dg-592baea0`, both tokens verified against deriveBlockId) — a merge outside every write path of ours, and one that mangles any line edited on both sides of an offline gap, tokens or no tokens. Why recorded rather than built against: the trigger requires quitting Obsidian within seconds of typing a new line (the field instance was a deliberately adversarial test procedure); unanimity even prevented a double stamp (both receiving devices mint the identical token, the second finds the line tagged); recovery was one hand-edit, after which the fragment task GC'd through note-scoped deletion on its own and the damaged title healed by ordinary retitle flow; and the only visible mitigation (never stamp a note's most-recently-modified line) is a proxy of the family this project has now retired three times.

The through-line: *user-authored content follows its editor; dayGLANCE's own records follow dayGLANCE; and "the vault edited it" is always established against a stored base observation, never assumed from mere difference.* Any change to these rules is an ownership decision and a hard stop, per the standing rule.

**Identity versus content (Phase 6, the untagged-rename fix).** Obsidian is authoritative for task CONTENT — but identity is a different question from content, and conflating them is what made untagged lines fragile. An untagged line's only identity is its own text (the content-derived hash id), so ANY inbound edit to it is structurally delete+create: the task fractures on the first rename, whoever made it. Stamping (`^dg-` block ids) is how dayGLANCE keeps track of a line whose content Obsidian owns — those aren't in tension; the stamp asserts nothing about the words on the line, only that they stay one task. The requirement stated plainly: **a task should survive any manipulation from either side — title changes, reschedules, attribute changes, user assignment, colors, completion — and stay one task.** Phase 2's opportunistic rule (stamp on the task's next *edit-triggered* write) left every not-yet-edited import in the fragile window; **STAMP ON SIGHT** closes it by assigning identity on FIRST IMPORT. This is deliberately a **named new write-trigger class — the identity-assignment write fired by import**: dayGLANCE writes to the vault as a consequence of merely reading it, a class stated in the open (its own trigger condition in the writeback, its own record here), never slipped into the change detection. It rides the ONE existing emit site (the writeback effect), so gate (a)'s commit-on-enqueue rule covers it with no new machinery, and it is double-gated: plugin mode only (`authoritative` — the direct writers arm launch-on-write at fire time, so a machine-initiated direct stamp could pop Obsidian open with no user action behind it; direct mode also already janitors untagged renames via the vault-wide detector; a direct-mode stamp-on-sight waits for a machine-write flag through the launch chokepoints — a named follow-up, not an omission), and on the same `blockIdWritesEnabled` release as every stamp — it is Phase 2's stamp with a widened trigger, not a second minting policy. Timing: the stamp fires on a writeback pass explicitly nudged after the importing cycle's merge lands (the sync-in-progress guard skips the effect run the merge itself triggers); the seconds-wide residual — a line renamed before its stamp lands — is caught by the note-scoped deletion inference below, and the plugin's apply keeps the operation idempotent. The composition also retro-cleans pre-existing orphans: stamping a surviving line rewrites its note, the observation comes back, and the note-scoped inference tombstones the fractured leftover. *(Amended by ruling 7 — normalize-then-observe: while paired, the PLUGIN stamps before reporting, so stamp-on-sight is now the BACKSTOP — kept deliberately for everything the plugin isn't positioned to see: plugin closed, mobile vault, and the direct-mode follow-up above.)*

**Availability note (Phase 6, from the gate (b) correction).** The ownership model has an implicit precondition that only became visible when a mode existed where it failed: **"the vault controls task existence" (ruling 4) holds only while something is actually detecting existence changes.** The rulings say who *wins*; they silently assume some machinery is *looking*. Phase 6's plugin mode stops a device's direct scans, and its first-draft transition handling (clear the detector baseline) would have left the expected end state — every vault-access device paired — with no deletion detector running anywhere, suspending ruling 4 fleet-wide without any rule having been "changed." The archive-and-reconcile amendment (Phase 6 build record, gate b) restores detection across the paired window. The durable lesson: any future mode that changes *which machinery observes the vault* must state explicitly which ownership rulings its observers keep enforceable, and a ruling with no enforcer is suspended in fact whatever this section says. That check belongs in the mode's design review, before the next mode arrives.

*Amended (Phase 6, the untagged-rename fix): the gap is now CLOSED AT THE NOTE GRAIN.* Observations can never establish scan completeness, but each one is the plugin's read of a WHOLE file — complete truth for the one note it covers. Note-scoped deletion inference (`utils/obsidianNoteScopedDeletions.js`) runs while paired: a task claiming to live in an observed note (`obsidianFileDate`, or the date baked into a legacy id) whose parse carries neither its id nor its legacy hint is tombstoned through the existing `deletedObsidianKeys` LWW channel — stamped at the observation's file mtime (never "now", mirroring the archive-reconcile's archive-time stamping, so an app edit newer than the note wins), and only after the WALL-CLOCK confirmation hold: ≥90s of continuous absence plus a subsequent complete fetch (the note-scoped analog of the detector's incomplete-scan conservatism; it exists for the cross-note move, whose two observations a fetch can split — and whose second half can lag by REPLICATION, not just emit order). *(Originally a one-cycle hold; converted after the 2026-08-31 SSE-speed war made "one cycle" mean ~2 seconds — see the cycles-versus-wall-clock lesson in ruling 7's correction record.)* *(Amended again by audit fix C1: the hold's continuity is now itself verified — the pending store records when reconcile last ran, a gap beyond the poll cadence (mode flip, app restart, Obsidian closed, re-pair) restarts every pending clock, and a successful direct scan clears the pending set outright, because "90 seconds of absence" is only evidence while something was watching for the id to reappear.)* **What remains open:** a note never observed while paired still reports nothing — deletion there waits for the next direct-mode scan (the archive-reconcile). *(Amended 2026-09-05, the deleted-daily-note gap: a daily note the plugin reported DELETED was parked in the inbound module's `unapplied` list, which nothing read, so deleting a whole daily note while paired deleted nothing in dayGLANCE — while a deleted scoped note had counted as complete knowledge since §6. Both now do: the inbound module returns `deletedDailyNotes` (stamped at the plugin's sighting, there being no mtime for a note that is gone), the inference judges the note's tasks by it under the same hold, and the note's own copy is tombstoned at once by date key. Pinned by scope scenario 4b.)* *(A second residual originally recorded here — a line removed and re-created verbatim staying suppressed until the tombstone GCs, because epoch-`lastModified` fresh imports made the channel's documented re-creation revival inert for tasks — was a latent direct-mode trait that note-scoped inference made common, and is now FIXED by ruling 6 above: revival stamping at the note's mtime.)* **Named assumption this leans on**, the same way the vault-wide detector always has: daily-note dates are single-sourced per account — every paired or scanning device sees the same daily notes (one vault, possibly replicated by Obsidian Sync). Already implied by the dailyNotes LWW merge; stated here because note-scoped inference would misfire against per-device vaults with divergent daily notes.

### 3.11 The vault-format core is a shared package: @glance-apps/obsidian-format

Extracted ahead of Phase 6 (which requires the plugin's intent-apply side to run the SAME line grammar dayGLANCE runs — a lookalike parser maintained separately is the #1146–48 identity divergence re-seeded, permanently, across two codebases).

**The boundary principle: the package is format, never policy. It should not know an ownership rule exists.** It holds line identity (block ids, deterministic derivation, legacy hashing), decorations (completion markers, Tasks metadata, creation frontmatter), line building/rewriting (prefixes, the section sort, `updateTaskLines`), note naming (filename patterns, portability validators), the parser, and the heartbeat shape. It must never hold: transports, sync/merge, or any what-wins-on-divergence rule (3.10). The one seam where format brushes policy — `updateTaskLines`' write-time title guard — reports through the `onTitleConflict` callback and the CALLER resolves; that discipline is commented at the callsite because it is the erosion point.

**Repo/package plan (decided after checking Obsidian's actual submission requirements):** the community directory requires `manifest.json`, `README`, and `LICENSE` at the ROOT of the submitted repository and processes the manifest at HEAD of the default branch — so the plugin MUST get its own repo at submission time, and needs none of that during Phases 6–7 dogfooding (manual/BRAT installs work from release assets regardless of layout). Therefore: the plugin stays a dayGLANCE subdirectory through Phases 6–7; the package lives at `packages/obsidian-format/` under its FINAL npm name from day one, consumed by both dayGLANCE and the plugin via `file:` links (the plugin bundles it into `main.js`, so its shipped artifact is layout-independent); at the extraction event — directory submission — the package is published to npm and the plugin's new repo flips one dependency line. **Import specifiers never change across that move; that property is the point.**

**Test custody:** frozen-behavior pins travel with the code (the deriveBlockId goldens, the marker/metadata/frontmatter grammars, parse identity, `updateTaskLines` rewrite mechanics); policy tests stay in dayGLANCE (title-conflict resolution, per-field adoption, containment, surfacing, the transport round trips — including the no-op-write suite, which tests the transport's skip).

### 3.12 Pairing is a vault dead-drop under a one-time code

The plugin obtains its GLANCEvault credentials through the vault itself: dayGLANCE (on a device with direct vault access) seals `{vaultUrl, accountId, deviceToken, subkeyB64, pairingSalt, generation, createdAt}` into `.dayglance/pairing`, encrypted under a key derived (PBKDF2, same iteration count as the passphrase derivation) from a one-time code it displays; the user types the code into the plugin's pairing modal; the plugin opens the offer, verifies the token against GLANCEvault with one authenticated call, stores the credentials in `data.json`, and deletes the file. Cancel overwrites the offer with `{}`; offers expire after 10 minutes; a wrong code and a tampered offer are indistinguishable (both are a GCM tag failure).

**Rationale.** The vault is the one channel both sides already share on every platform, so pairing needs no server-side pairing endpoint (a surface that was considered and declined) and no copy-pasting of raw credentials. The steps a user takes are: click Start pairing, type one code — the token field is PREFILLED with the device's own GLANCEvault token, because on a shared-token server (the mode dayGLANCE uses; per-account enrollment exists in GLANCEvault but dayGLANCE doesn't use it) the bridge's token IS that token, and "mint a token for the bridge" was a step that didn't exist. The field stays editable for a separately-enrolled credential. Shared-mode consequence, recorded: the bridge's transport token is not individually revocable — revoking it means rotating the shared token on every device — while re-pairing still rotates the encryption subkey regardless.

**The code is 13 base32 characters (~65 bits) unconditionally — no same-device short-code path.** A third-party file syncer (iCloud Drive, Syncthing) can carry the offer file off-machine mid-pairing, so the offer must survive *offline* brute force for its whole lifetime; a convenience short code would quietly downgrade exactly the users who don't know their vault folder is synced.

**The per-pairing salt is what makes revocation real.** The bridge subkey is HKDF-derived from the root sync key with a RANDOM salt minted per pairing (info string `dayglance:bridge:v1`, namespaced apart from the sync engine's per-entity derivations). Revoke-and-re-pair therefore rotates the subkey, not just the transport token — a fixed derivation would leave a leaked `data.json` able to decrypt captured stream ciphertext forever. The salt doubles as the pairing `generation`: a vault copy whose synced `data.json` carries a different generation than a newly opened offer knows the offer supersedes it.

**Initiation is desktop/FSA-only, deliberately.** The dead-drop is a file, so the *offering* side needs direct vault access plus the root key — any normally-configured desktop or Chromium-FSA device qualifies. The native (Android/iOS) transports have read halves only and gained no write half for this; the platforms that lack direct access are the ones the *plugin* serves, and the plugin side of pairing (the modal) runs wherever Obsidian runs, mobile included.

**Amended 2026-09-29, the pairing split (plugin 0.9.2).** A re-pair from a newly added Mac rotated the bridge key; two other desktop copies kept the previous data.json in memory for two days (the plugin read its pairing only at load, and Obsidian Sync had delivered the new file underneath them), and the drain's rule for an intent it could not decrypt was "sealed under a rotated-away generation: consume and delete". Whichever stale copy held the applier lease deleted two days of the fleet's writes (placements, retitles, note writes, completions) with no console line, while the observation stream kept flowing and every status panel read "active". The record's writes were recoverable from the app's own state and the sent-notes journal; the vault's were rebuilt by the re-append rule (§4.3, PR #1681) against a marker written by hand. Four rules now stand, each pinned by `scope.scenarios.test.ts` 25 and 26:

1. **A copy never deletes an intent it cannot read.** An unreadable row is held below the cursor floor like a deferred apply, counted, and said once per count; it applies when a copy holding its pairing drains. The one exit is age: a row unreadable for seven days is dropped with a console line, so a truly revoked pairing's rows do not pin the cursor forever.
2. **A copy that is behind stands down.** Before asserting its own `meta:pairing` row, a copy reads the vault's. A different generation paired later than its own makes the copy stale: it never claims the applier lease, applies nothing, reports nothing (its reports would be sealed under a key dayGLANCE no longer derives; the pending paths resume when the current pairing arrives), says so once in the console and in its settings tab, and carries `generation` and `pairingStale` in its heartbeat. The old unconditional re-assert would have overwritten the vault's row with the stale generation and pulled every dayGLANCE device back onto the dead key. A copy whose own pairing is the newer one asserts as before. A re-listed `meta:pairing` row (a re-pair elsewhere) updates the verdict within a drain.
3. **The envelope names its generation.** `sealBridgeEnvelope` carries the pairing generation in the clear beside the ciphertext (it is the salt the plaintext meta row already publishes). A reader that cannot open a row can tell "sealed under a pairing I do not hold" from "corrupt", and the held count names the pairing it needs. Additive: untagged envelopes read as before.
4. **The pairing is reloaded when Obsidian Sync changes data.json** under a running copy (`onExternalSettingsChange`, Obsidian 1.5.7 and later; older builds pick the file up at the next load, as before). A changed generation resets the stream state exactly as entering the code does.

On the dayGLANCE side, `bridgeStatus.js` gains a fourth state, `stalePairing` (the plugin's verdict, or a heartbeat generation that differs from the meta row this device seals under), rendered red in both bridge panels and said once as a sync error; the sync cycle refreshes the meta row past its cache when the local heartbeat's generation differs from it, so a re-pair done on this copy is sealed under within a cycle rather than five minutes. The pairing-code hint now says the code goes into one copy and settings sync carries it to the rest.

*Residual, named:* a dayGLANCE device whose local plugin copy is also stale seals under the superseded generation for up to the five-minute meta cache after a re-pair elsewhere; those intents are readable only by stale copies, which stand down, so they are held until the week's age-out. Closing it would need either a per-generation applier lease or the app re-sealing acknowledged intents on a generation change; both were considered and deferred as disproportionate to a five-minute window that is now visible (the held count) rather than silent.

*The fleet-wide half (the second PR, same day).* Rule 2 says so on the stale copy's device, which by construction is the machine the user is not sitting at (the incident's writer was the current laptop; the stale copies were the desktops it does not use). Two additions reach every app instance:

5. **Every plugin copy publishes a status row.** A plaintext row per copy, `meta:copy:<deviceId>` (`bridgeStream.js`, `BRIDGE_COPY_PREFIX`): device id, a name (the hostname where Obsidian runs on Electron, else the platform), platform, plugin version, the pairing generation and date it holds, its stale verdict, the count of intents it is holding, and a timestamp. Written on the first drain of a generation and whenever its content changes, renewed hourly, deleted on unpair; readers age out a row not renewed for a week. Every dayGLANCE device remembers the rows as they pass in its observation fetch (`obsidianBridgeInbound.js`, `dayglance-bridge-copies`), and `utils/bridgeFleet.js` turns them into the list both bridge panels show under "Copies of this vault": current or behind since a date, with the held count. A copy is behind by its own verdict or by a generation that differs from the meta row this device seals under.
6. **The delivery check** (`utils/bridgeDelivery.js`, wired in `obsidianBridgeStream.js`): the stream module remembers the intent ids this device sent for six hours; every ten minutes, when some id has waited longer than ten minutes, the cycle probes the oldest few by id and reads the applier lease. A row still present while the lease is live means some copy is applying and not applying this device's changes, whatever the cause, and the device says so. No live lease is the neutral waiting state (no Obsidian open anywhere), never an alarm. At most one lease read and five row reads per ten minutes, only while an old unconsumed id exists.

Both feed **the bridge alarms** in `useObsidianSync.js`: the stale-pairing verdict for this device's own copy, the fleet's behind set, and the delivery verdict, computed during the cycle and said together at its end, once per change of the set as a sync error, after which the cycle ends idle rather than "Synced" while any holds; the settings panels stay red on every device. Pinned by `scope.scenarios.test.ts` 27 (the row, the held count, the alarm on another device, the clear) and 28 (the probe, the lease, the clear).

*Considered and rejected:* refusing to enqueue on the dayGLANCE side while the local copy is stale. Another copy of the vault applies the stream, and the outbox is durable precisely so a device can wait; refusing would strand notes in the record for a condition another copy resolves. The device says so instead.

---

## 4. Obsidian community directory constraints

Relevant from Phase 5 onward. Current as of the May 2026 policy overhaul.

- **Review is automated and fast.** Submission runs through a developer dashboard, results typically within minutes, searchable in-app within 24 hours. This is nothing like App Store review timelines.
- **Every version is scanned,** not just the first. A release that fails is removed from search within 24 hours. Wire the official eslint plugin and the dashboard preview scan into CI before the first submission.
- **Labeling.** Plugins must be labeled Free, Optional payments, or Paid. A plugin connecting to a paid service or API must be labeled Optional payments even if the service has a free tier. The dayGLANCE bridge will carry this label once it talks to GLANCEvault.
- **New closed-source plugins are not accepted.** The bridge source will be public.
- **Ads.** Prohibited outside the plugin's own interface. Static ads inside it are permitted if disclosed in the README. An upgrade prompt in the plugin settings tab is acceptable; writing promotional content into the user's vault is not.
- **Maintenance.** Developers agree to continue maintaining their projects. Plugins that stop working with newer Obsidian versions are eventually removed.

---

## 5. Mobile plugin runtime constraints

Relevant to Phases 6 and 7.

- **No keychain.** Plugin settings live in `data.json` inside the vault. This is why 3.4 exists.
- **Background execution is limited.** An SSE connection will not survive backgrounding on iOS.
- **Consequence.** Phase 7 live sync is effectively desktop-only. Mobile gets drain-on-open. Design for this rather than discovering it in testing.

---

## 6. Phases

Phases 0 through 5 are complete. Phases 2 through 4 are independent of the plugin and deliver value on their own.

### Phase 0. Platform truth and write safety foundations — COMPLETE

Delivered by PRs #1356 and #1357. See section 2.4.

---

### Phase 1. Launch-on-write — COMPLETE

Delivered by PRs #1435, #1444, #1445, and #1446; shipped with 4.7.0. See section 2.4. The scope and notes below are the as-built record.

**Goal.** When dayGLANCE writes to a vault while Obsidian is closed, launch Obsidian so Obsidian Sync pushes the change.

**Key insight.** No "sync now" command is needed. Obsidian Sync connects and reconciles as soon as the vault opens, so launching the app is the entire mechanism.

**Scope.**

- Fire `obsidian://open` after a debounced quiet window following vault writes. The URI form differs by platform:
  - **Desktop.** `?path=<absolute path>`. The `path` parameter overrides both `vault` and `file`, so no vault-name configuration is required. The absolute path is resolved in the Electron main process by `resolveInVault` and never reaches the renderer.
  - **Android.** `?vault=<name>&file=<relpath>`. Under SAF there is no absolute filesystem path — the bridge holds a content-tree URI — so `path=` cannot work. The vault name is derived programmatically from the tree URI, exactly as the existing `ObsidianBridge.openNote` does, so the outcome of no user-facing vault-name configuration still holds.
- **Debounce: 8 seconds, trailing edge, reset on every write — desktop only.** Any value in the 5-10 range is defensible. 8 is chosen because a leisurely triage session can have 5-plus second gaps between actions, which a 5-second window would split into multiple launches, while past 8 seconds nothing further coalesces in practice and the only effect is added latency. The cost asymmetry favors the upper-middle: an extra launch is nearly free (it focuses or no-ops), while added delay is invisible because the user is not waiting on it.
- **Android has no timer: writes arm the launcher, leaving the app delivers it.** Two forcing reasons, recorded so this is not relitigated. UX: an intent fired while the user is inside dayGLANCE brings Obsidian to the foreground and interrupts their flow — there is no Android equivalent of macOS's background `activate: false`. Correctness: since Android 10 the OS blocks activity starts from apps no longer in the foreground (the background-activity-launch restriction), so a timer expiring after the user left would be silently discarded — a timer-based Android launch only works when it interrupts, and fails exactly when the user edits and puts the phone away. The exit is the debounce: one delivery per session-with-writes, for the last-written note. Screen-off and incoming calls deliberately do not deliver (`onUserLeaveHint` excludes them); the armed state survives until a real exit and dies with the process.
- **Android delivery is split by exit path, and this too is platform-forced.** A back-button/gesture exit direct-launches: the app is the foreground actor performing a legitimate app switch, so the start is permitted. A Home or Recents press is different — it triggers the platform's `stopAppSwitches` suppression (built precisely so apps cannot hijack the Home button), and the deferred start is then dropped by the background-activity-launch check; verified on hardware, the `startActivity` is silently discarded. Automation apps clear this with the "Display over other apps" permission, which is too heavy an ask for this feature. The sanctioned channel is a quiet tap-to-open notification (LOW importance, constant id so re-posts update rather than stack, 15-minute timeout, retired on app resume and on a confirmed back-exit launch). Its tap `PendingIntent` targets Obsidian directly — Android 12+ forbids notification trampolines — so the tap cannot be observed, and the armed state is therefore only peeked, never consumed, by the notification path: an ignored notification does not lose the wake, and a later back-exit still direct-launches. **The offer is resolved on app resume**, which closes the one remaining gap: a tapped offer would otherwise leave the arm set and make the next back-exit open Obsidian redundantly. The tap is unobservable but its effect on the notification is not — gone from the shade means tapped, swiped, or timed out, all of which spend the offer, so the arm is consumed; still showing means merely ignored, so the arm survives and only the notification is retired. Because a back-exit is unreachable without first returning to the app, resolving on resume closes this completely rather than probabilistically. A resume is gated on an offer actually having been posted, so screen-off/screen-on — which fires `onStart` without any notification — cannot discard a valid arm, and the check degrades conservatively (treat as still showing, keep the arm) if the platform query fails.
- **Settings toggle must be device-local, not part of `obsidianConfig`.** `obsidianConfig` participates in cloud sync, and between non-native devices the incoming config wholesale replaces the local one. A `launchOnWrite` field inside it would leak from a Mac to a Windows machine and defeat the per-platform defaults. Use a device-local key (for example `day-planner-obsidian-launch-on-write`), which the `day-planner-` prefix rule captures in local device backups while excluding it from the cloud payload — the same posture as `darkMode` and `reminderSettings`. Store as tri-state, where unset means platform default, so changing a default stays a one-line edit.
- **Suppression when Obsidian is already running is deferred to Phase 5.** It depends on the heartbeat. Firing while Obsidian is open is harmless: on macOS `activate: false` makes it a no-op, and elsewhere it focuses the window.
- **Browser and PWA are out of scope,** and not merely by choice. A `window.open` fired from a debounce timer has no user gesture attached and is popup-blocked.

**Per-platform.**

| Platform | Mechanism | Default |
|---|---|---|
| macOS, all Electron builds | `shell.openExternal(uri, { activate: false })` from the **main process**, alongside the existing `obsidian:*` handlers | On |
| Windows Electron | `shell.openExternal`. Obsidian takes focus; no background equivalent | Off |
| Linux Electron | `shell.openExternal`. Handler registration is unreliable, especially for AppImage installs | Off, fail silently |
| Android | Armed by vault writes, delivered on app exit, split by exit path: **back-button/gesture exit direct-launches** (`ACTION_VIEW` via the existing `ObsidianBridge.openNote` path, from the back callback), while **Home/Recents exits post a tap-to-open notification** instead — a direct start there is impossible (see notes). **Not Capacitor** — `dayglance-android` is a native Kotlin WebView app with `@JavascriptInterface` bridges. No Tasker needed | Off |
| iOS | Not applicable until Phase 6 | n/a |
| Browser / PWA | None. Popup-blocked without a user gesture | n/a |

**Notes.**

- `activate: false` is macOS-only and works under the App Store sandbox, since it goes through LaunchServices rather than spawning a process. There was a historical period where it misbehaved when called from a renderer but worked correctly from the main process; the vault code is already main-process. Verify once on a real MAS build.
- Linux deep-link delivery and Linux vault access are independent capabilities and must not be gated on each other. Vault access works; URI handler registration may not.
- Optional polish: Advanced URI's `openmode=silent` avoids opening a tab. Detect its presence by checking `<vault>/.obsidian/plugins/obsidian-advanced-uri/` and the enabled list in `community-plugins.json`, and fall back to the base scheme when absent. A dependency to detect, never to require.
- **Write chokepoint: one per platform, on the native side of each bridge.** There is no single cross-platform chokepoint, and creating one in the renderer would be worse. On desktop, every write path funnels through `obsidian:write-file` in `electron/obsidian.ts`, which already holds the resolved absolute path and knows whether the write succeeded. On Android, the analog is `ObsidianRepository.writeText`, which `writeDailyNote` and `writeNote` share. A renderer-side debounce would require extracting a shared write helper across four inline `createWritable` sites plus the native wrappers, add a launch IPC back to main, and still not have the absolute path. Two small debounce policies, each at a real funnel with its own tests, is the smaller honest shape.
- **IPC surface is one channel:** `obsidian:set-launch-on-write` (renderer to main, boolean), pushed at startup and on toggle change. There is no renderer-invocable launch channel — main initiates the launch itself from the write handler, so the renderer never controls a URI. This preserves the security posture of the existing `obsidian:open-note` handler, where `setWindowOpenHandler` permits only http and https.
- **Lifecycle edges (covered, with tests):** a pending launch is cleared on toggle-off, on `obsidian:disconnect`, and on `obsidian:pick`, while the enabled flag survives a vault swap — so a launch never fires against a vault the user just swapped away from, and a write into the new vault schedules normally. On desktop app quit, a pending launch inside the quiet window fires immediately via a `will-quit` flush (fire-and-forget, so quit is never delayed); on Android the armed state dies with the process — the accepted-miss equivalent, since there is no exit hook left to fire from.

**Non-goals.** This does not solve propagation to other devices. It fixes the push side only. The pull side is Phases 5 through 7.

**Exit criteria (met).** Writing to a vault with Obsidian closed results in the change appearing on a second device without manual intervention on the originating machine — immediately on desktop and Android back-exits; after one notification tap on Android Home/Recents exits, where the platform forbids anything more automatic.

---

### Phase 2. Block-ID identity — COMPLETE

**Goal.** Give every dayGLANCE-managed task a stable identity in the vault that survives edits, reordering, and reformatting.

**Status.** Complete. Part A delivered by PR #1439; shipped in TWO releases per the staged-rollout rule (3.9): the **read release** (PR #1456) carried the full Part A read path — token recognition, `obsidian-dg-` adoption, the legacy bridge, first-occurrence-wins — with emission gated OFF; the **write release** flipped `OBSIDIAN_BLOCK_ID_WRITES` to `true` in `src/utils/obsidianWritePolicy.js`, backed not by an unenforceable propagation guarantee but by ghost-row containment (PR #1457) as the safety net for straggler clients, per the amended 3.9. Tokens already present in lines are preserved, never stripped. Phase 3 depends on this phase and is now unblocked. The scope below records the split and the semantics decided during implementation.

**Rationale.** Task identity is currently implicit, positional or text-matched. Every bug class fought in GLANCEvault (resurrection, phantom deletes, duplication) has a latent analog here and will surface as write surface grows. This is the highest-value single change in the plan.

**Scope — Part A (the whole deliverable).**

- Assign `^dg-<id>` block references on write: `- [ ] Review proposal ^dg-a1b2c3d4`. Format: 8 chars of lowercase base36, generated at write time, persisted on the task as `obsidianBlockId`, and embedded in the line itself — the vault carries the identity, so every device derives the same task id from the same line.
- **Ids are DERIVED, not random** (amended post-ship — the echo-stamp decision). The token is a pure function of the line's stable identity: 8 base36 chars of a frozen hash over (daily-note date, raw title as written) — the same inputs the legacy content id hashes, NFC-normalized and trimmed, computed only in the shared JS mint path (`deriveBlockId` in `src/obsidian.js`; the native layers never mint). **Why:** with random minting, an edit that reaches the fleet under the legacy id (it originated on a device without vault access, or a write failed before its rename committed) made every vault-capable device mint its own token for the same line — an N-way identity race that converged only through retirement records, detector reaping, and Obsidian Sync settling the file, with one no-heal corner: a mint whose device closed before ever scanning it lingered as a permanent duplicate row that ghost containment cannot catch (it is a well-formed tagged row). Derivation makes the race **semantically empty**: every device mints the same token, so an N-way mint is N devices writing an identical line — nothing to reconcile, nothing to reap, no coordination, no provenance tracking. **One logical edit produces one token by unanimity rather than election.** The alternatives — read-before-mint (already implicit in the tagged-line skip + write-success gating, and a no-op against the real timing) and origin-based mint suppression (real provenance machinery for a partial fix, with a trap variant that starves the vault of cloud edits) — are recorded in the decision discussion so they are not rediscovered. Derivation runs once, at mint time; the embedded token owns identity thereafter, exactly as before — this is not a return to content-derived identity. Existing randomly-minted tokens are untouched, the on-disk token shape is unchanged (no 3.9 read-release window), and the algorithm is frozen with golden-value tests: tokens derived by different app versions must agree forever.
- Match on read by ID first, falling back to existing text matching when a line carries no ID. The app-level id for a tagged line is the content-independent `obsidian-dg-<id>`; content-derived ids diverge across devices whenever two devices first import before/after an edit, so deriving from the block id is what makes cross-device matching converge. A one-time legacy-id bridge carries app-only fields across the switch.
- Migrate opportunistically: a task acquires an ID the first time a WRITE rewrites its line, committed to app state only when the write reports success. No flag day.
- IDs are assigned at write time in dayGLANCE and persisted, not derived at read time.

**Part B — deliberately not shipped.** A proactive sweep stamping IDs onto every existing line is a mass rewrite of the user's files; a bug in emission would corrupt everything at once, where Part A bounds any bug to one task. Part A converges on its own as tasks get edited, and untagged tasks keep working through the fallback indefinitely — there is no correctness cliff forcing a sweep.

**Decided semantics** (details and rationale in PR #1439):

- Duplicate `^dg-` ids (a line copy-pasted in Obsidian): first occurrence wins, vault-wide; later occurrences parse as untagged tasks.
- A tagged line retitled in Obsidian keeps its task, and the vault title wins when the line's raw title differs from what dayGLANCE last wrote; an unchanged line still preserves DG-side renames.
- A line ending in the user's own block ref (`^quote1`) is never stamped — Obsidian allows one block reference per line — but a line already carrying our id keeps it unconditionally.
- `obsidian-dg-` keys carry no date, and the deletion detector conservatively never tombstones undatable keys; a persisted sidecar (`day-planner-obsidian-last-scanned-dates`) supplies each key's last-seen daily-note date so deletion propagation stays alive for tagged tasks.

**Why block references specifically.** Native Obsidian syntax, invisible in reading view, survives edits and reordering, and linkable from anywhere in the vault.

**Note.** `^` is in the portability validator's rejected set for filenames. That is unrelated and correct; block IDs live in file content, not filenames.

**Exit criteria.** A task edited in Obsidian (retitled, moved between sections, reordered) is matched correctly on the next sync without duplication.

---

### Phase 3. Write-safety hardening — COMPLETE

**Goal.** Make vault writes safe against concurrent edits and partial failures before expanding what gets written.

**Dependencies.** Phase 2.

**Scope.**

- Content-hash change detection, so a sync cycle with no delta writes nothing. *(Delivered: a no-delta scan cycle was measured to already write nothing by construction; the remaining redundancy — the cross-device echo write — is closed by a byte-identity skip in both task write paths: when the would-be output equals what was just read, the disk write is skipped while the confirmed-write semantics are kept. The first echo after an Obsidian-side edit still writes, deliberately — the section sort normalizes the file once and steady-state echoes then skip; avoiding that first write would mean loosening byte-equality into semantic equality, i.e. changing what gets written, which this deliberately is not.)*
- Modified-since-last-read guard before overwrite, so an edit made in Obsidian between sync cycles is not clobbered. *(Investigated and DECLINED — recorded so it is not rediscovered as an open item. The pre-write read IS this guard, at the only granularity that matters and at the latest possible moment: every write path reads the file immediately before rewriting it, so "modified since last read" can only mean modified inside the read→write gap itself — single-digit milliseconds on desktop, ~10–50 ms through Android's SAF hops. The one surviving scenario needs Obsidian flushing a save into that gap ON THE SAME MACHINE (different machines write different vault copies), and even then Obsidian's editor re-saves its own buffer moments later and wins the file regardless, while the app-side state heals through the scan's completed-OR merge and the next writeback — permanent loss additionally requires Obsidian to quit before its next save. No transport offers compare-and-swap or locking, so the buildable minimum (a second read just before the write) closes only the compute microseconds of the window and buys effectively nothing; per-file mtime/hash state buys less (it was designed for write paths that don't read first, and all of ours provably do). The title dimension of the same race is separately closed by the write-time title guard below. WATCH SYMPTOM that would reopen this decision: text typed in Obsidian vanishing from a daily note whose task line just changed state on the same machine — seen more than once, it means the window is wider than analyzed, and the likely real culprit is a STALE READ BASIS (a transport serving cached reads), which wants a read-freshness fix on that transport, not this guard. Obsidian conflict banners or Sync conflicted copies clustering around dayGLANCE write times would point the same way.)*
- Verify write atomicity per transport. FSA's `createWritable()` provides atomicity by default via a swap file and rename. The Electron main-process path and the Android SAF path need explicit verification. *(Delivered: Electron temp+fsync+rename; Android temp/delete/rename with deterministic recovery; iOS was atomic all along; the write/read failure contracts and their surfacing shipped alongside.)*

**The two-sided retitle policy** (decided; `src/utils/obsidianTitleConflict.js`; ownership ruling 1 — see 3.10). A tagged task retitled in dayGLANCE **and** in Obsidian between syncs is detected by a three-string comparison — base = `obsidianRawTitle` (the vault line at our last successful observation, honest since the write-success contract), theirs = the parsed line now, ours = the app title stripped of the display tag; a conflict is both sides off the base, to different texts. Resolution: **the vault wins the title; the dayGLANCE rename is preserved as a durable record appended to `task.notes`** (idempotently — the record text is deterministic, so N devices' scans collapse to one line), plus a fire-and-forget neutral toast. A **write-time guard** funnels the write-first interleaving into the same single policy point: `updateTaskLines` compares the matched line's current bare title against the base and, on divergence, writes the state change while keeping the *line's* title (a state write must never revert an Obsidian retitle — that clobber destroyed its own evidence); if a retitle was also in flight it signals the conflict and the writeback skips the `titleUpdate` commit, so the base stays truthful and the next scan (≤5 min) resolves it — a delay, never a loss. The notes field is app-only and outside the writeback's change detection, so preservation can never itself trigger a vault write.

**The guard also protects one-sided vault retitles** — a behavior in its own right, not just a conflict funnel. Before the policy, *any* state write onto a tagged line rebuilt it from app state: completing a task in dayGLANCE within the scan gap after retitling its line in Obsidian silently reverted the retitle — a one-sided clobber needing no dayGLANCE rename at all, and the more common interleaving. Under the guard, a plain state write (completion, reschedule, time change) onto a line whose title has moved off the base keeps the **line's own title**, writes only the state, and stays silent — no conflict signal, no notes record, nothing two-sided happened; the next scan adopts the vault title through the ordinary one-sided `vaultTitleWins` path. This follows directly from the mismatch rule ("on divergence, keep the line's title") and is pinned by its own tests: the pre-policy test that asserted the clobber (`obsidian.blockIds.test.js`, "matches by id even when the title was edited in Obsidian") now asserts the line's title survives, with a comment recording the flip.

**Why this shape (recorded so it is not relitigated).** A conflict is a one-shot event, not a persisting condition — nothing broke, nothing retries, no recovery to await — so the failure-surfacing latch is the wrong channel: latched, a notice either evaporates before the user looks or squats on the error state blocking real failures, and it should not be red at all. The durable record belongs on the task, where the user will be looking when they notice the title is not what they typed. Rejected alternatives: **vault-wins-made-visible alone** (its honest version still wants somewhere durable for the old title, at which point it is this policy); **dayGLANCE wins** (reverts the user's edit in their own vault — hostile); **timestamp LWW** (built on sand: there is no per-line vault edit time, **file mtime on a synced vault reflects Obsidian Sync delivery, not edit time**, and clock skew applies — it would resolve confidently and sometimes wrongly, which is worse than not resolving); **conflict UI** (wrong cost/benefit for an event this rare). Untagged lines need no policy: they match by title equality, so a diverged untagged line simply re-imports under a new identity — the pre-existing benign behavior.

**Exit criteria (met).** An edit made in Obsidian while dayGLANCE is running is never silently lost: atomicity per transport, the write and read failure contracts with surfacing, the two-sided retitle policy with its write-time guard, and the no-op write skip together close every identified loss channel; the declined guard's residual window is the same-machine sub-10 ms whole-file race documented above, dominated by Obsidian's own last write and self-healing in the app. Phase 4 is unblocked.

---

### Phase 4. Format expansion

**Goal.** Speak the formats Obsidian power users already use, so dayGLANCE content is queryable with their existing tooling.

**Dependencies.** Phases 2 and 3.

**Scope.**

- Tasks plugin emoji metadata: due, scheduled, priority, recurrence.
- Dataview inline fields.
- Tags.
- Frontmatter on generated notes, so they are queryable from Dataview and Bases.

**Rationale.** This is the cheapest real user-facing win in the plan and the thing that makes a directory listing compelling to someone already living in their vault.

**Plan of record (decided after the Phase 4 investigation) — three steps:**

1. **Frontmatter — read-safe + write, shipped first and alone.** Minimal block (`created`, `source: dayGLANCE`) on notes dayGLANCE CREATES only (wiki-note creation; desktop daily-note instantiation from a template without its own frontmatter); never added to a note dayGLANCE didn't create; the never-emit-a-task-shaped-line-inside-YAML rule and the v4.7.0 safety premises (parser skips non-task lines, section sort is bounded, daily-note editor round-trips opaquely) are pinned as tests. No frontmatter READ support — dayGLANCE has no note-querying features, so read support means "don't corrupt it," which the pinned premises already guarantee; specifically not frontmatter `tags:`, which would drag per-note tag modeling into a filter that works on title tags.
2. **Tasks-emoji + Dataview-inline READ — COMPLETE (as-built record).** One trailing-metadata extraction over both serializations (`utils/obsidianTasksMetadata.js` — the Tasks plugin itself has a dataview-format mode, so reading only emoji misses half its users), under the IDENTITY-FROZEN design: `obsidianRawTitle` keeps the full line text on EVERY line, tagged or untagged — extraction is non-destructive, which is why it safely applies universally, unlike #1470's completion-marker strip (dayGLANCE's own regenerated decoration, tagged-lines-only). Only the display title is stripped. Mapping as confirmed: due→deadline (📅-only lines stay inbox), scheduled→the timeline (date-only → all-day; a line's own time prefix supplies the time; an explicit inline date prefix WINS over ⏳ — it is dayGLANCE's own reschedule channel), priority→0–3 with the recorded collapse ({highest,high}→3, medium→2, {low,lowest}→1 — display-side and reversible, the vault text is frozen and never written back), ✅→completedAt stays #1470's channel (a non-trailing ✅ or [completion:: …] is display-stripped, never mapped — no second vault-derived completion channel). 🛫 and unknown Dataview keys: preserved as text, mapped to nothing. 🔁 recognized, NOT mapped — no write-behavior change, no decline, no warning (decided) — but BADGED on the task card, so "completing here won't create the next instance" is a visible property instead of a silent surprise. Vault-side edits after import adopt at FIELD grain per ownership ruling 2 (see 3.10). The retitle-metadata-carry wrinkle was real and is built: a DG rename re-attaches the line's verbatim metadata segment (`reattachTasksMetadata` — the same helper the title-conflict resolver's comparison uses, so comparison space and written bytes cannot diverge), a deliberate write-path change inside read support. Two shipped-code hazards were closed with pinned tests: the comparison-space split (display `ours` vs full-line `base` would have made every metadata-carrying task read as permanently renamed — conflict-note spam on every vault edit) and the display-derivation bridge (unrenamed old-style titles shed their in-title metadata on the next scan; genuine renames untouched).
3. **Emoji/Dataview WRITE — deferred indefinitely, for SEMANTICS, not rollout risk.** The investigation predicted rollout risk here and was wrong: containment turned out to be inherited via the `^dg-` token (see 3.9's standing consequence), so writing these formats is rollout-SAFE. What defers it is Tasks' completion model — emitting ✅ done-dates and honoring 🔁 next-instance creation is a semantics rabbit hole with thin value. Phase 4's write surface is frontmatter only, revisitable if the plugin phases create a reason. *(Partially superseded, deliberately: the completion-timestamps feature below emits exactly the ✅ done-date — scoped so the semantics rabbit hole stays closed: pure decoration regenerated from app state, no Tasks lifecycle behavior, no 🔁 involvement. The rest of the emoji/Dataview write surface stays deferred as stated.)*

Tags need no step: dayGLANCE's tag model is "hashtags are title text" — vault tags round-trip verbatim, hash identically on every version, and feed the tag filter; the nested-tag truncation in `extractTags` was fixed as a drive-by.

**Rollout.** Subject to the staged-rollout rule as amended (3.9), format by format: a release that parses Tasks emoji / Dataview fields / frontmatter without emitting them, then the emitting release — with read-first understood as an exposure-narrowing discipline, not a gate. This surface is strictly larger than block ids — an emoji date or an inline field misread as title text corrupts identity hashing exactly the way a `^dg-` token did — so **each format gets the 3.9 containment question asked before its emitting release ships**: is an old parser's misread of THIS format self-identifying, and if so, where is the containment built (all sync ingresses plus boot)? A format whose misread is not self-identifying needs a redesign or an explicit accepted-risk record before it emits.

---

### Completion timestamps in the vault — feature record (its own item, not a Phase 4 step)

**Goal.** When dayGLANCE completes a task, the completion date reaches the vault line, in whichever format fits the vault — so completions are queryable with the tooling the user already runs.

**What it required first (the buried lede, approved deliberately).** dayGLANCE did not record completion times for scheduled tasks — nearly every vault task. The scheduled completion branch deliberately set no `completedAt` for years, and that absence was pinned by name in `taskMutations.pinning.test.js`. This feature is therefore "start knowing it, then write it," not "write what we know": **both completion branches now stamp `completedAt`, as a full ISO datetime with the local UTC offset** (`completionTimestamp()` in `utils/taskUtils.js` — local-offset so `slice(0, 10)` of the stored string is the user's local date at the moment of completion; an evening completion in the Americas must not read as tomorrow). The two pinning tests flipped from asserts-absent to asserts-present — the visible mark of the contract change. Historical date-only values are left as they are and emit honestly as dates; no fabricated midnight times.

**Format selection — vault-level, at write time only.**

- Tasks plugin enabled → `✅ YYYY-MM-DD` (date only, the plugin's own convention).
- Otherwise → `[completed:: <stored value>]`, a Dataview inline field (date or datetime, whatever `completedAt` holds).
- Detection reads `.obsidian/community-plugins.json` (a flat array of enabled plugin ids; the Tasks plugin is `obsidian-tasks-plugin`), per transport: FSA and the Electron shim reach the dotfile directly; Android and iOS gained a `getCommunityPlugins` bridge method under the shared read contract (`""` = determinately absent, null = read failed). **Failure default: not-Tasks → the Dataview field** — the safe direction twice over (a vault with no community plugins legitimately has no such file, and a wrong guess is cosmetic: Tasks ignores unknown inline fields, Dataview still indexes). An undetermined answer (old native shell, failed read — including the legacy iOS shell's `"null"`-string echo, the string-transport trap again) keeps the last persisted answer instead of flapping the format. Detection refreshes once per sync cycle and never blocks or fails a write.
- **Deliberately dynamic and churn-free.** The format is chosen at write time; nothing ever rewrites historical lines for a detection change. A line adopts the current format the next time its task changes anyway; the no-op write skip guarantees a detection flip alone rewrites nothing; a mixed-format vault converges per-touch and is stable, because **both formats are always recognized at parse regardless of current detection** — otherwise toggling the plugin would turn old markers into title text and manufacture divergence.

**Identity scoping — the slice of the Step 2 identity-freeze design that had to land here.** The marker is split off at parse on `^dg-`-tagged lines only, absorbed into `completedAt` when the line is checked. Untagged lines stay byte-frozen: a hand-written `✅ …` there remains title text and part of the legacy content-derived identity, exactly as before. Every line dayGLANCE writes a marker to is tagged (writes stamp), so the strip covers exactly the lines that need it. On the write side the marker is a **regenerated suffix** — like the `^dg-` token, never part of the stored title — sitting between the title and the token (`- [x] Title ✅ 2026-08-28 ^dg-abc12345`; the token stays absolute end, matching both Tasks' conventions and the parse order). Regeneration is byte-deterministic from the stored `completedAt` string, never recomputed from "now" or a local timezone at emit — so N devices regenerating the same state emit identical bytes and the no-op skip holds. Re-completion **replaces** and uncompletion **removes** with no dedicated machinery, because there is nothing to append to. `updateTaskLines` splits the marker off before every title comparison, so the write-time retitle guard operates on clean titles and completing a marker-bearing line never reads as a vault retitle. A hand-written marker on an untagged line being stamped for the first time normalizes out in the same write (one-time); a line that cannot be stamped (foreign trailing block ref) is left byte-frozen and gets no marker — a marker the parse could never strip would silently change the line's identity.

**The merge rule (approved deliberately; ownership ruling 3 — see 3.10): app wins when it has a value; the vault marker fills the blank.** The apparent inconsistency with the title policy dissolves on inspection: a title is user-authored content, so the vault is ground truth for titles — but a completion timestamp is dayGLANCE's own record of an action dayGLANCE performed, and the vault marker is an echo of it. Letting a stale echo overwrite the source would be backwards. The adoption case — vault has a marker, app has none — isn't a conflict at all; it's importing data we lack. An explicit null (the app uncompleted the task) is the app's statement and still wins. Implemented where the app-field carry already lived (`preserveObsidianAppFields` in useObsidianSync), so the rule is one spread, not new machinery.

**The setting (approved: yes, default ON) — and where it could NOT live.** "Write completion dates to Obsidian" is aesthetic, not correctness — nothing breaks either way, and the vault minimalist who wants pristine `- [x] Buy milk` lines is real — so a user-facing toggle is legitimate under 3.9's own distinction (the CORRECTNESS gate stays a build-time constant; see below). It was intended for `obsidianConfig`, but verification killed that: **`obsidianConfig` is device-local on every merge tier** (`ALWAYS_LOCAL_KEYS` in mergeSync.js, `ALWAYS_DEVICE_LOCAL` in sync/dbAdapter.js — the vault genuinely differs per machine), so a field there would never propagate, and per-device values would make devices fight over marker presence per-touch. The setting is therefore its own **synced top-level key `obsidianCompletionDates`** (+ `UpdatedAt` sibling), riding the `habitsEnabled` pattern on both tiers: LWW across a single user's devices, kept device-local under multi-user so one household member's choice doesn't flip everyone's vault convention. The file-tier slice-coverage canary enforced the full plumbing. OFF converges vaults clean **per-touch, never via a sweep**: rewrites strip an existing marker and regenerate nothing; reading both formats stays unconditional.

**3.9 relationship — a recorded single-release deviation.** This is the first written line-level format since 3.9 recorded the `^dg-` token as the universal self-identifying carrier, and it ships read+write in one release rather than staged. Grounds: markers are emitted only onto tagged lines, so an old client's misread is self-identifying from day one — marker and token swallowed together into a mangled title whose trailing token still names the successor — and containment is inherited unchanged (the decorated-ghost case was added to the containment tests per 3.9's standing obligation, and passes by inheritance as predicted). The exposure is exactly the bounded, temporary, self-healing inconvenience the block-id record already accepted. The staging option remains one flip away: emission is gated by `OBSIDIAN_COMPLETION_MARKER_WRITES` in `utils/obsidianWritePolicy.js` (build-time, per the standing rule), independent of the user setting.

**Explicitly not in this feature.** 🔁 recurrence behavior is untouched (no decline, no warning — decided; the recurrence badge is Step 2 scope). No Tasks lifecycle semantics: the marker is a decoration regenerated from app state, never a trigger for next-instance creation. No read support for the rest of the Tasks/Dataview metadata surface — that remains Step 2 under the full identity-freeze design.

---

### Phase 5. Bridge plugin, minimal, unlisted — COMPLETE

**Goal.** Establish the plugin as an artifact, running on your own devices, doing the smallest useful thing.

**Dependencies.** None strictly, but sequencing after Phase 4 is sensible.

**As built.**

- **The plugin** lives at `dayglance-obsidian-plugin/` in the dayGLANCE repo for now — deliberately self-contained (own package.json/tsconfig/esbuild, zero imports from dayGLANCE) so extraction to a public repo before directory submission is a move, not surgery. It writes `.dayglance/heartbeat` every 30 seconds while Obsidian has the vault open (adapter API — the vault API deliberately cannot see dot-paths), payload per 3.3: `{paired: false, accountId: null, deviceId, ts}` — the values are Phase 5, the SHAPE is final so Phase 6 changes values, never format. `deviceId` is minted once per install into the plugin's data.json. One command, `dayglance-bridge:sync-now`; with no transport yet its one honest effect is an immediate heartbeat refresh. A graceful unload best-effort-removes the heartbeat (a disabled plugin equally means "no bridge here"), but the delete is an async op racing app teardown and often does NOT survive a real quit — so in practice launch-on-write stays suppressed for up to the staleness window (≤5 minutes) after quitting Obsidian. ACCEPTED COST, verified on macOS during the exit-criteria pass and initially mistaken for a failed negative control: the worst case is one delayed Sync wake, self-healing on the next edit after the window or the next Obsidian open — the same world every write lived in before Phase 1. Crashes leave the file to go stale, which is what the window is for.
- **Dot-directory facts, confirmed (the design's load-bearing assumptions):** Obsidian's indexer ignores hidden dot-paths entirely — `.dayglance/` appears in neither the file explorer, search, nor graph, for directories as for files — and **Obsidian Sync ignores all hidden files and directories** (long-documented behavior, still an open feature request as of 2025), so the heartbeat is genuinely per-device liveness under Obsidian Sync. **Third-party file sync caveat, recorded:** a vault synced by iCloud Drive/Syncthing/Dropbox WILL carry device A's heartbeat to device B, where it can wrongly suppress B's launch-on-write. This is benign for what the heartbeat gates: launch-on-write exists to wake OBSIDIAN SYNC, and on a third-party-synced vault the launch was pointless anyway — the file syncer moves bytes whether or not Obsidian runs. Arbitration (Phase 6) keys on `paired` + per-device pairing state, not freshness alone.
- **Staleness: 5 minutes** — ten missed beats, comfortably longer than an Obsidian restart. Missing, stale, and malformed are ONE case everywhere (the 3.3 revert path is one path). The semantics live in `src/utils/obsidianHeartbeat.js` and are deliberately mirrored (with cross-pointers and tests on each side) in `electron/obsidianLaunch.ts` and Android's `ObsidianRepository`, which cannot import the JS.
- **Mobile cadence:** on Obsidian mobile the interval freezes when the app is backgrounded, so the heartbeat goes stale on a backgrounded phone — the CORRECT signal, since a backgrounded Obsidian isn't syncing either. Consequence on the reading side: Android suppression is naturally narrow (Obsidian is backgrounded whenever the user is *in* dayGLANCE, so only writes within the staleness window of Obsidian leaving the foreground suppress); desktop, where Obsidian genuinely runs alongside, is where suppression does its work.
- **Launch-on-write suppression, at the moment of truth on each platform:** desktop evaluates the heartbeat AT FIRE TIME (debounce expiry and quit-flush), injected into the scheduler as a predicate — Obsidian opening during the quiet window suppresses, a broken probe never blocks a launch, no plugin behaves exactly as before Phase 5. A suppressed launch is consumed, not deferred: Obsidian being open means Sync is already doing the job the launch existed to start. Android suppresses THE ARMING itself per this spec (fresh heartbeat at write time → neither a direct launch nor a tap-to-open notification is ever produced).
- **Reading on every transport** rides #1470's dot-file path: the FSA/Electron read shares one helper with community-plugins detection; Android and iOS gained `getHeartbeat` bridge methods under the shared read contract (including the legacy-shell `"null"`-echo guard). The arbitration state (`obsidianRunning`, `pluginAuthoritative` = fresh AND paired) is refreshed once per sync cycle into a ref in useObsidianSync — in Phase 5 nothing acts on it, by design: Phase 6 changes the decision, not the plumbing.
- **minAppVersion: 1.5.0.** The API surface used (Plugin, addCommand, registerInterval, vault.adapter) is far older, but 1.5.0 (Dec 2023) is the oldest version plausibly represented in the 2026 install base given Obsidian's default auto-update; the reach cost is effectively zero, and claiming an older floor would assert compatibility never tested.

**Distribution.** BRAT or manual install (`manifest.json` + built `main.js` into `.obsidian/plugins/dayglance-bridge/`). Not submitted to the community directory.

**Exit criteria (met).** Heartbeat visible and correctly interpreted by dayGLANCE on macOS, Android, and Windows. Phase 1 no longer launches Obsidian or posts a tap-to-open notification when Obsidian is already open. On-device verification passed on all three platforms, 2026-08-29 (PR #1472 shipped the code; this closure records the manual pass).

---

### Phase 6. Plugin as transport

**Goal.** Unlock Obsidian integration on platforms where dayGLANCE has no filesystem access, principally iOS.

**Dependencies.** Phase 2 complete and in production long enough that most vault content carries IDs. Phase 5.

**Scope.**

- Plugin pairs to GLANCEvault via the vault dead-drop per 3.12, obtaining per-vault credentials (granularity per the 3.2 amendment) and an HKDF bridge-scoped subkey per 3.4.
- Bidirectional semantic intent stream per 3.6. dayGLANCE emits task and note changes; the plugin applies them to the vault through Obsidian's own API and emits Obsidian-side edits back.
- Arbitration per 3.2 and 3.3: on pairing, the plugin becomes authoritative and dayGLANCE stops writing directly on that device.
- Idempotency: intent IDs assigned at write time in dayGLANCE and persisted. Plugin maintains a per-vault applied-ID set plus a high-water mark, so replay is a no-op.
- Convergence: applied output must be a pure function of the intent. Any non-determinism (timestamps, ordering within a section) manufactures Obsidian Sync conflicts across devices.
- Settings UI in dayGLANCE showing the active mode **for this device** with the reason, for example: "Bridge plugin active (paired 3 days ago). Direct vault access disabled." Without this, the first symptom a user notices is the vault folder picker apparently no longer mattering.

**Scope honesty.** What this delivers per platform is lopsided. *(Corrected: this originally read "iOS gains everything, since it currently has nothing" — written before the native iOS ObsidianBridge shipped bookmark-scoped vault access.)* Every vault-access platform — iOS included, alongside Android SAF and desktop filesystem access — gains path consolidation rather than new capability. The platforms with genuinely nothing today are the sandboxed browsers (Firefox/Safari web), which gain their first vault path through a paired plugin. The risk concentration is on the Obsidian mobile runtime, not on GLANCEvault.

**Idempotency lesson to apply.** The GLANCEintents `transitionId` failure was an ID that was undefined at emit time and did not survive the transport. Assign at write time, persist, verify it survives the round trip.

**Exit criteria.** A task created in dayGLANCE on iOS appears correctly in the vault on macOS, and an edit made in Obsidian on macOS appears in dayGLANCE on iOS, with no duplication across repeated syncs.

**Build record (in progress).** Built in one pass as three independently reviewable PRs:

1. **Pairing and credentials** — the 3.12 dead-drop both sides (`bridgePairing.js` in the format package: wire format, PBKDF2 offer key, HKDF subkey with the per-pairing salt; `src/utils/obsidianBridgePairing.js` app-side flow; the plugin's `pairing.ts` modal + verification), the pairing panel in dayGLANCE settings, and the GLANCEvault client in the plugin (bundled `vaultClient.js` behind an Obsidian `requestUrl` fetch shim — CORS-free on desktop and mobile). Ends with a plugin that is paired and can talk to GLANCEvault but moves no data; pair, confirm, revoke, re-pair are each testable. The bridge stream will live in the app-scoped GLANCEvault namespace `dayglance-bridge`, fully separate from dayGLANCE's own rows. *(Amended 2026-09-05, the mobile transport gap: the APP side's bridge modules — stream, inbound, actions — built their GLANCEvault client on global fetch, which is the WebView's CORS-bound fetch on Android (`appassets.androidplatform.net`) and iOS (the `dg://` scheme); the DB sync engine and the intents transport had routed through the native HTTP bridge and the Electron proxy for exactly this reason. On the phones every bridge request died at the CORS wall: no cached pairing meta, so every emit was refused and each daily-note edit or tagged task raised "the bridge queue is unavailable"; no observations or sidebar actions consumed while paired, only DB sync. One client factory now serves all bridge modules over the native-safe fetch (browser and harness keep global fetch). A direct-write fallback was considered and rejected: a device whose vault copy carries a fresh plugin heartbeat must not write the vault itself, whatever the state of its own stream — that is the single-writer rule of §3.2, and the queue is durable precisely so a device can wait. The sync toast also gained tap-to-dismiss: an error cleared only on the next successful cycle, and on a phone every edit re-raised it.)* *(And the 2026-09-06 iOS hang, closed the same day: the iOS shim is a Proxy that answers ANY method name, so the web layer's feature check for the asynchronous daily-note scan (`getAllDailyNotesAsync`, Android's contract) passed on iOS while the scheme handler had no such case — the call answered `null` at once, the callback never fired, and the direct-mode cycle awaited it forever with its in-progress guard held: a spinner that never finished and no further Obsidian sync until a force-quit, reachable whenever Obsidian had been backgrounded long enough for the heartbeat to go stale. iOS now implements the method (the scan off the main thread, the same JSON delivered through `__obsidianDispatch`), and the web layer bounds the wait at thirty seconds and rejects — surfaced and released like any scan error — so no bridge can hold a cycle hostage again. The wider lesson is recorded beside it: on a phone, a stale heartbeat also means a stale vault copy, so the direct-mode fallback there scans exactly the copy that cannot be trusted; whether it should fall back at all is an open ruling.)*
2. **Intent stream** — both directions per the amended 3.6, idempotency per the scope bullets; dayGLANCE keeps writing directly, so the stream is observable before it is load-bearing. As built: wire format + the PURE intent applier live in the format package (`bridgeStream.js` — envelope crypto under the §3.4 subkey with per-message IVs; `applyBridgeIntent`, idempotent by construction, mirroring each direct transport's composition byte-for-byte, pinned by convergence tests so the two writers of a paired vault copy can never diverge). Five outbound emit sites (`task_state`/`task_retitle` in the writeback, `task_append`, `daily_note_write`, `wiki_note_write`) feed a persisted outbox — intent ids minted at write time, the transitionId lesson — flushed in batches; emission is gated on pairing DISCOVERY (the plaintext `meta:pairing` row the plugin publishes carries the salt other devices need to derive the subkey; an HKDF salt is not a secret), so an unpaired vault accretes no stale backlog. The plugin drains with an applied-ID set + HWM persisted per batch (idempotent replay is the crash story), deletes applied rows, and emits per-path latest-state OBSERVATIONS (daily notes classified via the sealed `meta:config` row dayGLANCE publishes, plus any note carrying task markers; deletions as flagged rows). The dayGLANCE inbound side (fetch/decrypt/apply THROUGH THE SHARED SCAN PIPELINE — `mergeParsedObsidianTasks` was extracted so scan and observations are one code path and §3.10 stays in one place; the deletion detector does not participate) is complete and pinned by tests but NOT yet wired into the live sync loop: on a device that also scans, applying observations that may lag the scan would churn against it — consumption becomes coherent exactly when arbitration (PR 3) decides which source owns the vault on a device. Deliberate, recorded here rather than discovered later.
3. **Arbitration and handoff** — `pluginAuthoritative` consumed, direct write paths stop per 3.2, the Settings mode indicator, and the handoff hazards closed. As built, with the two gate rulings:
   - **Gate (a) — the writeback snapshot: EMIT-IN-SAME-TICK, and the GENERAL RULE: every identity move commits its bookkeeping on the same action that emits the write, regardless of what triggered the write.** **This ruling has been corrected TWICE — both times by claiming a case was covered when it wasn't — and this third form states the rule instead of enumerating cases, because enumerating triggers is what failed.** The standing parts first: on an authoritative device the intent emission (same tick since the stream PR) *is* the write — the direct writer is simply not called; every detected change produces exactly one action, so every snapshot advance is backed by an emission; a failed *enqueue* reuses the direct writer's latch discipline, and `emitBridgeIntent` reports enqueue failure honestly. **THE RULE:** two identity moves exist on the writeback path — a retitle (a legacy id recomputed from the new title) and the opportunistic block-id stamp (legacy → `^dg-`, fired by ANY write to an untagged task: a schedule, a completion, anything). Both commit their bookkeeping — title update, block-id assignment, retirement record — on SUCCESSFUL ENQUEUE (`titleUpdate || assignBlockId`), deferred exactly like a confirmed native write; the outbox is durable, so enqueue is the write in every sense the snapshot already trusts. **The correction history, kept because it teaches:** *Shape 1* ran no commit() at all, claiming the observation round-trip absorbs identity "like another device's write" — false for a retitled legacy task, whose old-id copy lingered and fought the reconciler at SSE speed (the rename-while-paired war of 2026-08-30, #1482). *Shape 2* (#1482) committed for retitles only, claiming "the unchanged-title legacy hint bridges" everything else. That claim is **true for the merge and false one layer down** — the distinction this record now states explicitly, because it is subtle enough to have shipped: the observation merge really does collapse the two copies via the hint (verified mechanically), but the DB tier's **snapshot-delete guard** then sees the legacy id vanish from local state with *no retirement on record*, and — **doing its job faithfully against missing bookkeeping** — classifies the unexplained vanish as a glitch-suspect and heals the old copy back from the vault. A local drop with no retirement behind it gets resurrected, correctly, every time. That guard interaction is the mechanism that turns one missing record into a *permanent* duplicate (the schedule-while-paired duplicate of 2026-08-30), and it is why the class is worth stating as a rule: any future identity move that skips its retirement will not fail at the layer that moved the identity — it will fail wherever some correct machinery later refuses to believe an unexplained disappearance. The trade, weighed not missed: an enqueued intent later lost (revoked pairing, outbox overflow) leaves the app briefly holding an id no vault line carries — bounded by the same latch-and-surface discipline. The rejected alternative — teaching the observation side to bridge old ids — stays rejected (rename semantics in observations, §3.6). Identity-NEUTRAL writes (tagged task, no stamp) still settle through the round-trip: the `^dg-` token is their identity and nothing moves. Pinned end to end by the rename-war and stamp-war reproductions (`useObsidianSync.renameWar.test.js`, `useObsidianSync.stampWar.test.js` — the latter pinning both counterfactual layers: the merge collapsing the copies AND the guard healing them back absent the record); pre-rule orphan pairs are retro-collapsed by the stamped-orphan recognizer in the ghost-row containment (`utils/obsidianGhostRows.js`, hint-claimed, ambiguity-averse). The stale-authority window (authority is refreshed once per cycle) remains safe by construction: both writers produce byte-identical output (the convergence pins).
   - **Gate (b) — the detector baseline: ARCHIVE-AND-RECONCILE** (`utils/obsidianBridgeMode.js`). **This is a corrected ruling, and the correction itself is the record.** What was first approved and built was clear-on-every-transition: safe from the #1461 mass-tombstone shape, one conservative empty-baseline cycle, nothing fossilizes. Why it was wrong: the clearing bought that safety by DESTROYING THE EVIDENCE a legitimate detection needs. The pre-merge review question — "does a month of accumulated vault deletions all land at once on the second post-unpair scan?" — had the answer *no, they never land at all*: the fresh baseline is rebuilt from the post-deletion vault, so the paired-window deletions are in no baseline, ever, and the drop-too-large guard never even sees them. In the expected Phase 6 end state (every vault-access device paired) no detector runs anywhere and vault deletions stop propagating fleet-wide, indefinitely — quietly suspending "Obsidian controls task existence" (§3.10 ruling 4; see the availability note added there). The clear-on-transition claim "detection resumes with direct mode" was true only for deletions made after the fresh baseline established, never for the backlog. What replaced it: direct→plugin ARCHIVES the baseline + dates sidecar stamped with the transition time; the live baseline still clears both directions (the conservative first cycle is unchanged); each direct-mode scan runs the archived evidence through the SAME detector (`reconcileArchivedBaseline`) with every guard intact — window cutoff via the archived dates (keys that aged out while paired are excluded, not "deleted"), empty-scan and drop-too-large skip-and-retry; reconcile tombstones are stamped at the ARCHIVE time, never now, so anything touched since the device entered plugin mode beats them under the existing LWW rule and only rows genuinely untouched since before the paired window can drop; the archive is one-shot — consumed on a clean reconcile, discarded (logged) past the 60-day tombstone horizon, never re-fed from live scans, so no too-big-to-trust oscillation exists. Other-fossil check unchanged from the original ruling: tombstones deliberately KEPT; wikilink candidates cosmetic; the writeback snapshot is gate (a)'s; the Tasks-plugin detection still refreshes (reads continue in plugin mode — only writes and the scan stop). Mode flaps (§3.3's one revert path) merge a newer baseline into a pending archive under the OLDER stamp — weaker tombstones, the safe direction.
   - One inbound source per device: authoritative → the observation stream (through the shared scan pipeline, cursor committed after apply), never the direct scan; anything else → the scan. **Accepted cost, corrected and narrowed:** with archive-and-reconcile, deletions made in the vault while a device is paired DO propagate — at the exit, through the reconcile. What still lingers is only (1) a task created AND deleted entirely within the paired window (never in any baseline; the plugin's `deleted` observations are deliberately not used — rename-vs-delete event semantics are exactly what the detector was built to avoid), and (2) the residue of an archive that expired past the 60-day horizon before a clean reconcile (logged when discarded). Detection of new deletions resumes with direct mode as before. *(Amended 2026-09-05, audit low: a plugin-mode cycle whose fetch reads nothing — braked, unreachable, or no pairing record — is not a successful sync. It used to finish green, stamping "last synced" and clearing the task-write latch on a dead stream. It now leaves the stamp where it was, keeps the latches, and shows the state through the sync error channel; the next cycle that reads the stream clears it through the shared finish. The inbound module remembers why the last fetch produced nothing (`lastBridgeInboundFailure`) so the rate-limited case reads as a pause, not a fault.)*
   - **The post-pairing discovery window, closed:** the plugin beats `paired` immediately, but emission is gated on the cached `meta:pairing` discovery — and a NEGATIVE cached by the last pre-pairing cycle would be served for up to its 5-minute TTL while direct writes had already stopped: a systematic silent-drop window after every pairing, not an exceptional failure, even though the code path is the same. Fixed: the meta refresh is FORCED past the TTL while authoritative (the rising edge is the case that matters; per-cycle thereafter is the honest cadence for a value that gates every write), and a dropped emit under authority now surfaces at every site — task-state via the existing latch, wiki notes via the sync-error state, and now daily notes and task appends too (an append especially: nothing re-emits an append, so a silent drop would leave the task app-only with no signal at all).
   - The smaller items: launch-debounce cancellation on flip is unnecessary — suppression is evaluated at FIRE time against a fresh heartbeat, and a fresh-AND-paired heartbeat is by definition fresh (commented at the flip); the SafeReplace stray-temp consequence is a benign leftover cleaned by the next direct-mode write (commented); error latches carry across the flip because both modes share one channel and clearing proof — a successful cycle of either kind (the shared `finishObsidianCycle` tail). Settings indicator: "Bridge plugin active (paired N days ago). Direct vault access disabled." in the pairing panel, `pairedAt` from the discovered meta row, all seven locales.

**Device-local plugin state (2026-09-05, the post-soak plugin batch; the HWM_PERSIST_GAP investigation's answer).** The data.json churn behind the §3.2 incident was never the persist gap: `data.json` is ONE fleet-shared file by the per-vault pairing ruling (Obsidian settings sync ships it to every copy), and the bridge cursor, the applied-intent set, the adopted scope, the linked-note map and the device id are per-COPY volatile state that every copy saved into that shared file — Obsidian Sync then held several versions differing only in bookkeeping, and a settings flip on one desktop could lose to another copy's concurrent cursor save. Persist-on-intent-only cut the frequency; it did not change the shape. The volatile state now lives in Obsidian's vault-scoped device-local storage (`App.loadLocalStorage` / `saveLocalStorage`, 1.8.7+; `src/localState.ts`), and `data.json` keeps what is legitimately shared: the pairing, the settings, and the config-row cache — written only when that cache's VALUE changes. Effects: each vault copy has an honest cursor and applied set (a copy starting fresh re-lists only unconsumed rows, since applied intents are deleted from the stream, and re-applies nothing that was applied on its own files elsewhere); the device id is truly per copy, which is what the heartbeat's wire key always meant; the settings-loss hazard closes. Migration is one-time and pure (`migrateToLocalState`, unit-pinned): the first load seeds the local store from the data.json fields and strips them; a copy on an older build writes them back until it upgrades (main.js ships with the settings, so the fleet upgrades together) and a newer build strips them again — rollout churn only. An Obsidian without the API keeps the old shape unchanged. *Latent bug found on the way, fixed:* the drain's persist REPLACED the state object without `linkedNotes`, so every intent persist dropped the linked-note map (`stateSnapshot` now carries every transport-owned field to every persist site; scenario R4). *The rest of the batch, all pinned in the scope scenarios (R1–R5):* **M4** — armed-but-unreported observations were memory-only, so a plugin reload (an update, a mobile webview kill) dropped the last edit's report until the note's next touch, and the heartbeat resumed fast enough that direct-mode fallback never covered it; the pending paths persist (device-locally, so the persist is free) and re-arm on construction, a vanished path reporting the deletion instead. **M12** — a deleted report's failed retry coalesces per path with a recreated file's pending observation, and the deleted path skipped the `exists` re-check the live path had, so the stale retry could report a standing note as gone; a deleted report now re-checks and reports the note as it stands. **Unsupported intents** — the applied-set fast path deleted the rows the leave-for-newer-builds policy meant to preserve whenever a retryFloor clamp re-listed them; unsupported ids are tracked (persisted) and their rows are never cleaned up here. **SSE connect timeout** — a hung connect occupied `sseReq` forever with no failure path; twenty seconds without response headers now takes the same reconnect-with-backoff path a refused connect takes (desktop-only Node http, manual verification). **The pairing-meta ack** — `publishPairingMeta` lives in the plugin and its write's seq was never recorded as our own, so its SSE echo woke one idle drain per publish; it returns the seq now and every caller records it.

---

### Phase 7. Live sync — COMPLETE

**Goal.** Near-real-time propagation while Obsidian is open.

**Dependencies.** Phase 6.

**Scope.**

- Plugin holds an SSE connection to GLANCEvault while Obsidian is open, applying changes as they arrive.
- Desktop only in practice. Mobile gets drain-on-open per section 5.
- Self-nudge loop prevention: the plugin applying an inbound change must not emit that change back outbound. This is structurally the same failure identified in the lastGLANCE SSE audit; use lifeGLANCE's persisted-flag pattern.

**Exit criteria.** A change made in dayGLANCE on one desktop appears in Obsidian on another within seconds, with no echo.

**Build record.** Two halves, one channel: the dayGLANCE-side inbound nudge landed first (#1494 — bridge-row `/events` nudges wake the observation cycle, paced by probe + min-gap), and this build closes the outbound leg — the plugin consumes the SAME seq-only `/events` stream to drain intents on arrival instead of waiting out the 30-second timer. Decisions of record:

- **THE CREDENTIAL INVARIANT: SSE is armed by proof and disarmed by refutation** — the stream opens only after a successful authenticated drain, closes on auth failure (401/403 at connect or from a drain) or a vanished pairing, and makes zero reconnect attempts in between; a de-paired plugin burns nothing. The 30-second drain tick is both the correctness floor for missed nudges AND the re-arm mechanism (the first drain that succeeds re-proves the credential), so a dead credential's total cost is polling's own benign failure mode: one failed drain per tick. Built for an observed failure, not a hypothetical — the 2026-08-31 plugin-settings-sync incident (§3.2's recorded dependency) silently stripped a device's pairing out of `data.json`.
- **Transport is Node `http(s)`, deliberately**: Obsidian's `requestUrl` buffers whole responses and cannot stream SSE (the same limitation that made the mobile shells grow native readers), and renderer `fetch` enforces CORS, which would couple the stream to the server's `allowedOrigins` containing Obsidian's `app://` origin. Node's module has neither problem, and its availability (`window.require`, Electron renderer only) is a structural desktop gate alongside `Platform.isDesktopApp` — mobile cannot take this path even if the platform probe were wrong.
- **The pure/wiring split is the build's shape** (a condition of the commission, same reason as normalize-then-observe): every decision the transport makes is pinned in `@glance-apps/obsidian-format`'s `bridgeSse.js` — the frame parsers (moved verbatim from dayGLANCE's `vaultEventStream.js`, which now re-exports them, so the one wire format has one parser), the arm/disarm state machine, the own-ack skip, the debounce/seq-cursor nudge gate, and the backoff schedule (5s doubling to 60s, reset on any received frame; ~60s read timeout = three missed server heartbeats, the detector for sleep and silent network loss on weeks-open machines). `bridge.ts` keeps only connection lifecycle and Node plumbing.
- **Self-nudge safety is layered**: the exact-ack own-seq skip (both write paths return their resulting seq; one nudge per write operation — dayGLANCE's `ownWrites` principle, miniaturized) makes own echoes free, and beneath it the by-construction argument: a nudged drain's idle path performs no writes, so no cycle can sustain itself. **That argument leans on #1485's tombstone-is-cursor-movement-only rule and is annotated as such at both sites** — a future change to that rule invalidates this reasoning with it. A nudge landing while a drain is in flight sets a rerun flag instead of being dropped by the `draining` guard (the #1494 hazard, same fix).
- **Rate budget**: an SSE connection costs one request at connect; heartbeats and nudges are free; reconnects are one each, bounded by the backoff (worst-case flap ~12/min at the floor) and further extended by the shared 429 brake. Server-side caps (64/account, 1024 total) are generous for a household fleet.
- **Idle-nudge cost** (the shared account seq carries other apps' activity): one empty app-scoped list per debounced foreign nudge — the drain is its own probe, since `/sync/:app/list` returns only bridge-namespace rows. *(Done 2026-09-05.)* glance-vault's activity frames now carry `app` (sync batch and soft-delete tag their route namespace, intents inserts tag `intents`, `ready` stays seq-only), and both consumers filter on it: the plugin's nudge gate drops a foreign-namespace nudge with the cursor advanced and no drain, so a foreign nudge now costs nothing; dayGLANCE's coalescer routes each fan-out kind to the namespace it reads — the DB sync drain to the app's own rows, the intents drain to intents inserts, the Obsidian observation cycle to the bridge namespace — so a sibling app's write, or a bridge observation from a phone, costs the DB tier nothing (the Obsidian cycle first, 2026-09-05; the DB and intents drains the same day, owner's call). THE MISSING-TAG CONTRACT, on both sides: a frame without `app` is "unknown" and behaves exactly as before the tag — an older server keeps working after these clients update, which matters for a fleet that does not update simultaneously. What was NOT deleted: dayGLANCE's #1494 probe (`pendingBridgeObservations`). The tag is namespace-grained and the bridge namespace carries more than observations — a peer device's intent emissions and the plugin's own intent-row soft-deletes are bridge-tagged too — so the probe remains the row-level layer beneath the tag on the matched path, and the whole gate for an untagged frame; removing it would make those bridge writes wake read-only cycles the probe filters today.

**Post-build amendment (2026-08-31).** Phase 7's own machinery held, but its SPEED invalidated three guards elsewhere that were implicitly sized to poll cadence, producing the SSE-speed cross-device war on day one of dogfooding — the full record, the three fixes (buffer-safe intent applies, the wall-clock confirmation hold, the retirement-heal breaker), and the cycles-versus-wall-clock lesson live in §3.10's ruling-7 correction record. Phase 7 itself is unchanged by the fixes; what changed is that the guards around it now measure the things they actually wait for. *Amended again later that night:* the third speed-revealed incident (the db-tier retire/tombstone war — §3.10's seventh record) was a NEW CLASS, which is what the assessment's tripwire was set for: dayGLANCE's SSE nudge consumption is now gated OFF BY DEFAULT (`sseNudgesEnabled`; `dayglance-sse-nudges` = `on` to re-arm for a supervised test) until that war's breakers are proven. The plugin's SSE and all of Phase 7's machinery remain built and unchanged — the retreat is one flag, exactly as priced.

**Field finding (2026-09-06): the phantom re-stamp, and the carry inverted.** Day one of the SSE re-arm on the Mac, the phones polling. A sidebar completion of a task that had been added to the daily note and then scheduled onto the timeline in dayGLANCE vanished twice: the `act:` row was written and consumed each time, the Mac applied it, and three minutes later the Mac pulled the same task back UNCOMPLETED with a newer `lastModified` from an Android whose Obsidian was backgrounded (direct mode, stale vault copy: its line was still untimed and unchecked). Foregrounding Obsidian on the phone ended it. The mechanism, pinned on the real pipeline (`obsidian.staleLineRestamp.test.js`): the scan/observation merge rebuilds every task from its line and carried only an ALLOW-LIST of app fields, and `stampTimestamps` reads any other difference against the stored copy as an edit and fabricates a fresh `lastModified` — the exact hazard its own header warns of. Two keys were proven. `transitionId`: every completion mints one; every re-parse dropped it, so the first re-parse after any completion re-stamped the task on every device that parsed the line, the Mac included via its own writeback's observation. `priority`: scheduling from the inbox STRIPS the key, and an untimed line re-parses inbox-shaped with `priority: 0`, so a phone holding a stale untimed line re-stamped the scheduled copy every time it pulled a newer desktop copy — every desktop edit was outranked within one phone cycle, and a completion landing inside that window was overwritten. The completion OR in the merge could not help: it protects a copy that already holds the completion, and the phone's copy never received it.

**Why the mechanism changed rather than the list.** `energy` was found in the same structural position while tracing the two — app-set, not line-derived, dropped by every re-parse, wiping silently — and that made three found one incident at a time: `archived`/`completedAt` (the cold-open churn), `assignedUserSyncIds`, `transitionId`, `priority`, `energy`. An allow-list drops everything not on it by default, so the next app-side field lands in the same hole and is found when something goes wrong months later. An audit of what the app sets on tasks against what the carry listed, made before merging either shape, found the list was not a latent risk but a cost already being paid:

| Field | Set where | What every re-parse did to an Obsidian task |
|---|---|---|
| `focusMinutes` | focus sessions accrue on scheduled tasks | reset the minutes — a number nobody watches because they expect it to grow |
| `bucketId` | bucket lists on inbox tasks | dropped the task out of its bucket back to the inbox — dayGLANCE randomly un-filing things |
| `hyperglanceSessionDate`, `createdAt` | session task creation | lost the session grouping once the task was written to the vault (any task written to a note becomes an Obsidian import on commit) |
| `transitionId`, `energy` | every completion; the energy axis | the phantom re-stamp above; energy wiped |
| `openInInbox` | creation flag | harmless |

(`obsidianNoteMissingAt` and `order` live on projects and goals, `ownerSyncId` on routines and habits, `keepUnscheduled` is modal state never persisted on the task, `taskHeading` is config; nothing strips unknown keys on load, so the re-parse was the only place these died.)

**The carry is now BY EXCLUSION** (`preserveObsidianAppFields`, `utils/mergeObsidianTasks.js`, moved out of the hook and tested where the merge is): every field on the app's copy survives a re-parse UNLESS the line owns it. The line-owned set is `LINE_OWNED_TASK_FIELDS`, exported by `@glance-apps/obsidian-format` beside the parser that emits it, plus the two the per-note merge adds (`lastModified`, `projectId`). A line-owned key absent from the scan is CLEARED, never carried — an un-scheduled line drops the schedule keys, a stripped token drops the block id — which is what keeps the inversion from re-creating the war shape of an inbox record carrying a stale `startTime`. The explicit rules that remain are real semantics on line-owned keys, not a memory list: `completedAt` (app wins when it has a value; the vault marker fills the blank), `projectId` and `deadline` (adopted on a vault edit with an explicit null on removal, so absence means "no opinion" and the app's value fills it), the `priority` SHAPE (absent and 0 are one state; the app's shape wins, and `stampTimestamps.normalizeField` reads them as equal on the compare side), and `transitionId` riding with the completion state (never onto a completion the vault just made). **The tests are the durable part:** (1) the KEY CONTRACT — the parser (`taskLines.contract.test.js`, in the package) and the parser plus the per-note merge (`obsidian.lineOwnedFields.test.js`, in the app) emit EXACTLY the line-owned set over the marker corpus (`taskLineCorpus.js`, one line per shape the grammar recognises), so the parser cannot gain a key without the contract failing and the fix is a one-line edit beside the code that caused it, together with the corpus line the same test demands — the residual risk, a conditional key exercised by no corpus line, is closed by the equality (a listed key no line produces fails too), and the corpus is the parser's own fixture so a marker's line joins it where the marker is added; (2) REMOVAL, one test per line-owned key with clearing semantics; (3) THE PROPERTY — a made-up future field survives a re-parse, the test that proves the inversion inverted. Harness scenario 11b pins that the line reported back after a completion changes nothing on the task. **What this does NOT close:** a stale vault copy still re-creates lines the fleet deleted and tombstones lines the fleet added (the day's 24-row resupply storm and a peer's "confirmed removed" on one of its ids were that) — whether a paired phone on a stale heartbeat should scan at all is the open posture ruling in §8, not a field fix.

---

### Phase 8. Deeper integrations

**Goal.** The integrations that motivated the whole exercise, now on a safe substrate.

**Dependencies.** Phases 2, 3, and 6.

**Candidate scope.**

- Project and goal notes with backlinks from tasks.
- Habit and routine completion written to frontmatter.
- Daily-note section templates.

Deliberately underspecified. Scope this once the substrate is proven.

**Scoped (2026-09-01).** The Phase 8 scope now lives in
`obsidian-companion-spec.md`, which supersedes the candidate list above:
plugin-first (direct access frozen at feature-complete), completion log first,
sidebar view, read-only scan scope, project/goal notes, then guarded
Templater/Dataview delegation. Of the original candidates, project and goal
notes survived as its 4.3, daily-note section templates became the guarded
Templater delegation (its 4.4), and habit/routine frontmatter was deferred.
Read-write whole-vault scan scope was first pushed to its own future phase
and then, on 2026-09-02, brought back into Phase 8 as a plugin-only feature
once the date's three roles (minting namespace, note locator, schedule) were
separated — the companion's §6 records the design and the six rulings it
requests. Phase 8 work begins after the current between-phases
soak and the staged SSE re-arm described in the status note at the top of
this document.

**Progress (2026-09-02).** The completion log (companion 4.1) and the sidebar
view (companion 4.2) are built; the sidebar's full-reader design is recorded
there with a pending owner ruling. A second shared package,
`@glance-apps/agenda-core` (`packages/agenda-core`: the recurrence engine plus
day-agenda expansion), now sits beside `@glance-apps/obsidian-format` under
the same boundary rule (§3.11) — the app's `src/utils/recurrenceEngine.js`
re-exports it, and the plugin bundles it.

**Released (2026-09-09).** Phase 8 shipped in dayGLANCE 5.0.0 with the
bridge plugin at 0.9.0 (minAppVersion 1.5.0 unchanged; the shared packages
stay at 0.1.0). The plugin is distributed as release assets on the GitHub
release, manual install; see section 7 for why BRAT waits for the
extraction. The status note at the top of this document carries what
remains.

---

## 7. Directory submission milestone

Not a phase. Submit the plugin to the Obsidian community directory once Phases 6 and 7 are stable and the codebase is not expected to change substantially.

**Status (2026-10-25): listed.** 1.0.0 was submitted and is in the
community directory. The plugin moved to its own repository,
`glance-apps/dayglance-bridge`, as a mirror generated from this one
(`scripts/bridge-mirror/assemble.mjs`, `.github/workflows/bridge-mirror.yml`):
the shared packages are copied into it rather than published to npm, so the
plan in section 4 changed on that point. `dayglance-obsidian-plugin/DEVELOPMENT.md`
describes the arrangement and the release steps.

**Earlier status (2026-09-09): not yet.** The plugin shipped unlisted with 5.0.0
as release assets (`manifest.json`, `main.js`, and a zip of both), manual
install. BRAT is not a usable path from the monorepo: it validates a
repository by fetching `manifest.json` from the repository root, which this
layout does not have. The extraction to the plugin's own repository at this
milestone is therefore what enables BRAT as well as the directory listing,
and the repo plan in section 4 (the shared packages under their final npm
names, the plugin's `file:` links flipping to published versions) is
unchanged.

**Before submitting.**

- Wire the official eslint plugin and dashboard preview scan into CI.
- Confirm the Optional payments label is correct and expected.
- Write the listing description around the Obsidian-side capability, not around dayGLANCE. The README does the explaining.

**Expectation setting.** The bridge plugin is installed only by people who already have dayGLANCE, so as an acquisition funnel it runs backwards. Its value is a permanent sanctioned listing describing what dayGLANCE does, plus standing to discuss the integration in Obsidian community spaces. That is a credibility artifact more than a growth channel.

**Announcement channels.** The `#updates` channel on the Obsidian Discord (requires the developer role) and the forum's showcase category are both explicitly sanctioned.

---

## 8. Open questions

- **Phase 3 atomicity.** Is the Android SAF write path atomic? Is the Electron main-process write path atomic?
- **Phase 6 pairing UX.** RESOLVED — vault dead-drop under a one-time code, recorded as decision 3.12 and built in Phase 6 PR 1.
- **Phase 6 conflict policy.** What happens when the same task is edited in Obsidian and in dayGLANCE between syncs? Last-write-wins is the default assumption but should be deliberate.
- **Phase 8 scope.** RESOLVED (2026-09-01) — scoped in
  `obsidian-companion-spec.md`: plugin-first, direct access frozen at
  feature-complete, read-write scan scope deferred to its own phase.
- **A time typed by hand in Obsidian onto an inbox task (2026-09-06).**
  RESOLVED 2026-09-08: it schedules the task. The user-move rule kept every
  timed line meeting an inbox copy in the inbox because one such line is a
  stale read, the line still carrying the time dayGLANCE itself just
  removed before its writeback landed. That one case is now told apart by
  a record rather than by refusing them all: the move to the inbox writes
  the removed time onto the copy (`obsidianClearedTime`, `utils/inboxMove.js`,
  shared by every move-to-inbox path); a line still carrying exactly that
  time stays in the inbox, byte-identical; a line carrying any other time
  is the vault's own statement and schedules the task onto the line's date
  and time, stamped as a real edit so the scheduled copy outranks the inbox
  copy fleet-wide. The marker is spent when the line is next observed
  without a time, and is not a compared field, so spending it re-stamps
  nothing. A date-only line is still dayGLANCE's own reschedule channel
  and still respects the move. Pinned in `obsidian.inboxRecord.test.js`
  and harness scenario 17.
- **Stale-copy posture on a paired device (2026-09-06).** RESOLVED the same
  day — the posture ruling recorded in §3.2: a paired device with a stale
  heartbeat neither scans nor writes the vault, keeps reading the stream,
  and shows the waiting status line; an unpaired vault keeps the frozen
  direct tier, deliberately. `utils/obsidianVaultPosture.js`; harness
  scenario 12.
