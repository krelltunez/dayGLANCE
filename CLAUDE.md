# Git Workflow

## Branch Strategy

Use a **fresh branch per logical task or PR**. Do not accumulate multiple unrelated changes on a single long-running branch.

- When starting a new task, create a new branch from the latest `main` (after fetching):
  ```
  git fetch origin main
  git checkout -b <descriptive-branch-name> origin/main
  ```
- Branch names should be short and descriptive (e.g. `fix-project-card-completed-at`, `weekly-review-goals-tiles`).
- Once a PR is merged, do not continue committing to that branch. Start fresh from `main` for the next task.

## Pull Requests

Always create a PR after pushing a branch. Use the GitHub MCP tools (`mcp__github__create_pull_request`) to do this — do not wait for the user to ask. Write a clear title and a summary that describes what changed and why.

## CRITICAL: Always check PR status before pushing

**Before pushing any commit to an existing branch**, use `mcp__github__pull_request_read` to check whether the PR for that branch has already been merged. If it has:

1. Do NOT push to that branch.
2. Create a new branch from the latest `main`.
3. Apply the changes to the new branch instead.

This check is mandatory — even mid-task, even for "small fixes", even when you just created the PR moments ago. PRs can be merged at any time.

## GitHub Issues

Do **not** post comments to GitHub issues directly using `mcp__github__add_issue_comment`. Instead, draft the proposed response and present it to the user so they can review and post it themselves.

When the issue is written in a language other than English, draft the reply in that language first, then the same reply in English below it, so anyone else following the issue can read it.

# Bridge scenario harness

