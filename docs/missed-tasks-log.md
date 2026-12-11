# Log as missed

Design note for #2261, raised by Youli. Built as described here, with the
questions under [Decisions](#decisions) settled as proposed; the one step
not built yet is the plugin's removal message (build step 5). The code is
`src/missedLog/` (the routes and the planners), `src/hooks/useMissedLog.js`
(the action, the hold and the undo step) and `missedLog.js` in
`@glance-apps/obsidian-format` (the line).

## The problem

A planned task that did not happen, and will not be redone, has no good way
out of dayGLANCE today. Youli's example: an early run, missed by oversleeping.

| What the user does | What it says |
|---|---|
| Check it off | That it was done. It was not. |
| Postpone it, or move it to the Inbox | That it will be done later. It will not. |
| Delete it | Nothing at all: the day no longer shows it was ever planned. |
| Leave it unchecked | That it is still to do. It stays in Overdue for good. |

Overdue is meant to hold what still needs doing. Filled with misses that need
nothing, it stops being useful. And deleting loses the record that the run was
planned and did not happen, which is what someone looking back on their days,
or trying to plan better, wants to see.

Custom task statuses stay out of scope (the original request in #2261,
declined): in dayGLANCE a task's state is where it is. This note adds one
action, and puts its record in a place that already exists.

## The idea

**Log as missed** writes one line under a **Missed tasks** heading in the
daily note of the day the task was planned for, with an optional reason, and
then takes the task out of the way. The note becomes the record:

```markdown
## Missed tasks
- ❌ 07:00–07:30 Morning run — overslept [recurring:: true] #fitness
- ❌ Call the bank [due:: 2026-12-08]
```

The record is text in the user's own note, so it syncs and is backed up with
the notes, reaches the Obsidian vault where one is connected, and can say
why, which no status could. It needs no new task field.

## Where it is offered

| Where | On what |
|---|---|
| **Overdue** (desktop sidebar, phone Glance, SCHED's dashboard) | Every task listed: past days' one-off tasks, Inbox tasks whose deadline has passed, and past all-day recurring occurrences (see decision 5). |
| **Today's agenda**, once a task's end has passed | One-off tasks and recurring occurrences. A recurring row shows a greyed-out icon there today and gains the action. |
| **JOBO's Check, Not started** | One-off tasks, beside Continue, Move and Delete. For recurring occurrences, see decision 4. |
| **The task's menu** (right-click), from any view | A task that is not completed and whose planned end has passed: one-off tasks, recurring occurrences, and Inbox tasks past their deadline. Not imported calendar events. |

The menu is where Youli first looked for it (#2261), and it reaches a missed
task from the timeline itself, on any past day, without going through
Overdue. Every view opens the same menu (`taskContextMenu` in `App.jsx`),
beside Move to tomorrow and Delete, so it is one entry point to build. Skip
was kept out of that menu, with other entry points left to "follow if asked
for" (`docs/jobo-skip-occurrence.md`); this one has been asked for.

Timed recurring occurrences never reach the Overdue section: it lists only
earlier days (`GlanceSidebar.jsx`, `MobileGlanceSection.jsx`), and a timed
occurrence leaves the overdue list at midnight (`getOverdueTasks.js`). Today
they have the agenda row and the menu; after today, only the menu on that
day's timeline, which is decision 5's question.

In the tray window the action opens the main window on it, as Reschedule
does (`openMainAt`), so the reason field and the note write have one home.

## The action

1. **The reason.** The click opens a small field, "Why? (optional)", one
   line. Enter logs it, with or without text; Escape cancels and changes
   nothing. On a phone it is a small sheet.
2. **The note line** is added to the planned day's note (see
   [The line](#the-line) and [Where the line is written](#where-the-line-is-written)).
3. **The task is resolved** according to its kind:
   - **One-off task:** moved to the Recycle Bin, as Delete does. It can be
     restored from there, and the Bin's own retention applies.
   - **Recurring occurrence:** skipped, with the same `skip: { at, plan }`
     record Skip writes (`src/jobo/skipOccurrence.js`). The series is
     untouched, the occurrence leaves the timeline and Overdue, and JOBO's
     Skipped group lists it as it lists any skip, even with JOBO turned off
     at the time.
4. **One undo step** for both halves (`pushUndoAction`, as Skip's is), with
   a toast that names the task and offers Undo.

The note line and the task change succeed or wait together. A task is never
removed while its line is still unwritten: if the line cannot be written, the
task stays where it was and the user is told.

## The line

- **Day.** The day the task was planned for: a past task's date, an Inbox
  task's deadline, an occurrence's date. Never the day the action is taken.
  A missed Tuesday run is logged in Tuesday's note, even on Thursday.
- **Shape.** `- ❌` then the planned window (none for all-day or Inbox
  tasks), the title, the reason after a dash, then the same inline fields
  the completion log writes (`formatCompletionLogEntry` in
  `@glance-apps/obsidian-format`: project, priority, due, recurring) and the
  title's tags, kept as tags. The planned window is the one the task showed
  when it was logged, exception over template for an occurrence.
- **Never a task.** No checkbox and no block id, so neither the app's
  Obsidian parser nor the Bridge can ever take the line for a task. A reason
  is flattened to one line: the applier refuses a multi-line entry.
- **The heading** is the user's language's "Missed tasks", as a level-two
  heading, written on first use and then kept on that device. It can be
  changed in Settings → General (decision 3).
  Lines are added at the end of the section; a heading of the same level in
  any letter case or spacing is the section (`## Missed Tasks` in the user's
  template), and the app sends the heading as its copy of the note writes
  it, for plugin builds that matched it exactly. The section is created at
  the end of the note when the note has none, and the note from the user's
  template when the day has none.
- **Written once.** A line already in the note is not added again, so a
  retry, or a second device acting on the same task, changes nothing.

## Where the line is written

There are three setups. The line goes to one place in each, and it never
travels as the whole note: `updateDailyNote` sends the whole note and is not
used.

| Setup | The line is written | Undo removes it |
|---|---|---|
| **GLANCEvault with the Bridge** | As a Bridge message carrying only the line. The plugin adds it to the vault's note, waiting while the note has unsaved edits open in Obsidian. The note comes back to the app through the plugin's report, as any note edit does. | A new Bridge message that removes the exact line (see below). |
| **Obsidian without the Bridge** (WebDAV, or a vault on this device) | The app reads the vault's note fresh, adds the line, and writes it back. The app's copy follows on its next read of the vault. No Bridge message is sent as well: one left queued would add the line again after an Undo. | Read fresh, remove the exact line, write back. |
| **No Obsidian** | The app's own copy of the note, which both sync tiers carry. | The exact line removed from the app's copy. |

The first two are exactly how the **completion log** works today
(`src/hooks/useCompletionLog.js`): the same message type,
`completion_log_append`, carries the line, with the Missed tasks heading in
place of the completion log's. That applier takes any heading and any line,
and the plugin coalesces several of them to one note into a single write.
Every plugin build that applies the completion log applies this, so the
action needs no plugin release.

The Bridge is where this shines: the line is all that travels, the plugin
applies it whichever device the click was on, and an open editor in Obsidian
is never written over.

**Undo through the Bridge needs a plugin release.** No message removes a line
today. The plugin leaves a message type it does not know for a newer build,
so a removal sent to an older plugin would land later, when it updates,
which could surprise. Until then Undo restores the task and the toast asks
for the line to be removed in Obsidian by hand (decision 6).

## Undo

Undo puts both halves back, each only as far as it is still its own:

- **The line** is removed only while the note still holds it exactly. If the
  user edited that line, or the note is gone, the text is left alone and the
  toast says so.
- **The task:** a one-off task is restored from the Recycle Bin, if it is
  still there; an occurrence's skip is removed by Skip's own inverse
  (`restoreOccurrence`), only while the date carries this skip.

Restoring a task from the Recycle Bin later, or Restore in JOBO's Skipped
group, does not touch the note: by then the line is the user's text, and it
records something that did happen at the time.

## When the notes are not ready

Daily notes load after the app starts, and until they have, the app's copy
is not the real one: a line added to it would be written over the user's
note, with a newer stamp, on every device (the "not loaded is not empty"
rule, `src/utils/dailyNotesStore.js`). With Obsidian connected directly, the
vault may still be reconnecting after launch.

So the action can be taken at any time, but is **held** until its route is
ready: the row shows "Logging…", and once the notes have loaded (or the vault
is reachable), the line and the task change are applied together. If the
notes cannot be loaded at all this session, the action says so and changes
nothing. The hold is in memory: nothing has changed until it is applied, so a
closed app loses only the click, and the task is still in Overdue to log
again. Through the Bridge the line needs no note to be loaded, and is never
held.

## Statistics

- **Recurring occurrences** count as a skip already does: planned and not
  done, in JOBO, MONTH's day statistics and the daily summary
  (`docs/jobo-skip-occurrence.md`, decision 5). No rate rises.
- **One-off tasks** count as Delete does today: a deleted task leaves the
  figures, so the day's completion rate rises. That breaks the rule the Skip
  work kept, that a skip is "never removed in a way that improves a rate".
  Decision 2 asks whether that is acceptable.

## MCP

Every day read already carries the day's note (`daily_note` in
`dayglance_get_today`, `dayglance_get_day` and the schedule resources), and
tasks in the Recycle Bin are never listed. So the Missed tasks section, with
its reasons, is how an assistant sees the misses: "Read my last two weeks:
what do I keep missing, and why?" No MCP tool is added, and the action is
not offered over MCP in this note.

## What stays as it is

- **No new task field**, and no change to how tasks sync (with decision 2's
  first answer).
- **Delete, Postpone, Move to Inbox and Continue** stay as they are, beside
  the new action.
- **The completion log** and its setting are unchanged; it and the missed
  log share an applier, not a switch. The missed log does not need Obsidian.
- **Recurring series** are untouched: a missed occurrence is a skip.
- **The headless refresh and the launcher** gain nothing: neither writes
  notes.

## Decisions

Settled as proposed, except where a ruling is noted.

1. **The name.** "Log as missed" is a working name. Alternatives: "Didn't
   happen", "Let it go". Whatever it is, the heading should match it.
2. **One-off tasks and the figures.** (a) Move to the Recycle Bin, as
   proposed: simple, no new field, and the day's rate rises as with Delete.
   (b) Keep the task on its day, hidden, with a `missed: { at, plan }` record
   like a skip's, so it still counts as planned and not done. That is a new
   task field through all four subsystems in CLAUDE.md. Proposed: (a), with
   the note line as the record; (b) can follow if the figures matter, though
   tasks logged before it would not be counted.
3. **The heading.** Written in the language the app is in at first use and
   then kept, so a later language change does not start a second section.
   Changeable in Settings, since the missed log works without Obsidian (the
   completion log's heading is under Obsidian's settings). Proposed: both.
   Built in Settings → General, beside the default duration: Features holds
   on/off switches only, and this is a text field.
4. **Skip in JOBO's Check.** Should Skip this occurrence also ask for a
   reason and write the note line, becoming this action under JOBO's name?
   Proposed: yes, so a recurring miss has one record wherever it was logged.
   Skip was agreed with Lcub3d on #2057, so this is theirs to weigh in on.
5. **Past occurrences.** Overdue lists past all-day occurrences for 7 days,
   and the menu reaches any occurrence on a past day's timeline. Skip is
   offered only on today's Check, because on a past day the series' rule is
   not evidence of what was planned (#2057, decision 1). Logging a miss is the
   user's own statement that it was planned and missed, which may be enough,
   and the plan written is the one the occurrence shows at the click.
   Proposed: offer it on past occurrences too; again Lcub3d's call too.
6. **Undo through an older plugin.** Until the plugin can remove a line,
   Undo through the Bridge can (a) restore the task and say the line has to
   be removed in Obsidian by hand, or (b) send the removal anyway, to land
   when the plugin updates. Proposed: (a); (b) once the plugin can remove a
   line, since the app can tell which build each vault copy runs from its
   copy status row (`getPluginVersion` in the plugin's `bridge.ts`).
7. **The line's shape.** Where the reason goes, whether the planned window
   is worth writing, and whether the time of logging should be on the line
   too (a miss logged two days later says so).

## Build order

Steps 1 to 4 and 6 are built; step 5 is still to do.

1. **The line:** a pure formatter beside `formatCompletionLogEntry`, and a
   pure remover for an exact line, in `@glance-apps/obsidian-format`, with
   tests: never task-shaped, one line, the planned window frozen, tags kept,
   removal only of an exact match.
2. **The three routes**, sharing the completion log's: the Bridge message,
   the direct read-add-write, the app's own copy. Scenarios in
   `dayglance-obsidian-plugin/test/scope.scenarios.test.ts` for the Bridge
   route: the line lands under the heading, a second send changes nothing,
   an open editor defers it.
3. **The hold:** a test that the action taken before the notes load writes
   nothing until they have, and nothing at all if they fail. Mutation-check
   it by removing the gate.
4. **The action:** the reason field, the two task halves (Recycle Bin, skip),
   the undo step, and the entry points in the table above; the strings in
   every locale.
5. **The plugin's removal message**, released through the mirror, and Undo
   through the Bridge once the copy status row shows a build that has it
   (decision 6).
6. **The guides:** the README, the user's guide for Overdue, and
   `docs/jobo-guide.md` if decision 4 changes Skip.