`dayglance-obsidian-plugin/test/` runs the real Obsidian plugin transport and
the real `useObsidianSync` hook against a stub Obsidian vault and an in-memory
GLANCEvault, under fake timers (`vitest.config.js` aliases `obsidian` to the
stub and the plugin's copy of `@glance-apps/sync` to the root one). When a
change touches what the plugin stamps, reports, or applies, or how the app
consumes the observation stream, add or extend a scenario in
`scope.scenarios.test.ts` rather than relying on a manual vault test. Obsidian
Sync timing, real editor buffers, and Templater stay manual.

**The plugin never writes to a note that someone else has just changed**
(`awaitingQuiet` in `bridge.ts`, ten seconds): Obsidian Sync records a
delivered version only after writing it, and a write of ours in between made
it merge from a days-old version and double every line added since
(`docs/obsidian-buildout-spec.md` 2.10). A new write to an existing note asks
it first, and goes through `ownWrite`, so the plugin does not wait for itself.

**A line missing from a report is a deletion only where that copy of the vault
had it** (`dayglance-obsidian-plugin/src/heldLines.ts`, `gone` on a report,
buildout spec 2.11): a computer back from sleep reports notes days behind. And
a change whose line that copy has never had waits for it, an hour at most
(`waitingForTheirLine` in `bridge.ts`, 2.12, scenarios 22f and 22g).

A task placed in a project's note gets ONE token whichever device places it
(`placementToken` in `src/utils/retiredTaskIds.js`, scenarios 5a to 5f of
`projectNotes.scenarios.test.ts`): derived from the note and the task's own id,
never its title or schedule, so two tasks with one name are two lines, and a
row that has the token already is this same task.

**A note link the app adds to a task by itself is not the user's edit.** Its
stamp is `noteLinkStamp` (`src/utils/stampTimestamps.js`), one millisecond past
the copy it changes, so it never outranks an edit made elsewhere; and its line
write is `titleOnly`, which leaves the line's time, tick and metadata alone
(scenarios 5g and 5h of `projectNotes.scenarios.test.ts`).

# Layout geometry harness

`test/layout/` opens the app in Chromium (Playwright) at set screen sizes,
languages and clocks, and measures what is drawn: jsdom has no layout, so the
Vitest suite cannot see an overlap. `npm run test:layout`; CI runs it as the
`layout` job, split over four machines. Screens and languages are in `test/layout/app.js`. When a change
touches where something sits on screen (a floating control, a scroll
container's padding, labels placed by width), add or extend a test there, and
check it fails with the fix removed. Two rules it holds today:

- **The roadmap axis plans its labels from their measured widths**
  (`src/utils/roadmapAxis.js`), never every Nth month: no two labels meet, and
  the year is on the first label and wherever a new year starts.
- **A scroll container under the GLANCE buttons takes its bottom padding from
  `glanceFabClearance`** (`src/utils/glanceFabs.js`), from the same column
  lists the buttons are drawn from, at render time: never a constant.
  The Goals space does the same under its own stack: `goalsFabClearance`
  with `goalsFabCount` (`GoalDashboard.jsx`; two buttons with Aspire on),
  held by `test/layout/goalsFabs.layout.js`.
- **The day window's START and END lines are on every timeline, WEEK
  included** (`DayWindowMarkers.jsx`), and a line's label opens the menu for
  its own column's day, which the menu names
  (`test/layout/dayWindowMarkers.layout.js`).
- **A timeline column draws as many lanes as its measured width holds**
  (`laneCapacity` and `laneOverflows` in `src/utils/conflictPosition.js`,
  `useLaneCapacity` in `LaneOverflowChip.jsx`), each at least `MIN_LANE_PX`
  (WEEK's chips `MIN_CHIP_LANE_PX`), and one "+N" for the rest: DAY, JOBO's
  Plan side, MULTI and WEEK. Never a fixed lane count, and never lanes that
  only grow narrower (`test/layout/laneOverflow.layout.js`).

# Short viewports and folds

The hard screen is short, not narrow: a Clicks Communicator (about 360-393 x
427-465) and a flip phone's cover. `test/layout/shortViewport.layout.js` holds
the rules; its screens are in `test/layout/app.js`.

- **One height breakpoint, `short`** (`src/utils/viewport.js`, 500px, the same
  name and value in every GLANCE app): the `short:` variant in Tailwind and
  `useMediaQuery(SHORT_QUERY)` in code. It is a variant, never a `screens`
  entry, which would switch off the `max-*` variants.
- **A dialog is covered by its shape**: `src/index.css` caps and scrolls a
  centred card (`fixed inset-0 items-center justify-center`) and a bottom sheet
  on a short viewport. Build a new one like the others, and give a sheet that
  holds fields its cap through `keyboardSheet`, with `sheet-scroll` on the sheet
  and `sheet-head` on its title row, or focusing a field scrolls Close away.
- **What is placed from a measurement measures again.** A `ResizeObserver` for
  a box, `useViewportResize` for anything pinned to where a button was: it
  closes, or places itself again if it may hold typing.
- **A fold is a resize, and nothing open is lost.** `MainActivity` lists every
  change a fold makes in `configChanges` (one left out reloads the page). App
  swaps `MobileLayout` and `DesktopLayout` at 721px: a form that lives inside a
  layout holds it until it closes (`src/utils/layoutHold.js`). A sheet that
  goes with its layout lets its history entry go (`src/utils/sheetDismissal.js`),
  or the next Back press does nothing.
- **The top inset is `var(--dg-safe-top)`, never `env(safe-area-inset-top)`**
  (`src/index.css`). Android WebView before 144 reports 0 for ours, so
  `MainActivity` hands the status bar's height over.
- **Android holds portrait only from 1.6:1** (`ScreenShape.kt`, the web's
  `SIDEWAYS_RATIO`): a flip cover can be wider than tall held upright. It is
  asked again on every configuration change, since a fold swaps the screen.
- **The iOS shell keeps the page out of a strip at the side, and above the
  keyboard** (`ContentView.swift`): an iPhone Duo has its camera and clock at
  the left or right. No CSS reads the side insets. The keyboard is then a change
  of height alone, which `useViewportResize` passes on only with `keyboard`.
  A question about the device's shape is never put to the page's height alone:
  `useIsLandscape.js` asks the screen as well.

# Bridge plugin mirror

The Obsidian plugin is developed in `dayglance-obsidian-plugin/` and published
to `glance-apps/dayglance-bridge`, which Obsidian's community directory and
BRAT read. That repository is generated by `scripts/bridge-mirror/assemble.mjs`
and `.github/workflows/bridge-mirror.yml`: never edit it directly. Files that
only the mirror needs live in `dayglance-obsidian-plugin/mirror/`. A shared
package the plugin newly links with `file:` must be added to `PACKAGES` in
`assemble.mjs`, or the mirror's build fails (the assemble test says so first).

# MCP transport suite

`electron/mcpServer.transport.test.ts` starts the real MCP listener on a free
loopback port and drives it with the official client over HTTP, against a
scripted renderer bridge. It holds the server to `docs/mcp-tools-reference.md`:
the tool and resource names are parsed from that file, so a tool added or
renamed has to land in both. When a change touches what is registered (a tool,
its schema or description, a timeout, a guard in front of a write), extend a
scenario there; the per-module unit tests cannot see that seam. Keep argument
schemas permissive where the planner carries a by-design message: the SDK
validates the schema before the handler runs and answers with its own generic
text, so a strict enum would hide the message the client is meant to read.

The listener itself (path → Host → Origin → token, port policy, refusals) and
the generic safety pieces (write gate, replay store, pagination, journal, date
rules) live in `packages/mcp-host` (`@glance-apps/mcp-host`, #2280), shared with
other GLANCE MCP hosts: keep it free of dayGLANCE and Electron specifics. A
change to the listener or its guards is tested in
`packages/mcp-host/test/listener.test.js`; `electron/mcpServer.ts` only
registers dayGLANCE's tools on it.

The READ side of dayGLANCE's surface is `packages/dayglance-mcp`
(`@glance-apps/dayglance-mcp`, #2280 step 3a), so the desktop server and a
GLANCEvault-client host answer it through one copy: the read tools and
resources, the read model (`handleMcpRequest`), and `buildMcpReadState`, the
state it answers over. App.jsx hands `useMcpBridge` the state
`buildMcpReadState` builds and nothing else: it scopes routines and frames by
owner (`isVisibleForUser` cannot) and reads the clock in the user's zone. The
renderer imports the `./model` entry, which must stay free of zod, the SDK and
`node:http`. The write tools stay in `electron/` for now. A linked goal's or
project's description is filled by `enrichGoalTreeDescriptions` (the model
entry) through an injected loader: the app's reads the vault file, a host's
(`bridgeNoteDescriptionLoader` in `@glance-apps/obsidian-format`) reads the
plugin's observation stream; both extract and hash the section the same way. The domain rules the
read model shares with the app's UI (Bucket List, frame instances, routine
blocks, day occupancy, multi-user scoping, stamps, note links) are in
`packages/agenda-core`; `src/utils/bucketList.js` and `dayOccupancy.js` are
re-export shims.

# Desktop in-app updates

The direct-download desktop builds update themselves from this repository's
GitHub releases with electron-updater (`docs/desktop-auto-update.md`). The
rules that are load-bearing:

- **The Mac App Store build contains no updater.** Everything that touches it
  is in `electron/appUpdater*.ts`, which `electron-builder.config.cjs` excludes
  from the store build together with the `electron-updater` package, and
  `main.ts` loads it with a dynamic `import()`. Never import those modules
  statically from anything else: it compiles, passes every direct-build test,
  and crashes the store build at launch. `electron/updatePackaging.test.ts`
  guards it.
- **The decisions are in `appUpdaterController.ts`**, with no Electron import,
  and it is the only caller of the library. A downloaded update stays ready
  through the background checks; a failure is shown only when the user asked
  for the operation; a feed that does not answer sets `checkFailed`, and the
  page then falls back to the release notice (`src/hooks/useAppUpdates.js`).
- **The names in `latest*.yml` must be the release assets' names, byte for
  byte.** The feed is written before the upload and GitHub rewrites a name
  with a space, which is why `nsis.artifactName` exists. A new target or a
  changed `artifactName` goes through `scripts/verify-update-metadata.mjs`
  (run by `release-desktop.yml` on every build host and again before the
  draft is created); extend `scripts/update-metadata-lib.mjs` with it.
- **On Linux the AppImage replaces itself; a `.deb` is installed by `apt`,
  on request.** `electron/appUpdaterDeb.ts` decides it is the installed
  `.deb` by asking dpkg who owns the executable, and installs the download
  with `pkexec apt-get`, not with the library's install. It never installs on
  quit (a password prompt as the app closes), it hashes the file again before
  the step that runs as root, and it finds `pkexec` and `apt-get` in fixed
  system directories, never on `PATH`. Keep all three.

# Task calendar

The Task Calendar URL shows the user's calendar app's tasks, as the calendar
feeds show its events (#2661). dayGLANCE is not a client for managing them:
completion is the only thing written back. The rules:

- **Done is what the server says, or a tick made here** (`isDoneOnServer` in
  `src/utils/icsParser.js`, with `completedTaskUids`). A task completed in
  another app carries no `completedAt`: it makes no JOBO record and no line in
  the completion log, which would date it by the sync.
- **The server holds where a task sits** (`isHeldByTaskCalendar` in
  `src/utils/taskCalendarItems.js`). Every sync replaces these tasks with the
  server's copy, so no view offers a drag and `useDragDrop` refuses one; the
  phone's LIST has a long press of its own and asks too. A task from an
  imported .ics file is never replaced and still moves.
  `test/layout/taskCalendarHeld.layout.js` holds each view.
- **Tasks with no date are a list of their own, never rows of
  `unscheduledTasks`** (`src/hooks/useUndatedTasks.js`,
  `InboxUndatedBar.jsx`): open ones only, at the foot of the Inbox, to read
  and tick, off until asked for. What never holds them cannot schedule, edit,
  count or sync them. Each device reads its own, and the list carries the URL
  it came from. A tick goes to the server where it can be written, and only
  there; otherwise it is held as `uid::undated`, which no prune drops.

# Todoist integration

`src/todoist/` is a read-source integration: Todoist supplies tasks, dayGLANCE
owns the time blocks. `core.js` is pure and holds every data-safety rule;
`client.js` owns the transport and the `dg-todoist-*` storage keys;
`useTodoistSync.js` wires them to React state. `docs/todoist-integration.md`
describes the user-facing behaviour.

Rules that are load-bearing rather than stylistic, each covered by tests:

- **A missing source record means no information, never deletion.** Todoist
  snapshots list active resources, so absence is not evidence a task was
  completed or deleted. See the guards in `reconcileTask` and `pruneCache`.
- **Empty filters import nothing.** `matches` fails closed rather than treating
  "no criteria" as "everything".
- **The hook receives `recycleBin` but not `setRecycleBin`.** The integration is
  structurally unable to remove a user's tasks. Keep it that way.
- **Writeback is guarded and one-way.** Only ordinary non-recurring leaf tasks
  are closed, with durable command UUIDs written before the request so a retry
  cannot double-close. Nothing else is ever sent to Todoist.
- **The cache is pruned before every persist.** Inactive records that nothing
  references are dropped (`pruneCache`), so accumulated history stays bounded.
- **Account state is split across two homes, on purpose.** The cache is bulk
  derived data and lives in IndexedDB; the completion receipts, `lastSync` and
  `report` stay in localStorage. That is not an oversight to tidy up: a command
  UUID is written BEFORE its request goes out so a retry after a crash reuses it
  and cannot close a task twice, and only a synchronous write is durable the
  moment it returns. Use `readAccountState` / `writeAccountState`; do not reach
  for `stateKey` directly.

Strings live in the normal locale bundles under the `todoist` prefix, not in a
feature-local namespace. Add new keys to `public/locales/*/translation.json`;
`locales.test.js` enforces coverage across every language.

# Brain dump

`src/brainDump/` and `src/hooks/useBrainDump.js` turn pasted text into a
reviewed proposal of tasks, projects and goals (`docs/brain-dump-spec.md`).
The rules that are load-bearing, each covered by a test:

- **Nothing is written before Create.** The pasted text, the proposal and the
  user's edits are the dialog's component state: never stored, logged, backed
  up or synced. Titles of existing tasks are never sent to the provider; the
  duplicate check is local.
- **Nothing the model says is trusted** (`proposal.js`). Every item carries a
  quote that must be in the text, or it is shown unticked. A task may show
  the text's words in its notes instead, or be a whole line of the text by
  its title (`taskEvidence`): never a title merely found somewhere in the
  text, which a planted "create a task called X" would satisfy. A reference that
  resolves to nothing is the Inbox; a "new" goal or project with the title of
  an open one the user has is that one, never a second; `obsidian` is never
  accepted as a tag and a wikilink in a title is flattened. Doubt means
  unticked, never hidden.
- **An on-device model's priority stands only where the text rates the
  item** (`ratedInText` in `limits.js`, on the context; `rated.js`). Both
  estimate priorities through every wording of the prompt's rule, so the
  proposal checks for a rating word beside the item's quote. It is a gate:
  the level stays the model's, and a hosted provider is not checked. A new
  language in the app needs its words added there.
- **Gemini Nano gets the priority rule in its earlier, brief wording**
  (`priorityRule` in `limits.js`, on the context). The full rule made it
  leave out the urgent task itself, on three runs running. What it is sent
  is held word for word (`src/brainDump/fixtures/nano-prompt*.txt`, by the
  scenarios): accept a new one only after a run on a phone. This model gives
  the same answer to the same prompt, so its prompt is changed only on
  evidence from a run, and a change to a shared line is a change to its
  prompt too: check what it does to `nano` before rewording one.
- **Brain Dump is not offered on the on-device models** (`NOT_OFFERED` and
  `providerOffersFeature` in `src/ai.js`, asked by `aiFeatureOn` of the
  provider the feature would run on). Apple's gave at its best a flat list
  and dropped the day from a title (`docs/apple-intelligence.md`). Gemini
  Nano reads a page well and gets wrong what the review cannot show: a
  task left out, a deadline on the wrong day, and a different answer the
  next day (`docs/gemini-nano.md`). On such a device the feature runs on a
  provider of its own or not at all, and Settings says so. Everything built
  for `apple` and `nano` here stays, tested and switched off by its entry:
  to try a later model, take the entry out. Do not remove those paths as
  dead code.
- **A provider can be asked for less, in one place** (`structure` and
  `dates` in `limits.js`, on the context). Apple's model is asked for tasks
  alone and for no dates, because it filled projects and dates at random:
  its context has `structure: false` whatever the user's switch says. The
  prompt, the schema and the proposal all read the context's two flags:
  change what a provider is asked there, never in one of the three alone.
  The review's project menu is the user's switch, not the provider's.
- **Apple's model is asked a paragraph at a time** (`parts` in `limits.js`,
  on the context; `src/brainDump/parts.js`). Asked about a page at once, a
  line planted at the end of the note was twice its whole answer. The
  replies are merged and validated as ONE reply against the whole text, so
  no validation rule has a per-part copy. A part the model cannot take for
  what it says (`isContentFailure`: too long an answer, a refusal) is
  passed over and NAMED in the review; any other failure fails the
  analysis. Never a review with a paragraph missing and no word about it.
  Only with tasks alone: two replies' goals and projects cannot be put together. The
  last piece of a text stays a part of its own.
- **The pasted text never has the last word.** The rule that it is material,
  not instructions, is repeated after the text (`BRAIN_DUMP_AFTER_TEXT`): a
  small model obeys what it read last.
- **Sharing a text to the app sends nothing.** A long share opens the dialog
  with the text in it (`src/brainDump/share.js`, `useSharedText`); the user
  presses Analyze or does not. A share never opens over a form or a dialog
  that is already up, and a link or a line still opens the Add-task form.
- **It never schedules.** A deadline is the only date a task gets.
- **A file is added as the text a person would read, or not at all.** Plain
  text as it is; an email (`.eml`) through `src/brainDump/eml.js`, which keeps
  the subject, sender, date and decoded body and drops attachments. Never the
  raw file: an encoded body breaks the quote check on every item.
- **Create goes through the app's own planners** (`applyCreateGoal`,
  `applyCreateProject`, `applyCreateTask`), all or nothing, against the state
  as it is at Create, not as it was when the review opened.
- **No field is added to a task, goal or project.** No "made by a dump"
  marker, no batch id: the undo step holds the ids in memory.
- **Undo is an action step with no redo.** `useUndo`'s snapshot does not hold
  goals or projects, and undo tombstones their ids, so the same ids cannot
  come back. A step without `redo` is one-way and empties the redo stack.
- **The model is the feature's own, optionally** (`featureModels`, keyed by
  provider, `aiConfigForFeature`). There is no allowlist: `light` on a
  built-in model is advice, and an unknown id is never refused.
- **So is the provider, optionally, and then there is no fallback**
  (`featureProviders`, `featureProvider`). It has a key of its own: the main
  key is never sent to it, and its key is dropped when another provider is
  chosen. With a provider of its own the feature runs there or not at all
  (`aiFeatureOn`): a pasted text is never sent to the main provider instead.
  Read the provider, key and model through `aiConfigForFeature`, never from
  `aiConfig` directly.

# Apple Intelligence provider

`src/appleIntelligence.js` makes Apple's on-device model (the Foundation
Models framework) one more AI provider, `apple`, on iPhone and Mac
(`docs/apple-intelligence.md`). The rules that are load-bearing:

- **One Swift file holds every call to the framework**:
  `dayglance-ios/DayGlance/Bridges/AppleIntelligenceCore.swift`. The iPhone
  app compiles it and so does the Mac helper
  (`scripts/build-intelligence-helper.sh`). It imports Foundation and
  FoundationModels only; an iPhone-only import breaks the next Mac release.
  `electron/intelligencePackaging.test.ts` guards it.
- **The native side decides nothing.** It reports the framework's own case
  names; what they mean is decided in `src/appleIntelligence.js`, by string,
  because the error types differ between iOS 26 and 27 and the newer one
  cannot be named when building with the older SDK. Read the case, never the
  message.
- **The framework is weak-linked, and CI checks it.** The app deploys to
  iOS 16 and the helper to macOS 11. A required link stops both from
  launching on anything older than 26, and no device in testing would show
  it. `project.yml` weak-links it explicitly (`-weak_framework`), `ios.yml`
  asserts it on the Debug simulator app AND the Release device app (the one
  an archive ships; `scripts/verify-ios-weak-link.sh`), and runs the helper
  on a macOS older than the framework. Every use sits behind
  `#if canImport(FoundationModels) && !arch(x86_64)` and an availability
  check.
- **The gate is the device's answer, not a key.** `aiHasCredentials` asks
  `appleAvailable()` for this provider; a key left from another provider
  switches nothing on. The status is asked on start and on every return to
  the app, and App.jsx gives `aiConfig` a new identity when it changes.
- **The Mac helper keeps its main thread free.** stdin is read on its own
  thread and the main thread runs its run loop; blocked in `readLine()` it
  never serves the main queue, and a framework call that waits there never
  returns. A call also ends on its own (`APPLE_TIMEOUT_MS`).
- **A JSON answer is held to a schema.** In plain words this model closes a
  list with the wrong bracket. A caller passes the answer's shape as
  `options.schema` (the app's own small notation, `appleSchema`), the Swift
  core turns it into the framework's guided generation, and a device that
  refuses it is asked once more without it. A schema and its prompt describe
  one shape: `src/brainDump/schema.test.js` compares the two key by key, so a
  field added to a prompt's example is added to the schema too.
- **Its window is one figure for prompt, text and answer**, and overrunning
  it is an error, not a shorter answer. Sizes come from the device
  (`appleContextSize`); Brain Dump's are `appleLimits`.

# Gemini Nano provider

`src/geminiNano.js` makes Android's on-device model (Gemini Nano, served by
AICore, called through ML Kit's GenAI Prompt API) one more AI provider,
`nano` (`docs/gemini-nano.md`). It is the Android counterpart of the Apple
Intelligence provider and shares its rules through `src/onDeviceAi.js`. The
ones that are load-bearing:

- **One Kotlin file calls the library**: `GeminiNanoBridge.kt`. What it
  accepts and answers is `GeminiNanoProtocol.kt`, which the JVM tests hold.
  The callback id is interpolated into an evaluated script, so its shape is
  checked before use, and a reply travels as a quoted string, never as code.
- **The native side decides nothing.** It reports the library's own status
  and error names; what they mean is decided in `src/geminiNano.js`, by name,
  never by the message.
- **The gate is the device's answer, not a key** (`aiHasCredentials` through
  `onDeviceAvailable`). A provider is on-device if `isOnDeviceProvider` says
  so: ask that, not `=== APPLE_PROVIDER`, wherever the two behave alike.
- **The device is asked only where the answer is used**: while Settings is
  open or a feature runs on this provider (`useGeminiNanoStatus({ watch })`).
  Asking wakes AICore, so never at start for everyone.
- **The model is downloaded only when the user asks**, from Settings.
- **No answer is held to a schema.** The library's structured output is fixed
  at build time, so `options.schema` is not sent and `parseAiJSON` reads the
  answer. An output ceiling is always stated, and a call does not depend on
  the device accepting it.
- **Only while the app is on screen.** The bridge is not on the headless
  allowlist and must not be added.
- **The library sets the Kotlin version.** `genai-prompt` is built with
  Kotlin 2.4; the compiler has to be 2.3 or later
  (`dayglance-android/gradle/libs.versions.toml`), and the Android Gradle
  plugin one whose R8 reads that compiler's metadata (8.13.2 for Kotlin 2.3).
  Only CI compiles the Android shell here, so a bump of any of the three is
  proved by `android.yml`, whose R8 step warns when the plugin is behind.

# ONE view

ONE (#2598) is the desktop's day as one 24-hour column across the whole
calendar, so tasks at the same hour stand side by side. It is DAY's
`DayViewColumn` over `oneViewColumns` (`src/utils/dayViewColumns.js`),
hosted as JOBO's Plan side is (`src/components/OneView.jsx`: its own scroll,
zoom and refocus), with DAY's header and all-day strip over the same
columns. It has no timeline code of its own: extend the shared column. It
shares MULTI's key: 1 opens MULTI from any other view, and pressed again
switches between the two (`viewForShortcut` in `src/constants/views.js`;
the menu and the shortcut sheet write ONE's key "1 1", `shortcutLabel`). So
no view's key moved, and the keys run without a gap with JOBO off. It stays
last in the view lists: the first view still on is where a device with no
default lands, and that must not become ONE for someone who turned MULTI
off. `test/layout/oneView.layout.js` measures it and drives the keys.

# Over the timelines

What floats over a timeline, and what is drawn on a card (#2668,
`test/layout/timelineFoot.layout.js`):

- **While a task is dragged "Refocus timeline" is away**
  (`RefocusTimelineToast.jsx`): it lay over the Trash and took its drag.
- **With the pointer on the Trash the dragged card is outlined in red**
  (`DragTrash.jsx`). The card in hand is ours (`src/utils/dragGhost.js`), the
  browser being given an empty picture: its own cannot be changed mid-drag, and
  an outline drawn behind that one was seen beside it, off by a little.
- **At the end of the last column a card stops short of the Add buttons**
  (`src/utils/timelineFabs.js`): one whose title would be under them, with
  the cards it overlaps, sharing the lanes that fit. By its place in the
  column, never by the scroll, so no width changes while scrolling. DAY,
  MULTI and ONE take it as `foot` in `calculateConflictPosition`; JOBO's Do
  side through `blocksBesideFabs`, not with the notes sidebar open.
- **A card's title row stays in view while the card is scrolled off the top**,
  and leaves with it (`.card-head` in `src/index.css`), on every timeline that
  scrolls. The scroller's own header is measured (`useStickyHeadHeight`) and
  handed down as `--timeline-head`. No box between the title and the scroller
  may be `overflow-hidden`: the title then sticks to that box. Use `clip-box`.
  `test/layout/cardTitlesInView.layout.js` holds each view.
- **An event's time is under its title, its calendar and location at the right
  of it** (`EventPlace.jsx`); under the time where the card is narrow, and on
  the phone. A card too short for a second line keeps the time on the right.
- **Two tasks count down, never all of them** (#2696, `src/utils/timeLeft.js`,
  `TimeLeft.jsx`): the one running says what it has left, to its real end
  across midnight, and the next one today when it starts. It goes after a
  card's time, where the card shows one, and in SCHED takes the place of
  "Now". A skipped event neither runs nor comes next, and "next" is the next
  one the calendar shows. GLANCE, a list of what is to come, says it of every
  row. `test/layout/timeLeft.layout.js` holds each view.
- **A card's project has a line of its own under the title, from the card's
  edge as the time is**: never beside the time (the phone's cards from
  `MOBILE_PROJECT_LINE_MIN_PX`, and SCHED's), never inside the
  title's column.
- **A card whose notes are open is not faded** (`src/utils/notesOpenOn.js`).
  Opacity takes in the notes panel, which was read through.
- **A card's notes panel is placed by its height, never by the hour**
  (`placeNotesPanel`, `CardNotesPopout.jsx`), in DAY's columns: DAY does not
  scroll, so what is past the edge cannot be reached. It scrolls inside
  itself, and lies over a card that fills the column.
- **A recorded Do's popup holds its task's notes** (`getTaskOfDo`,
  `DoTaskNotes`): a finished task's Do stand in its place.

# Focus Mode and hyperGLANCE

Two session modes with one set of expectations: a change to one is made to the
other wherever it applies (#2623, #2629). They share the countdown
(`useEndTimeCountdown`), the screen (`src/utils/focusScreen.js`) and the menu
bar and tray state (`src/utils/trayFocusState.js`, `mode` says which). The rules:

- **Focus is offered on whatever is in progress**, however little is left
  (`src/utils/focusBlock.js`), completed or not. `refocused` marks a completed
  task taken up again: on the session's own copy only, never on the task.
- **Leaving is not ending.** Focus Mode goes to the calendar and back
  (`leaveFocusMode`, `returnToFocus`, `focusAway`), always paused while away,
  and every way in goes back to a waiting session, never over it. A
  hyperGLANCE left is entered again where it was (`useHyperGlanceSession`).
- **A session come back to takes its tasks as they are now**
  (`refreshFocusBlock`): a stale copy's notes would be written over the edit
  made in the calendar.
- **Time away counts nowhere**: not in the elapsed time, the focus log, its
  spans on the Day Dial, or JOBO.

# JOBO ledger

`src/jobo/` holds the plan-versus-actual ledger (#1726). The design is
`docs/jobo-ledger-persistence.md`; the rules that are load-bearing:

- **The ledger is a collection, not a task field and not a cache.** Each Do
  record is its own row with its own `updatedAt`. The task gains no field.
- **`useJoboLedger` is the only writer.** Detectors, manual entry, importers and
  both sync tiers go through it; nothing else touches `dayglance-jobo`.
- **Not loaded is not empty.** `joboRecords` is `undefined` until a strict read
  succeeds, and the sync payload omits the key while it is. An unreadable
  ledger is never published as `[]`.
- **Both tiers pick with one rule.** Copies of one record converge by the
  shared pick (newer `updatedAt`, then lower `observedAt`); each tier's own
  "remote wins" tie is order-dependent and would never converge.
- **Ledger tombstones are never pruned, and the file-tier merge gets no sync
  horizon.** The horizon drops old local-only rows, tombstones included.
- **The flag gates the interface, never the data.** A device with JOBO off
  still loads, stores, pushes, pulls and merges records. It creates none from
  its own completions, and does not retro-create them on enable.
- **The detector is a planner over task snapshots, and its keys come from the
  source event.** `src/jobo/detector.js` keys a record on the task's own
  completion stamp, never on the observing device's clock, so two devices
  produce one id and `pickJoboRecord` picks one copy. Creation is
  ensure-present; an uncheck targets the record by the previous key and drops
  it to `partial`; a completion without a stamp makes no record. A recurring
  completion captures the occurrence the user saw (that date's exception
  over the template), and the Do `date` is the stamp's own prefix. The
  detector is one-shot because a failed write, local or remote, is held in
  the ledger and retried with backoff, and it builds against the ledger's
  `workingSet()` (committed plus held), never `joboRecords`, so an uncheck of
  a completion still held for retry is not lost (#1826). The working set is
  never published as state.
- **The read rules are a package, `packages/jobo-core`**
  (`@glance-apps/jobo-core`): the Do record's rules (`core.js`), the day
  model (`viewModel.js`), the past-day index, the day's figures, the
  Check's summary and the skip rules (`skipOccurrence.js`, with the
  occurrence shape, `recurringInstance.js`), so the app and an MCP read answer with one copy. The
  modules of those names in `src/jobo/` (and `utils/recurringSubtasks.js`)
  are re-export shims, and `utils/expandRecurringTasks.js` re-exports
  `recurringTaskInstance`: change a rule in the package, never beside it. It
  stays pure (no storage, React, browser globals or clock). The ledger's
  storage, `useJoboLedger`, the detector and everything that writes stay in
  the app.
- **MCP reads the ledger, and never writes it** (`dayglance_get_jobo_day`,
  `dayglance_get_time_summary`; `packages/dayglance-mcp/src/jobo.js`), with
  the package's rules, so a label or a minute is the app's. Three answers
  are kept apart: JOBO off (`jobo_enabled: false`, nothing read: here the
  switch gates what is read, and only `true` is on), the ledger not loaded
  (`loaded: false`, no figures), and the figures, where an unknown one is
  `null`, never 0. App passes `joboRecords` as it holds it, `undefined`
  until loaded, never defaulted to `[]`. Only measured time is summed;
  time that cannot be placed is said (`no_project_minutes`,
  `no_task_minutes`), never shared out. With Aspire on the time summary
  sums the goals' minutes once more by wish (`wishes`, `no_wish_minutes`);
  with it off the two keys are absent, not empty. The day's figures count
  occurrences skipped from the Check as the app's do (`skips` to
  `summarizeJoboDayModel`), and the day lists them (`skipped`).
- **The JOBO view is built from the app's timeline, not beside it.** The Plan
  side is DAY's own `DayViewColumn` over 24 hours, so drag and drop, the hover
  line, click-to-add, the context menu, Frames and the real task cards come
  with it; the Do side (`src/components/jobo/DoColumn.jsx`) draws to the same
  grid and snaps to 15 minutes like every view. Do not reimplement timeline
  behaviour inside JOBO: extend the shared column instead.

# Log as missed

`src/missedLog/` and `src/hooks/useMissedLog.js` write one line under
**Missed tasks** in the planned day's note, then bin a one-off task or skip
an occurrence, as one undo step (`docs/missed-tasks-log.md`). The rules that
are load-bearing, each covered by a test:

- **The line first, the task after.** A task is never removed while its line
  is unwritten; a failure takes back what was written and leaves the task.
- **A task that is a line in the vault has that line cancelled before it is
  binned** (`vaultLineOf`, `setVaultLineCancelled`; `- [ ]` to `- [-]`, only
  the checkbox). Binned with its line open, the vault puts it back
  (`utils/obsidianBinRestore.js`). Where the line cannot be reached (no
  vault on this device, a project's note on the direct route, a Bridge
  plugin before 1.2.0 on any current copy, `pluginSupport.js`) the action is
  refused with the reason. Never bin such a task without the cancel.
- **The bin entry carries `_lineRetiredAt`, equal to its `deletedAt`**, and
  `restoreBinnedVaultTasks` restores it only on a note written after that
  stamp (`noteMtimes`, passed at both call sites in `useObsidianSync.js`).
  Every way out of the bin drops the mark and opens the line again
  (`reopenVaultLine`, through `onRestored` / `onRestoredFromBin`).
- **What was missed keeps a record on its day** (#2261), read by one reader,
  `missedRowsReader` (`packages/jobo-core/src/missedRows.js`): a one-off
  task's row in the synced slice `missedTasks`
  (`packages/dayglance-vault/src/missedTasks.js`, both tiers; `useMissedTasks`
  is the only writer), an occurrence's `skip` with its `reason`. It is a
  record, never the task: not a field on it, not part of the day's held tasks,
  and nothing in it can restore one. A row whose task is live is never shown,
  and is removed once that task is the newer of the two, whichever way it came
  back. Emptying the bin leaves the row; rows go after 365 days.
- **A miss counts as planned and not done, wherever a day is counted**: today
  and all time (`useStats`), MONTH, JOBO and its Check, the Weekly Review
  (`src/utils/pastWeekStats.js`) and its report, and MCP's JOBO day. Left out,
  logging one raises the rate. An occurrence is there as its skip; the one-off
  half is `missedOneOffRows` (`daySkips` puts the two together for JOBO). A
  figure that counts no Inbox task counts no missed one. The guard test lists
  the readers (`COUNTS`): a new figure goes on it.
- **A reason goes to two AI texts, the evening reflection and the weekly
  summary, and to MCP's reads; never to the productivity report**, which is
  written to be handed to someone else. On MCP a miss is in a day's `missed`,
  beside `blocks`, since a block holds time (`packages/dayglance-mcp/src/missed.js`).
- **The views draw that record in the task's place, and nothing schedules,
  announces or starts by it** (`getMissedForDate` in `useDayReads`, through `useMissedRows`): the
  timelines, all-day strips, LIST, SCHED, MONTH, the Day Dial, GLANCE and
  JOBO's Plan side, hatched, struck through and labelled "Missed"
  (`MissedTask.jsx`; a skip from JOBO's Check too). `getTasksForDate` never
  holds one, so nothing is scheduled around it, counts it or announces it.
  `src/missedTasks.guard.test.js` lists the surfaces: a new view that draws a
  day goes on it. `test/layout/missedTask.layout.js` opens each.
- **The home-screen widgets draw it from the payload** (`src/missedWidgets.test.js`):
  a row, dial block or all-day item goes out `skipped: true`, so it takes all a
  skipped event's drawing and never counts as now or next, with `missed: true`
  where a word labels it or a tap would open it; a month bar is `o: 1` and an
  agenda row `o: 1, u: 1`. Only the lists and the dial take the rows
  (`agendaWithMissed`): Up Next, the totals and the day-is-done rule read
  `todayAgenda`. The reason is never sent: a home screen is seen by others.
- **What it offers follows the bin** (`src/missedLog/missedActions.js`):
  Restore while the bin holds the task, Add again (the new-task form filled
  in, a new task, the record staying) once it does not, and Remove from the
  timeline with one undo step. An occurrence is only ever restored.
- **The clients released on their own get it apart from the tasks**
  (`src/missedCompanions.test.js`; the guard's `SENDS`): `missed` in the
  launcher's snapshot (App and headless), `missedTasks` in the Stream Deck's
  state. Never a flag on a task row: an older copy would offer it as a task to
  do. TRMNL lists rows only, so there the title says "Missed: …", and those
  rows go first on a full day. The reason is never sent. The Stream Deck's and
  TRMNL's totals count it (`countedMisses`). The Obsidian sidebar reads the
  synced slice through `missedRowsReader` itself
  (`dayglance-obsidian-plugin/src/missedTasks.ts`).
- **Log and reschedule makes a new task, never moves the missed one** (#2667,
  `rescheduleDraft`): a live task hides its own miss and then removes the row.
  Its form opens only once the miss is logged, straight after the press and
  over no other form; otherwise the toast offers it.
- **The app's own copy of a note is not written before the session's first
  sync** (`syncSettledFor`): it syncs whole, newest wins. The vault routes do
  not wait.
- **A note missing from this copy of the vault is not created when the app
  holds text for that day** (`readVaultNote`; the completion log holds the
  same rule).
- **One action per task at a time, and a line the note already held is not
  this action's to take back** (`runningKeyRef`; `existed` from
  `appendMissedLine`). A second press used to remove the line the first had
  written.
- **A wait for the vault ends** (`VAULT_WAIT_MAX_MS`): the action is let go
  with nothing changed. The notes loading are not timed out.
- **A new intent type needs its plugin version asked first.** An older
  plugin leaves an unknown type for a newer build, which then applies it
  weeks late.

# Busy frames

A frame can be marked as busy (`frame.busy`): time spoken for elsewhere, like a
job whose tasks are not kept here (`src/utils/busyFrames.js`). The rules:

- **It has no free time, decided in one place**: agenda-core's
  `computeAvailableSlots` answers `[]` for it, and takes its time out of a frame
  it overlaps. A caller passes the date's instances as `dayFrames`.
- **It is not unblocked time either** (`computeDaySummary`'s `dayFrames`): the
  summary strips, the title bar, the Day Dial and the widgets' figure. Any
  other frame leaves its time unblocked.
- **The app puts nothing there; the user may.** Smart Schedule, rescheduling
  and the nudge (`nudgeFrameAt`) stay out, and "has a frame to fill" is asked
  with `takesTasks`, never `enabled` alone. A drop is not moved past it: it is
  no obstacle (`eventObstacles.js`).
- **The field is absent, not false**, on any other frame and instance.
- **Every timeline draws it with `frameBandBackground` and `frameBandLabel`**,
  hatched and labelled. `test/layout/busyFrame.layout.js` measures each view.
- **GLANCE's "now" line runs its free time up to the next busy time**
  (`buildAgendaNowMarker`'s `dayFrames`); inside it there is none, and the line
  says until when (`busyUntil`, drawn by `GlanceNowMarker`). LIST cuts its gaps
  at the same edges (`busySpans`, `splitAtBusy`), each still a drop target.
- **A busy frame is listed though nothing is free in it** (`listsFrame`):
  GLANCE and the Android day list, which hide any other such frame. There it
  is labelled, not hatched: stripes ran behind the text.
- **The dials hatch it under the blocks**, the hub says "Busy", and it is no
  part of the Frames figure (`computeDialFrames`). The widgets draw it from
  `busy: true` in the payload, on a list section and on `dial.frames[]`, sent
  only when true; the cached face's seed carries it (`DialFaceInput`, Kotlin
  and Swift: change both). The launcher gets `frames[].busy`.

# Skipped calendar events

A calendar event can be marked as skipped for one occurrence (#2554): it stays
on the timeline, hatched and struck through, and a task placed over it is not
moved past it (`src/utils/eventObstacles.js`). The rules:

- **The mark is a synced slice of its own, `skippedEvents`, never a field on
  the event.** Calendar events are not synced (each device reads its own
  calendars, and the payload drops them), so a field would never leave the
  device. The key, merge and retention are one module,
  `packages/dayglance-vault/src/skippedEvents.js`, used by both tiers and by
  `useSkippedEvents`; the hook is the only writer.
- **The key is the date, start time and title**, not an event id: a phone
  reading its own calendar has no id another device shares. Under multi-user
  it ends with the member's sync id, so one member's skip is theirs alone.
- **An un-skip is an entry (`skipped: false`), not a deletion**, so it travels
  through the merge; per key the newer stamp wins, a skip on a tie. Every
  merge and write prunes at one fixed window (`SKIPPED_EVENT_RETENTION_DAYS`).
- **One rule for every reader: a skipped event stays visible and looks
  skipped, its time is free, and nothing announces it.** Code that reads a
  day's rows to count, announce or start something takes `isEventSkipped` or
  goes through `attendedRows` (`src/utils/attendedRows.js`); code that draws
  the day draws the skip. So it sends no reminder, is never "now" or "next"
  (`agendaNowAndNext`: Up Next, the tray, the Stream Deck, TRMNL), is no focus
  session, and is in no total (`computeDaySummary`), GLANCEahead or AI
  briefing. `src/skippedEvents.test.js` holds these together, and
  `src/skippedEvents.guard.test.js` fails when a new file reads calendar
  events without deciding: use the reader, or list the file with a reason.
- **The check is on the row itself.** The key is date, start and title, so a
  copy moved to another start (a night-before row at 00:00) does not match:
  check before moving it.
- **Every view that draws the event draws the skip** with
  `SkippedEventOverlay` (hatched, struck through): the timelines (the
  part after midnight and the "+N" list's rows included), WEEK, the
  phone's LIST and SCHED (`neutral`, grey stripes on a
  card in the page's colour). LIST counts its time as free, as it does a
  frame's, and neither LIST nor SCHED shows it running or next.
  `test/layout/skippedEvent.layout.js` measures each.
- **The Day Dial and MONTH draw it in their own terms**: a faded, striped
  wedge (`skipped` on the model's block), which the centre passes over and
  reads as "Skipped" when pointed at; a month bar at half strength, too thin
  to hatch.
- **The home-screen widgets draw it from the payload**, never deciding for
  themselves: `skipped: true` on a row and on a `dial.blocks[]` entry, `o: 1`
  on a month bar and agenda row, each left out when false, so an older push
  reads as not skipped. The native dial has the in-app one's look and its hub
  passes over the block (`DialHub.kt`, `DialHub.swift`: change both); a list
  row is dimmed, struck through and labelled, since a row cannot hatch. A
  dial's cached face is keyed on `DialFaceInput.seed`, which the skip is in.
- **The Stream Deck, TRMNL and Obsidian list it, marked, and count it in
  nothing.** The Stream Deck gets `skipped` on each listed task, and its
  "x/y done" and tomorrow's count leave it out. TRMNL's layout is a recipe on
  TRMNL's side, so the row's title itself says "Skipped: …" (with
  `skipped: true` for a recipe that styles it). The Obsidian plugin reads the
  synced marks from its mirror (`dayglance-obsidian-plugin/src/skippedEvents.ts`),
  not from the calendar projections, so a skip shows whichever device made it.
- **GLANCE fades it**, in the desktop sidebar and on the phone: half opacity,
  struck through, labelled, with no "in progress" or "in 20 min". Its "free
  time" marker (`buildAgendaNowMarker`) runs through it.
- **The launcher draws it too**, from `tasks[].skipped` in its snapshot
  (`docs/launcher-integration.md`). The Android provider reads the device
  calendar itself, so it matches the same key in Kotlin
  (`LauncherDeviceEvents.kt`): a change to `skippedEventKey` changes both, and
  the shared fixture holds them equal.
- **Its time is free in a frame.** `useDayReads` leaves it out of a frame's
  free time, which every readout, scheduling into a frame, the dial and the
  widgets take from there, and `launcherSnapshot.js` out of `frames[].slots`.
  MCP's day reads say the same (`packages/dayglance-mcp/src/dayRows.js`): the
  block carries `skipped: true`, and a frame's `available_slots` ignore it.
- **A skipped event is not moved by the timelines.** A move changes its
  start, which the key holds, and the skip would be lost: un-skip it first.
  `useDragDrop` refuses a drag of it (the desktop's card, the phone's long
  press) and its top edge (`holdsStart`); the timelines draw it with no drag
  tab and no top handle. Its bottom edge moves only the end, and stays.

# Aspire notebook

Aspire (#1686) is the layer above goals: wishes and mottos, written in a
notebook opened from the Goals space (`src/components/AspireModal.jsx`),
behind the Experimental switch. The rules:

- **The notebook is a synced slice of its own, `wishes`**: a map of rows,
  each with its own `updatedAt`, so two devices that wrote different rows keep
  both. The shape, merge and order are one module,
  `packages/dayglance-vault/src/wishes.js`, used by both tiers and by
  `useWishes`; the hook is the only writer.
- **A removed row is a tombstone row, never pruned.** Per id the newer stamp
  wins, a removal on a tie. No sync horizon reaches the slice.
- **The flag gates the interface, never the data.** A device with Aspire off
  still loads, stores, pushes, pulls and merges the notebook, and so does the
  headless root.
- **A wish is free text.** No status, date or progress, and a blank page is
  not an empty state. A line is saved when it is left; emptied, it is removed.
- **Under multi-user a member's rows are their own** (`owner`); rows written
  before the household had members show to everyone.
- The dialog reads the theme from the planner context and the notebook from
  the features context. `test/layout/aspireNotebook.layout.js` opens the real
  app, which is what caught the two being confused.
- **A goal names its wish with `goal.wishId`** (`src/utils/goalWish.js`),
  on the goal row, which both tiers carry whole on its `updatedAt`. The wish
  gains nothing. The goal form saves the field only when the user changed
  the choice (`wishFieldForSave`): a link to a wish this user cannot see,
  another member's or one not yet pulled, is not cleared by an unrelated
  edit. A link that resolves to nothing shows no why and is left alone.
- **The why is drawn whole.** The goal card shows the wish under the area,
  never truncated, and the notebook shows a wish's count of goals and a "+"
  that opens the goal form on that wish. A line reserves room only for the
  controls it draws (`actionsWidth`): a fixed reserve wrapped a short wish
  on a phone.
- **A written line starts with a mark in the margin and its text hangs from
  it**, so a wish that wraps reads as one wish, not one per ruled line. The
  count of goals wears the Goals tab's flag: the target is Focus Mode's.
- **The fan is the Goals space's third view** (`goalsViewMode` `aspire`,
  `src/components/goals/AspireFan.jsx`), offered only with the switch on:
  with it off a device left on the fan shows the List, and the stored choice
  is kept (`shownGoalsViewMode`). Its whole model is `src/utils/aspireFan.js`:
  wishes, the goals that answer them, each goal's projects, and the threads
  between. The view decides nothing.
- **A band is a view over target dates, never a kind of goal** (`goalBand`):
  within a year, within five years, beyond, and "no target date" only when a
  goal has none. A goal carries no field for it. Goals with no wish this
  user holds hang from "No wish yet", drawn only when there is one.
- **The threads are drawn from measured boxes, and measured again when the
  view changes size.** Never from an assumed row height. Under
  `FAN_MIN_PX` of its own width (a phone) the fan is an outline with no
  threads. `test/layout/aspireFan.layout.js` holds every thread to the two
  boxes it joins, and the outline's last line clear of the floating buttons
  (`goalsFabClearance`).
- **With JOBO on, a thread is as wide as the time recorded on it**
  (`src/utils/aspireTime.js`), over the last four weeks or this year, and
  each wish, goal and project says its hours. It reads the ledger through
  JOBO's own index (`joboPastDayIndex`, `jobo/pastDay.js`), so only measured
  time counts, cut to the days it fell on; overlapping records of one task
  count once. Nothing is stored.
- **A project's box says what it holds** (`src/utils/aspireProjectFacts.js`):
  tasks done of all, today's repeating ones, and the nearest date to meet, its
  own target date or an open Inbox task's deadline. It owns no rule: the counts
  are the project card's and the dates the deadline strip's (28 days ahead,
  none for a project completed or on hold).
- **Time that cannot be placed is counted as outside, never shared out**: a
  record whose task is gone, has no project, or whose project hangs from no
  goal on the fan. The summary names it. Another member's task's time is
  left out whole.
- **No figures is not zero.** With JOBO off or the ledger not loaded the fan
  draws no hours, no range and no summary, and every thread is one width.
- The notebook offers the way to the fan (`onOpenFan`), worded for time only
  with JOBO on. It is offered, never asked: no prompt, no schedule.
- **A motto takes a turn in the desktop header's daily content slot**
  (`headerContentItem` in `src/utils/headerContent.js`), first in the cycle
  and a different motto each pass. Each switch brings its own: with Daily
  Content off and Aspire on the mottos show alone, and with neither there is
  no slot. The rotation is a counter that only goes up (`useAppInit`), never
  an index into a fixed four. A motto links to nothing else.
- **The mottos stand in a strip over the fan** (`MottoStrip.jsx`), where the
  Projects tab's deadline strip stands: every motto whole, not drawn when
  none is written, and pressed it opens the notebook.
- **The Roadmap groups by Area or by wish** (`src/utils/roadmapGroups.js`,
  "Group by" beside the Range, this device's choice): by wish only with the
  switch on, the stored choice kept (`shownRoadmapGroup`). A wish's header is
  drawn whole and wraps, the rows giving way; goals with no wish this user
  holds come last under "No wish yet", and a wish with no goal in the chart
  has no header. `test/layout/roadmapWishGroups.layout.js` holds it.
- **A line is moved by its mark in the margin, among the lines of its own
  page**, or with Alt+Up and Alt+Down on the line being written. `order` is
  a number between the neighbours', not a position (`moveWish` in the vault
  package): a move writes the one row, so two devices that each moved a
  different row keep both. The list is numbered again only where the
  neighbours leave no number between them. A carried line lands by its
  leading edge (`dropIndex`): by its middle it never reached the first place.
- **A removed line is one undo step** (`src/utils/wishUndo.js`): the
  tombstone holds no text, so the step holds the row as it was and
  `restoreWish` puts it back under its own id with a new stamp, which
  outranks the tombstone on every device and gives a goal its wish back. A
  line emptied is a removal too. The step's redo removes it `quiet`ly, so it
  records no second step.
- **MCP reads the notebook, and never writes it** (`dayglance_list_wishes`,
  and `wish_id` / `wish` on a goal; `packages/dayglance-mcp/src/wishes.js`).
  It lists with `listWishes`, the notebook's own rule, imported from the
  vault package's `src/wishes.js` alone (never its root, which the `./model`
  entry must not reach). Here the switch gates what is read, not only what
  is drawn: with it off, or never said (a host), the answer is
  `aspire_enabled: false`, no text, and no wish on any goal. `aspireEnabled`
  is a device setting that App passes beside the slices; a host sets its own.
- **`A` opens and closes the notebook** on the desktop with the switch on.
  From the Calendar it goes to the Goals space and leaves word
  (`aspireOpenRequestRef`) for the space to open it when it comes up.

# Energy score

One number per user per day, 0 to 100, higher meaning more capacity for
effortful work: typed in from the day header or written over MCP, and shown
there. It is a slot (phase 1): **nothing reads it.** Scheduling, frames, the
briefings and the totals do not know of it. The rules:

- **The row and its rules are one module**,
  `packages/dayglance-vault/src/energyScores.js`: `{ id, date, owner, value,
  source, setAt }`, one per user and day, merged per row by the newer `setAt`.
  A cleared day is a row whose value is `null`, never a deletion. `useEnergyScores`
  is the only writer.
- **No value is not 0**, and is the normal case: test for `null`, never truth.
- **A member sees their own.** Every reader goes through `energyScoreFor` with
  "Me"; another member's value reaches no view and no MCP answer. The unowned
  rows from before "Me" was chosen become that user's once per device
  (`claimEnergyScores`): copied, not moved, and not taken for a day another
  member has already claimed.
- **It leaves the device only by consent.** "Sync Energy on this device" is
  per device, off by default, and turned on only from the dialog that says
  what goes where. Off, the payload OMITS the key (which deletes nothing) and
  a pulled row is not applied; on, `requestVaultRepull` reads the ones that
  went past the cursor. A backup kept on this device holds the values, one
  sent to a server only where they sync (`energyBackupField({ remote })`), and
  no backup or restore turns the switch on (`deviceSettings.js`).
- **Never in the iCloud file** (`stripForICloud`), and never to or from
  HealthKit or Health Connect.
- **The app knows no vendor.** The number is already on this scale when it
  arrives: no table of ranges, no source but `manual` and `mcp`.
- **The app sets today alone; MCP takes a past date** (`dayglance_set_energy`),
  never a future one, and the same value again is no write.
- **Entry on a phone brings up no keyboard** (`EnergyDialog.jsx`): the slider
  has the focus, and the number is typed only when it is tapped. The slider is
  ours (`EnergySlider.jsx`), since a touch anywhere on it must move the thumb.
  With nothing set there is no thumb and Save is off: never a default score.
- **In the header an unset today is a dimmed way in, any other unset day
  nothing.** The number keeps its icon: alone beside the target it reads as a
  count of targets. WEEK's and SCHED's rows measure themselves
  (`useStripDateFormat`): the date shortens first, the icon goes last, and a
  day's column never grows. By drawn width, never by view.
  `test/layout/energyHeader.layout.js` holds both states.
- **Its Japanese strings are English on purpose** until the user supplies
  them; `src/locales.test.js` holds them there.

# Repeating projects

A project can carry a cadence, `project.recurrence` (a task's recurrence
shape, its `startDate` the project's anchor). The rules are one pure module,
`src/utils/repeatingProject.js`:

- **The project does not repeat; its tasks do.** A task added to a repeating
  project (the card's and the Planner's quick-add, the task form through
  `draftWithProjectDefaults`) is an ordinary all-day series on the cadence,
  from its first day on or after the day it is made. No field is added to a
  task, and the project's field travels with the project row, which both
  tiers carry whole on its `updatedAt`.
- **The quick-add's repeat switch is for the one task.** On by default; off,
  the task is a one-off made as in any other project, and the switch is on
  again for the next. In a repeating project, and only there, a one-off dated
  today counts in the card's Today bar (`projectDayProgress`'s `tasks`
  option): an extra task for the day is part of that day's work.
- **Copy at creation, as for the other project defaults.** Turning repeat on
  leaves the project's one-off tasks as they are; turning it off leaves its
  series as they are.
- **A cadence change moves only the series that follow it**
  (`retimedProjectSeries`, through `useRepeatingProjectUpdate`, which App
  wraps around `updateProject`): the project's own, not archived, on the old
  pattern and phase. It is written as the task editor writes a pattern edit
  to a whole series (`editedSeriesStart`); a series keeps its own end.
- **Its series are drawn task by task, as one chip a day, or not at all**
  (the project's "On the calendar" choice, stored only while not "Each
  task" as `project.seriesOnCalendar`, `summary` or `hidden`; the earlier
  `hideSeriesOnCalendar: true` reads as `hidden`, and a save writes the new
  field and drops the old one. `liveSeriesModes`, `isSeriesOffCalendar` and
  `seriesSummaries` in `src/utils/calendarFilter.js`). Either way the
  project's all-day occurrences leave the calendar's read, the GLANCE
  agenda, SCHED's rows and Overdue; its timed series and one-offs stay. With
  `summary`, every view that draws all-day items draws one
  `SeriesSummaryChip` per project per day in their place ("Herbs 0/2",
  opening a list of them drawn with the project card's own row,
  `SeriesTaskRow`, titles whole): DAY, MULTI, WEEK, the phone's
  timeline and LIST, SCHED on both, and a mark in MONTH. The chip sums the
  rows the device's filter lets through, and stays, dimmed, when all are
  done (SCHED drops it under "hide completed"). It is display-only (the day
  still holds them): a `hidden` series is not counted in the filter's "N
  hidden", a summed-up one the filter hides is. A project that stops
  repeating, or is archived or completed, shows its series again.
- **GLANCE lists today's series its agenda leaves out**, both modes
  (`SERIES_OFF_AGENDA`, the summaries' `include`), under "Repeating
  projects" (`GlanceRepeatingProjects`, drawn by `GlanceSidebar` and the
  phone's `MobileGlanceSection`, one copy): one line per project with what
  is done, opening to the card's rows. As the Routines row, a project done
  for the day leaves (one open in place stays until it is closed), and once
  all are done one quiet line stays. A project set to each task is in the
  agenda, so never here. In the tray a tick tells the main window too.
  `test/layout/projectSeriesCalendar.layout.js` holds each view and GLANCE.
  The Android day widget draws the same list under its own heading
  (`repeatingProjects`, on the pushed day and each projected one, built by
  `buildWidgetRepeatingProjects`; `WidgetRepeating.kt` decides what shows),
  and a projected day's ALL DAY leaves the series out as today's does.
  The month widgets (Android and iOS) do the same in their payload
  (`widgetMonthWindow.js`): the series leave the all-day colours and the
  agenda, and each project is one agenda row with what is done (`k: 'p'`),
  first in the list; Android draws them under REPEATING PROJECTS as its
  Today list does.
- **The Day Dial's All Day pill draws one chip per project, both modes**
  ("Herbs 1/3", `dialSeriesChips` and `computeDialModel`'s `series` in
  `src/utils/dayDial.js`), in place of its occurrences, grouped from the held
  day as the ring is (never the calendar filter). The count is never cut: the
  title gives way. A done project stays, dimmed, after what is open. Pressed,
  its sheet lists the day's tasks, ticked in place. The dial widgets draw the
  same chip from `projectDialSnapshot`'s `done`/`total` (Android
  `DialAllDayItem.count`, iOS `DialAllDayItem.count`).
  `test/layout/dialSeriesChip.layout.js` holds the pill and the sheet.
- **The launcher snapshot sends the same groups** (`seriesGroups` in
  `src/utils/launcherSnapshot.js`, both modes, from the held day): one per
  project and day over exactly the task rows it sends, with the occurrences'
  ids, which stay in `tasks` so the GLANCElauncher ticks them as before. The
  Android provider serves the collection. The launcher draws each as one
  chip and leaves its rows out of Overdue and its counts; with no
  `seriesGroups` it draws the rows (`docs/launcher-integration.md`).
- **The Project widget (Android and iOS) draws the project as its card
  does**: the main bar is the card's (duration-weighted, none with nothing
  to measure, `measured`; no "0/0" above a project of series alone,
  `hasSeries`), and the card's Today bar and the day's series rows come
  from each day's `projectsToday` (`buildWidgetProjectsDay`), the pushed
  day's or a projected one's, since they start again each day
  (`ProjectWidgetRules.kt`, `ProjectData.showsMainBar` in Swift).

# Splitting a task

"Split…" (#2666, `docs/split-task.md`): `src/utils/splitTask.js` holds the
rules, `useSplitTask` writes, `SplitTaskDialog.jsx` only asks.

- **The parts are ordinary tasks and gain no field.** The title says "(2/6)"
  and the notes link to part 1; the thread of linked tasks is built from that.
- **Part 1 is the original row**; a new part takes what describes the work,
  field by field, never a spread of the original (its plan history and
  deferrals would come along).
- **Undo bins the parts, never drops them from the lists**: a part that had
  synced would come back beside the whole task.
- **Not offered where another app also holds the task** (`canSplitTask`).
- On a phone the dialog takes the editor's own back entry (`dgTaskEditor`):
  with another key the editor's was popped a tick later and closed it.

# Deadlines on scheduled tasks

A deadline belongs to the work, not to where the task sits (#2553):

- **Scheduling keeps the deadline and hides it.** Every path that schedules
  an Inbox task drops its priority (inbox-only) and keeps its deadline: the
  drags, the SCHED and overdue buttons, Frames, the editor, Smart Schedule,
  voice, the launcher's MOVE and MCP's `schedule_task`. Every way back to the
  Inbox keeps it, so it is there again. `src/utils/scheduleKeepsDeadline.test.js`
  holds the scheduling modules to it.
- **Hidden means the views read the Inbox list for deadlines**, as they did:
  the chips, Overdue, the strip, the briefings. A view that lists scheduled
  and Inbox tasks together reads a task's `date` before its `deadline`, and
  the launcher row and MCP's blocks leave it off. It cannot be set or cleared
  while scheduled.
- **A follow-up takes the deadline of the task it follows**
  (`followedDeadline` in `src/jobo/carryForward.js`). The draft marks it
  `keepsDeadline`, never stored, and only that draft carries a deadline onto
  the timeline when the form schedules it.

# Daily notes storage

Daily notes live in IndexedDB, one row per date (`src/utils/dailyNotesStore.js`,
#2141); React state still holds the whole map and both sync tiers see it through
the payload. The rules:

- **Not loaded is not empty.** `dataLoaded` waits for the notes, and until they
  load (or for a session in which they could not) `dailyNotesSyncable()` is
  false: nothing is written, and the payload and backups omit `dailyNotes`
  rather than send `{}`. The vault diff carries an omitted map forward
  (`absentCollectionKinds` in `packages/dayglance-vault/src/adapter.js`).
- **The move never loses the only copy.** The old localStorage key is removed
  only after every date it held reads back from the database. Where IndexedDB
  is unavailable the notes stay in localStorage, as before.
- **Write through the store.** `writeDailyNotes` (per changed date) and
  `restoreDailyNotesFromBackup`; a restore awaits `flushDailyNotes()` before it
  reloads. Nothing else touches the database or the old key.

# Moving a task between lists

A task that goes from one list to another (scheduled, to the Inbox, into the
Recycle Bin or out of it, by an undo too) is written with `stampAfter`
(`src/utils/listMoves.js`): a stamp past the copy it leaves behind. The vault
still holds that copy at the next sync, and the newer stamp is kept; the save
pass does not add one to a row that already has one. Unstamped, Cmd+Z on a
delete held for a few seconds and the task went back to the bin by itself
(#2668). Undo stamps only the rows that change lists (`restampMovedRows`), and
never touches a bin entry's `deletedAt`, by which a logged miss knows its
entry. `src/sync/listMovesSurviveSync.test.js` walks it through both tiers.

# Adding a field to a task

Task rows cross four subsystems, and a new field has to be declared to each one
or it is silently dropped or, worse, mistaken for a user edit. Both failure modes
have shipped. `archived` and `originalPlan` are the worked examples; follow them.

**1. Does gaining the field count as an edit?** If the app writes it rather than
the user (derived, bookkeeping, write-once), strip or default it in
`normalizeField` in `src/utils/stampTimestamps.js`. Otherwise its appearance
re-stamps `lastModified`, and a fabricated stamp outranks a real completion made
on another device: the task resurrects. This is the dangerous one.

**2. Do both transports carry it through last-writer-wins?** The merge keeps the
newer copy WHOLE, so a copy from a device that never had the field wins and drops
it. Carry it forward in `packages/dayglance-vault/src/adapter.js` (vault) and `src/mergeSync.js`
(file tier). A field that accumulates needs a MERGE rather than a carry, or two
devices that each saw something different keep only one side's: `deferrals` takes
the max and `planTrail` takes the union. Either rule has to be order-independent
and idempotent, since both tiers may apply it more than once and in either order.
A recurring series' per-date state is merged per date with a stamp map beside it:
`completedDates` (`completedDatesTimestamps`), `exceptions`
(`exceptionsTimestamps`) and `subtaskCompletions`, the subtasks ticked on each
occurrence (`subtaskCompletionsTimestamps`); the last two stamped by the save
pass (`packages/dayglance-vault/src/recurringExceptions.js`,
`docs/recurring-exceptions-merge.md`, `src/utils/recurringSubtasks.js`).

**3. Does the apply carry it?** `src/utils/preserveStickyFields.js`, fed from the
live task list in `applyEngineData`. Missing this makes the loss permanent rather
than transient.

**4. Does it reach React STATE, not just localStorage?** State is what
`buildSyncPayload` pushes and what feeds `preserveStickyFields`. A field computed
in the persist pass and written only to storage is invisible to the entire sync
layer, and the next apply writes state back over it. If the persist pass is where
it is derived, write the result back with the relevant setter.

## Testing it

Assert the field is observable where the app actually reads it, not that the
function that computes it returned it. `originalPlan` had unit tests on every
boundary and still shipped in a state where it never survived a single sync
cycle, because nothing tested the path between the modules. Write at least one scenario that
walks save → state → push → apply, and mutation-check each guard by removing it
and confirming a test fails.

# Vault adapter package

How dayGLANCE's data maps to GLANCEvault rows and how a pulled row merges in
(`shredState`, `reassembleState`, `applyRemoteEntity`, the bundle merges,
`reconcileCrossList`) live in `packages/dayglance-vault`
(`@glance-apps/dayglance-vault`, #2280), so the app and a GLANCEvault-client
host apply rows with one copy. So do the rules both tiers share: tombstone
retention, the day-window map, recurring exceptions, and the merges of
`deferrals`, `planTrail`, `createdAt`, `retiredTaskIds`, habit logs, routine
completions, `completedDates` and the JOBO pick, and the carries of
`completedAt` and of an Obsidian task's clean title over a damaged one. The app modules they came
from (`mergeSync.js`, `jobo/core.js`, `utils/deferrals.js`, `planTrail.js`,
`createdAt.js`, `retiredTaskIds.js`) import them back: change a rule in the
package, never beside it. The package stays pure (no storage, React or browser
globals); the engine wiring, its guards and the hooks stay in `src/sync/`.
`vaultEngineCallbacks` is the one binding of the adapter to the engine's
callbacks, used by `dbEngine.js` and by a host.

The client for the vault's `/events` change nudges is there too
(`vaultEvents.js`: the fetch-streaming reader, the reconnecting client, the
coalescer, the kind filter, the backoff; `ownWrites.js`: the own-write ack
registry that damps a device's own echoes). The app keeps only what is bound
to the browser or the native shells, in `src/sync/vaultEventStream.js`
(transport detection, the bridge-fed client, the per-device nudge flag) and
`useVaultEventStream`. The host end-to-end test
(`packages/dayglance-vault/test/hostPull.e2e.test.js`) drives the client over
a real loopback `/events` stream with Node's fetch; extend it when the nudge
path changes.

# Certificates on Android

The app trusts the system's certificate authorities, and ones the user
installed only where `LanHostPolicy.usesInstalledCas` says so: a LAN host, or a
host the user switched on under its address in the sync settings (#2695). The
rules:

- **It is one host's answer, never everyone's, and off until pressed.** Never
  add `src="user"` to `network_security_config.xml`: a work profile's CA could
  then read every connection. There is no "ignore certificate errors", and the
  certificate must still name the host.
- **The shell keeps the answer** (`InstalledCaHosts.kt`), so HttpBridge, the
  vault's SSE reader and the headless refresh read one. Each bridge loads it
  when built; not loaded is no host. The settings form drops every host that is
  not a saved server's (`keepInstalledCaTrust`).
- **A host that uses installed CAs is not followed through a redirect**
  (`mayFollowRedirects`): the trust would go with it.
- **A refused certificate is named by exception type** (`TlsFailure.kt`) and
  worded once, in `native.js` (`src/sync/certificateErrors.js`): every surface
  shows the bridge's `error`. It reads the phone's CAs again at the next
  request, so one just installed works without a restart.

# Headless refresh

`src/headless/` is the root the Android shell mounts, in a WebView with no
Activity, to answer the launcher's REFRESH while the app's process is dead
(`docs/launcher-integration.md`, "Freshness"; the shell side is
`dayglance-android/.../launcher/LauncherRefreshWorker.kt`). The rules:

- **Headless mode is an ALLOWLIST, not a skip list.** `HeadlessRefresh.jsx`
  composes only the data layer (the store, `useDataPersistence`,
  `useSaveOnChange`, the day windows, the JOBO ledger and its completion
  detector), both sync tiers with
  the app's own engines, payload and apply (`hooks/useSyncEngines.js`,
  `hooks/useSyncEngineData.js`), the launcher's queued writes, and the
  launcher snapshot and heartbeat push. Nothing else initialises: no
  calendar fetch, Obsidian, reminders, widgets, automation intents or UI. It is
  never `<App headless />`: a feature that must not run headlessly is one the
  root does not import, not one that checks a flag. The native
  `HeadlessBridge` is the same allowlist (`HEADLESS_BRIDGE_METHODS` in
  `headlessMode.js`); keep the two lists equal.
- **The launcher's writes are applied after the pull, then pushed.** A write
  is data the user made, so a run applies the queue the way the app does
  (`drainLauncherQueue`, the same handler and ledger): not before the cycle's
  pull has settled (the drain rule, `intentDrainGate.js`), each saved before
  the native queue drops it, and a second pass of the tiers when any changed
  something. TOGGLE_ROUTINE stays queued for the app (routine completions are
  saved by `useRoutines`, which the root does not compose). A failed pull
  applies none. A completion a run applies or pulls is a transition only
  there (the app, opened later, sees it as first sight), so the root runs
  `useJoboDetector` under the device's JOBO flag, and the push after the
  writes waits for the detector's records. The receiver schedules a run when a write reaches a dead app,
  outside the floor and with no run in flight (`HeadlessRefreshPolicy.runForWrite`).
- **The forecast is the one named exception.** The dial's weather ring reads
  it, and a phone left with the app closed for days would otherwise show the
  temperatures of the day it was last opened. One read-only request for the
  stored coordinates (`utils/weatherForecast.js`, the same request and
  reading `useWeather` makes), started with the sync, awaited by the
  snapshot, writing no storage and no state. A failure is no forecast, and
  the shell keeps the last one. It is not a precedent: anything else a
  headless run should fetch is argued for here first.
- **The headless root loads every synced slice the way the app does.** The
  payload sends each slice with a fresh `lastModified`, so a slice read with a
  different default here would be pushed to every device as an edit. Slices
  `loadData` does not set are read through `utils/storedSlices.js` and the
  hooks' exported loaders (`loadRoutineState`), which the app's initialisers
  use too. A new synced slice gets a reader there and an entry in the
  headless store, and `missingSyncEngineDeps` names a dep the store forgot.
- **The reverse lock is signal-abort.** If the user opens the app during a
  headless run, `MainActivity.onCreate` destroys the headless WebView first,
  on the main thread, before the live one loads; the root also asks
  `headlessShouldAbort` at each phase boundary and reports `aborted`. Not
  wait-with-cap: the live instance runs its own cycle at start, so the
  headless result is redundant the moment the app opens, and a run has no
  local edits to lose.
- **The tiers run one after the other, never side by side.** Each apply
  replaces the task lists whole; two applies in flight would each build from
  state the other was about to change. The alive REFRESH path does the same.
- **Every run is logged.** `scheduled` at the receiver; `startedAt` and
  `waitMs` (how long the OS held the job) when the worker runs; then `ran`,
  `failed` with a reason, `aborted` or `throttled` (ten-minute floor). The
  launcher's diagnostics panel reads the log.

`src/headless/HeadlessRefresh.scenarios.test.jsx` walks storage → payload →
apply → storage and state → snapshot push under a fake bridge that records
every method looked up; extend it when the allowlist or the slices change.

# App.jsx — Ongoing Decomposition

`App.jsx` started at ~30,000 lines and came down to ~9,600 across four refactor passes, then crept back to ~10,700 (October 2026); it is ~9,200 after the extractions below. Extracted so far:

- **ICS/CalDAV parser** → `src/utils/icsParser.js` (with tests)
- **Voice input pipeline** → `src/hooks/useVoiceInput.js`
- **Morning summary / evening reflection** → `src/hooks/useDailyBriefings.js`
- **Obsidian sync handlers** → `src/hooks/useObsidianSync.js`
- **Native calendar integration** → `src/utils/nativeCalendar.js` (with tests)
- **iCloud snapshot sync loop** → `src/hooks/useSnapshotFileSync.js` + `src/sync/snapshotFileSync.js` (with tests); iCloud is one transport (`src/sync/icloudSnapshotTransport.js`), Direct Access the next (`docs/direct-access-sync.md`)
- **Calendar file import** → `src/hooks/useCalendarFileImport.js` (with tests, #2016)
- **Widget snapshot** → `src/utils/widgetSnapshot.js` (with tests); the effect in App.jsx gathers inputs and owns the push
- **TRMNL push and auto-sync** → `src/hooks/useTrmnlSync.js` (with tests)
- **Overdue tasks** → `src/utils/getOverdueTasks.js` (with tests, #2023)
- **Recurring occurrence edits** → `src/utils/recurringInstanceEdit.js` (with tests, #2042): what an edit changes on one occurrence, and writing it to the occurrence or the series; a changed date asks too, and "All occurrences" moves the series with it (`seriesMoveRecurrence`, over `movedRecurrence` in agenda-core)
- **Focus orchestration** → `src/hooks/useFocusOrchestration.js` (#2015): entering, starting, advancing, skipping and exiting a session, and settling each work phase into JOBO Do (`src/jobo/focusSession.js`, with tests)
- **Cloud sync after an edit** → `src/hooks/useCloudSyncAfterEdit.js` (with tests): the 5-second debounce runs a full cycle, never a bare upload (#2065)
- **Text shared from another app** → `src/hooks/useSharedText.js` (with tests): the queue the share sheet fills, one surface at a time, and which surface (`src/brainDump/share.js`): the Add-task form, or the brain dump dialog for a long text
- **hyperGLANCE session** → `src/hooks/useHyperGlanceSession.js` (with tests, #2629): entering, leaving, coming back, completing, skipping a phase
- **Undo toast** → `src/components/UndoToast.jsx` (with tests); its state, timing (`toastDelay`) and wording stay in `src/hooks/useUndo.js` and `src/utils/undoLabels.js`
- **Recycle Bin sheet** → `src/components/RecycleBinSheet.jsx` (with tests, #2406): one sheet for the phone and the desktop, which were two copies (the other in `MobileBottomSheets.jsx`) and had drifted; each task has Restore and a permanent delete (`deleteFromBin` in `useRecycleBin`, the same tombstone path as emptying)
- **Sync payload and apply** → `src/hooks/useSyncEngineData.js` (`buildSyncPayload`, `applyEngineData`, moved verbatim behind a deps object so the headless root can supply its own state; `src/headless/HeadlessRefresh.scenarios.test.jsx` walks payload → apply → state); the slice initialisers it depends on → `src/utils/storedSlices.js` and `userScope.js` (now in `@glance-apps/agenda-core`)
- **Sync engines and their wiring** → `src/hooks/useSyncEngines.js` (with tests): `useFileSyncEngine` (built in render, rebuilt on a folder change) and `useVaultSyncEngine` (built once the data loads, registered with the dirty tracker, retired with dispose), both calling through the root's callbacks ref, plus `vaultEngineData` for the settings bootstrap's one-shot engine. App and the headless root use the same hooks; each keeps only its own handlers (App: status UI, cadence, console hooks)

- **Calendar feeds, task calendar and CalDAV writeback** → `useCalendarSyncActions` in `src/hooks/useCalendarSync.js` (with tests): `syncWithCalendar`, `syncTaskCalendar` and `syncTaskCompletionToCalDAV`, moved verbatim behind a deps object and called where they were (two of their inputs are declared after the state-only `useCalendarSync()`). The VTODO rewrite the writeback PUTs is pure, in `src/utils/caldavTaskCompletion.js`, with characterization tests
- **Day reads** → `src/hooks/useDayReads.js` (with tests, #2307): `getTasksForDate` is what the day HOLDS (no filter, and it takes no filter argument), beside `getCalendarTasksForDate`, what the calendar SHOWS (the per-device tag filter plus hidden projects, `src/utils/calendarFilter.js`), and the hidden count. The whole calendar filter is display-only: scheduling, frame free time, AI slots, the nudge, focus (`src/utils/focusBlock.js`), the Day Dial and the snapshots read `getTasksForDate`, never the calendar read. `useDayReads.wiring.test.js` guards App.jsx (an allowlist of view uses) and scans the non-view modules
- **Today's agenda and its now marker** → `src/utils/todayAgenda.js` (with tests, #2278 follow-ups): moved unchanged from App.jsx, then taught the night before's piece. What runs now and what is next across midnight is one rule, `dayTimedBlocks` / `nowAndNext` in `packages/agenda-core/src/overnight.js`, used by the GLANCE agenda, the tray NOW bar, the Stream Deck payload (`src/utils/streamDeckPayload.js`) and the widget snapshot

## Next candidates

Pure logic and logic that carries data-safety rules first; UI wiring last.
The context object and render at the end of the file (~2,300 lines) are
wiring, and moving them only relocates them. Sizes are approximate.

None named at the moment: pick by the guidance below.

## Guidance

App.jsx is still the largest file. When adding a new feature or fixing a bug there, consider extracting the surrounding logic into a hook (`src/hooks/`) or pure utility module (`src/utils/`, with tests) at the same time — the deps-object hook pattern (`useTaskActions`, `useObsidianSync`, etc.) is well established. Extract opportunistically, when it keeps the diff focused; don't extract for its own sake.

