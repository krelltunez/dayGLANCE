# Log as missed

Design note for #2261, raised by Youli. Built as described here, with the
questions under [Decisions](#decisions) settled as proposed; the one step
not built yet is the plugin's removal message (build step 5). The code is
`src/missedLog/` (the routes and the planners), `src/hooks/useMissedLog.js`
(the action, the hold and the undo step) and `missedLog.js` in
`@glance-apps/obsidian-format` (the line). Three things were added on
2026-12-13, after a review before 5.20: [a task that is a line in the
vault](#a-task-that-is-a-line-in-the-vault), the wait for [the first
sync](#when-the-notes-are-not-ready), and the refusal of [a note missing
from this copy of the vault](#where-the-line-is-written).

A missed task also [stays on the timeline](#staying-on-the-timeline), drawn as
missed. Steps 1 to 5 of [building it](#building-it) are built (the
launcher's own drawing is in its repository); step 6 is to come.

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
     restored from there, and the Bin's own retention applies. A task that
     is a line in the Obsidian vault has that line marked cancelled first
     (see [below](#a-task-that-is-a-line-in-the-vault)).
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

## A task that is a line in the vault

A task read from an Obsidian note (`importSource: 'obsidian'`) cannot simply
go to the Recycle Bin. The vault decides whether such a task exists: binned
while its line is open, the next read of the note puts it back, with a note
saying so (`src/utils/obsidianBinRestore.js`, "the vault wins"). As first
built, Log as missed wrote the missed line, binned the task, and the task
came straight back.

So for such a task the action also **marks its own line cancelled**:

```markdown
- [ ] 09:00-09:30 Water the plants ^dg-k3x9      before
- [-] 09:00-09:30 Water the plants ^dg-k3x9      after
```

- **Only the checkbox changes** (`setTaskLineCancelled` in
  `@glance-apps/obsidian-format`). The text, the indent, the block id and
  whatever is nested under the line stay, so opening it again gives back the
  line byte for byte. `- [-]` is what Obsidian's task tooling shows as
  cancelled, and it is not a task to dayGLANCE: every matcher in the format
  package takes `[ ]` and `[x]` only. A completed line is never cancelled.
- **The line is not deleted.** It is the user's text in the user's note, and
  the rule that the app sends the vault no deletion of a task stands.
- **Order:** the missed line, then the task's line, then the task to the
  bin. If the task's line cannot be cancelled, the missed line is taken back
  where it can be and the task is left alone.

How the line is reached, by setup:

| Setup | The task's line |
|---|---|
| **GLANCEvault with the Bridge** | A second message, `task_cancel` (the note's path, the line's block id, its raw title, `cancelled`). It needs **dayGLANCE Bridge 1.2.0** on every current copy of the vault. |
| **Obsidian without the Bridge** | The daily note is read fresh, the checkbox changed, the note written back. |
| **A device with no vault** (Obsidian off here, the task synced in from a device that has it) | Cannot be reached. The action is refused and says to log the task on a device connected to the vault. |

**The plugin version is asked first** (`src/missedLog/pluginSupport.js`). A
plugin build leaves a message type it does not know for a newer build. For
this message that would be the worst outcome: the missed line lands, the
task's line stays open, the task comes back, and weeks later an updated
plugin cancels a line the user has long since dealt with. Every copy of the
vault publishes its plugin version in its status row, and whichever current
copy holds the lease applies, so all of them have to be 1.2.0 or later. If
not, nothing is sent and the toast says which version is needed.

**The task stays binned until the vault answers.** Through the Bridge the
cancel is queued until Obsidian runs, and another device's copy of a
directly connected vault may be hours behind. Until then a read of the note
still shows the line open. The bin entry therefore carries a mark,
`_lineRetiredAt`, equal to its own delete stamp, and
`restoreBinnedVaultTasks` treats an open line for such an entry as the line
*before* the request unless **the note was written after it** (the note's
modification time, the same evidence a tombstone is judged by). So:

- a report or scan of the note from before the request restores nothing,
  and the parsed copy is dropped rather than imported beside its bin entry;
- once the line reads `- [-]` there is nothing to restore from;
- the user opening the line again in Obsidian (`- [ ]`) is the vault
  speaking after the request, and the task comes back, as any binned vault
  task does.

The mark is a field of the bin entry, not of the task: `binEntry` sets it,
every way out of the bin drops it, and it means something only while it
equals the entry's `deletedAt`, so one left behind by an older build cannot
be mistaken for this deletion's.

**Undo** opens the line again first (the same message with
`cancelled: false`, or the direct write), then restores the task, then
removes the missed line. **Restore from the Recycle Bin** opens the line
again too (`reopenVaultLine`), by whichever route the device has then:
without that, the task would be live beside a cancelled line and the next
read of the vault would remove it once more.

Known limits, accepted:

- A device still running an app build from before this does not know the
  mark and restores the task when it reads the open line, as before.
- If the note is edited in Obsidian after the request and before the plugin
  has applied the cancel, the task is restored for a moment (the note is
  newer than the request and the line is open) and leaves again when the
  cancel lands.
- A task in a project's note can be cancelled only through the Bridge: the
  direct writers reach daily notes only.
- A recurring series that lives in the vault has no line per occurrence:
  an occurrence is skipped as before.

## Log and reschedule

Added for #2667: record the miss and still do the work later. The prompt has a
second button beside Log, for a one-off task (a missed occurrence's next one
comes anyway). Enter stays the plain Log.

**The rescheduled task is a new one.** The missed one goes to the Recycle Bin
as above. Moving it instead would need an exception to two rules: a miss is not
shown while its own task is live, and its row goes once that task is newer. A
new id needs neither, on any surface or older build, and a second miss gets a
mark of its own. The cost: JOBO's earlier sessions and the plan history stay
with the missed task, which the new one's notes link back to.

- **The miss first.** The app's new-task form opens only once the miss is
  logged. Cancelled, the miss stands and nothing is planned.
- **What it fills in** (`rescheduleDraft`, `src/missedLog/missedActions.js`):
  title with tags, duration, colour, open project, assignees, energy, notes and
  subtasks (ticks kept, new ids). A scheduled task opens on the day after today
  at the time it had, its deadline kept; an Inbox task stays in the Inbox and
  its deadline becomes tomorrow. The form switches between the two.
- **Never a form out of nowhere.** An action that was held, or that finishes
  while another form is open, offers **Reschedule** in the toast instead.
- **Two undo steps**, the new task and then the miss.
- **A task made with `#obsidian`** takes its id from its title and the day it is
  made, so one made, missed and rescheduled in one day would take its binned
  self's. An id in the Recycle Bin is stepped past (`buildNewObsidianTaskMeta`).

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
| **Obsidian without the Bridge** (WebDAV, or a vault on this device) | The app reads the vault's note fresh, adds the line, and writes it back. The app's copy follows on its next read of the vault. No Bridge message is sent as well: one left queued would add the line again after an Undo. A note missing from this copy of the vault is created from the template only when the app holds no text for that day (see below). | Read fresh, remove the exact line, write back. |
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

**A note missing from this copy of the vault.** On the direct route a day
with no note gets one, from the user's template. But when the file is
missing here while the app holds text for that day, the text came through
the app's own sync from another device, and this copy of the vault has not
caught up (or is a different vault). A note created here would be a second
file for the day, which the next read of the vault would take for the real
one. So the action is refused and says the note is missing from this copy
(`failed: 'missing'` in `readVaultNote`); the completion log skips its entry
on the same evidence. It is the 2026-09-07 rule for an empty read
(`emptyReadIsAbsent`), applied to a missing file.

**One device with Obsidian and one without.** The three setups are per
device, and each writes where it can. A miss logged on a device with no
Obsidian goes into the app's copy of the note; a vault connected on another
device does not receive that line, because the app never writes its copy of
a note into a vault that has its own. The task is binned everywhere, so the
record of that miss is in the app's note only. Log it on the device with the
vault if the vault is where the record belongs.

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
group, does not touch the missed line: by then it is the user's text, and it
records something that did happen at the time. For a task that is a line in
the vault, Restore does open that task's own line again (see [above](#a-task-that-is-a-line-in-the-vault)).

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

**A vault that does not come back is not waited for indefinitely.** With
Obsidian connected directly, the folder may need its permission given again
after a restart, which only the user can do. The toast says the action is
waiting for the vault, and after a minute (`VAULT_WAIT_MAX_MS`) the action
is let go with nothing changed and a toast saying the vault could not be
reached. The notes loading are not timed out: they load, or fail and say so.

**One action per task at a time.** A second press on the same task while
the first is still being written (Enter twice in the prompt) is ignored. As
first built it ran after the first, found the line already in the note and
the task gone, and "took back" the line the first press had written,
leaving a binned task with no record. For the same reason a line the note
already held (`existed` from `appendMissedLine`) is never removed by an
action that did not write it.

**Without Obsidian the hold also covers the session's first sync.** The
app's copy of a note syncs as the whole note, newest wins. A device opened
after a few days holds the note as it was then; a line added to that copy
before the pull would carry a newer stamp and replace, on every device,
whatever another device had written in that day's note since. So on this
route the action also waits until every sync tier that is on has pulled once
this session (`syncSettledFor` in `src/missedLog/core.js`): the file tier's
first completed cycle, GLANCEvault's first pull, and the snapshot files
(iCloud, Direct Access) having read their file. The toast says the line will
be logged once sync has caught up. The wait ends on its own when the device
is offline or three minutes after the app started, the bound the queued
intents use: a sync that never answers must not hold the action for good,
and the copy here is then the best there is. The vault routes do not wait:
they add one line to the vault's own note and never send the app's copy.

## Statistics

- **Recurring occurrences** count as a skip already does: planned and not
  done, in JOBO, MONTH's day statistics and the daily summary
  (`docs/jobo-skip-occurrence.md`, decision 5). No rate rises.
- **One-off tasks** counted as Delete does: a deleted task leaves the
  figures, so the day's completion rate rose. Mended since, by the record
  ([The figures](#the-figures)). That broke the rule the Skip
  work kept, that a skip is "never removed in a way that improves a rate".
  Decision 2 asks whether that is acceptable.

## Staying on the timeline

Proposed 2026-12-24 and built since. Youli tried the action in 5.22 and asked why
the task had vanished from the timeline: "I'd like it to stay on the timeline,
so I can see at a glance: oh, I missed something" (#2261). The line in the
note says what was missed to someone who opens the note. The day itself still
looks as if nothing had been planned.

So a missed task **stays where it was planned, drawn as missed**, as a skipped
calendar event is (#2554): hatched, struck through, its time free. It still
leaves Overdue, and the note's line is written as now.

### The record, not the task

The task still goes to the Recycle Bin, and an occurrence is still skipped.
What stays on the timeline is a **record of the miss**, drawn in the task's
place.

The other way is to keep the task itself, marked with a field (decision 2's
option (b)). It is not proposed, for three reasons:

- **Every reader of tasks would have to know the mark**, or it treats the
  task as still to do: Overdue, reminders, "now" and "next", focus, frames'
  free time, scheduling, the briefings, the widgets, the launcher, MCP. The
  skipped events took that road with calendar events, and several readers had
  to be found afterwards. A record is seen only by the code that draws or
  counts it, so what is forgotten shows nothing, rather than nagging.
- **An older build on another device** would show a marked task as overdue
  again. It ignores a record it does not know.
- **A task that is a line in the vault cannot stay.** Its line is cancelled,
  and a cancelled line is not a task, so the next read of the note would take
  the task away. Everything settled [above](#a-task-that-is-a-line-in-the-vault)
  stays as it is with a record.

### What is stored

- **An occurrence** needs almost nothing new: `skip: { at, plan }` on the
  series' exception is already the record, with the plan frozen. It gains
  `skip.reason`, when one was given.
- **A one-off task** gets a row in a synced slice of its own, `missedTasks`:

```js
{
  [`${taskId}|${date}`]: {
    taskId, date,
    title, color, projectId, assignedUserSyncIds,
    plan: { startTime: '07:00', duration: 30, isAllDay: false },
    reason: 'overslept',
    at: '2026-12-24T09:12:00.000Z',         // when it was logged
    updatedAt: '2026-12-24T09:12:00.000Z',
    deleted: true,                          // only on a removed row
  },
}
```

The slice follows `skippedEvents` and `wishes`: one module in
`packages/dayglance-vault` holds the shape, the merge and the retention for
both sync tiers; one hook, `useMissedTasks`, is the only writer; the headless
root loads it as the app does.

- **The key is the task and the day**, so two devices that log the same miss
  make one row.
- **Merge:** per key the newer `updatedAt` wins, a removal on a tie. A removed
  row is a row (`deleted: true`), so the removal travels.
- **Retention:** rows whose date is more than 365 days past are dropped by
  every merge and every write, removed rows included, at one cutoff, and
  nothing older is drawn, occurrences included. The line in the note is the
  lasting record.
- **It is not the Recycle Bin entry.** Emptying the bin, by hand or on its
  schedule, does not take a miss off the timeline (see
  [Taking it back](#taking-it-back)).

### One rule for every surface

The skipped calendar events needed several rounds (#2642, #2643, #2645, #2646,
#2647) because each surface was found on its own. This starts from their list.
**A missed task shows wherever the day it was planned on is shown, and looks
missed; its time is free; nothing announces it.**

One reader, `missedRowsReader`, answers for one-off rows and skipped
occurrences alike, scoped to the member, each row with `missed: true`, its
plan and its reason. It is pure and lives in a package beside the skip rules,
so the app, the headless root and MCP share one copy.

The rows join **what the calendar shows**, never **what the day holds**
(`getTasksForDate`), the line `useDayReads.js` already keeps and a test guards.
Code that schedules, measures or reminds reads the held day, so it cannot see
one. That is the difference from a skipped event, which is in the held day: a
surface forgotten here shows nothing, and does not nag. It still has to be
found, so **a guard test lists every surface below and fails when one does not
take the missed rows**, or a new reader of a day does not decide.

| Surface | A missed task |
|---|---|
| **DAY, MULTI, ONE, WEEK, JOBO's Plan side, the phone's timeline** | In its planned place, hatched and struck through. It takes a lane beside whatever else is there. The part after midnight and the "+N" list's rows too. |
| **All-day rows** | An all-day task, and an Inbox task on its deadline day. |
| **LIST, SCHED** | Its row struck through and labelled, its time counted as free. SCHED reads the held day, so it asks for the missed rows itself. |
| **MONTH** | Its bar at half strength; the day's sheet lists it struck through. |
| **Day Dial** | A faded, striped wedge. The centre passes over it, and reads "Missed" when it is pointed at. |
| **GLANCE, sidebar and phone** | Faded, struck through, labelled. The free-time marker runs through it. |
| **Home-screen widgets, Android and iOS** | As for a skipped event: the dial's wedge and its All Day card, the day and month lists, the month bar. The payload marks it as a skipped event and as missed (`missed: true`, a month row `u: 1`), so the label reads "Missed". No reason is sent, since a home screen is seen by others, and pressing a row opens the day. Built. |
| **Launcher** | Drawn as SCHED draws it, from a list of its own in the snapshot. |
| **Stream Deck** | The Agenda key and the touch strip: faded, struck through, "Missed", at its planned time; pressing it does nothing. Built. |
| **TRMNL** | The row's title says "Missed: ...", and such rows are the first dropped on a full day. Built. |
| **Obsidian sidebar** | Faded, struck through, labelled, with no checkbox, read from the synced slice. The day's heading says how many. Built. |
| **Weekly Review, AI briefings, MCP** | [Below](#reviews-and-ai). |
| **Overdue, reminders, "now" and "next", Up Next, the tray, focus, frames' free time, scheduling, GLANCEahead** | Never there. |

- **An older launcher, Stream Deck or Obsidian plugin must not take a miss for
  a task to do**, since those are released apart from the app. So a miss is
  sent in a list of its own, never among the tasks with a flag that an older
  copy would ignore. Until it is updated, such a copy shows what it shows
  today: nothing. TRMNL is the exception, since its layout lists only the rows
  it knows: the miss is among them, and its title says what it is.
- **The reason is not sent** to the launcher, the Stream Deck or TRMNL: others
  can see those screens.
- **Their day totals count a miss as planned and not done**, as the app's own
  do ([below](#reviews-and-ai)): the Stream Deck's "x/y done" and TRMNL's
  totals. An Inbox task missed on its deadline day is listed and not counted.
- **It is read-only:** no checkbox, no drag, no resizing. Clicking it opens a
  small panel with the planned time, the reason, and its actions
  ([below](#taking-it-back)). Its right-click menu offers the same.
- **The calendar's tag and project filter applies**, as to any task. An
  occurrence in a repeating project that is kept off the calendar, or summed
  up in one chip, stays off it when missed.
- **An occurrence that was completed, or worked on, after the skip** stays off
  the timeline, as now (`skipState`): it is no longer a miss.
- **JOBO's Check** lists missed one-off tasks in its Skipped group, beside the
  occurrences.

### Reviews and AI

- **The Weekly Review** counts a miss as planned and not done, in the
  completion rate, the planned time and the frames' use (`pastWeekStats.js`). An
  Inbox task missed on its deadline day is listed and not counted, since the
  review counts no Inbox task, done or not. It gets a **Missed**
  group of its own, apart from the incomplete tasks: each with its day, planned
  time and reason. A task that is missed week after week is the thing a review
  is for.
- **This also mends a gap that is there today.** The review counts a series'
  occurrences from the engine, which hides the skipped ones, so skipping an
  occurrence raises the week's completion rate. The daily figures already add
  them back (`skipTotals`); the review never did.
- **The productivity report** (#2650) follows the review: a miss is counted and
  listed under Not completed. It never carries the reason, since it is written
  to be handed to someone else.
- **The AI weekly summary** is given the missed tasks with their reasons, apart
  from the incomplete count, and is asked to name a pattern if there is one,
  without scolding.
- **The evening reflection** is given today's misses the same way, and they
  count in its completion rate, as far as the rate counts their kind: it is of
  one-off tasks scheduled today, done or not, so a skipped occurrence or an Inbox
  task is told and not counted. **The morning summary** is not: it is about the
  day ahead.
- **Reasons then reach the AI provider the user chose.** They are the user's
  own words, and more personal than a title. Only these two texts get them, and
  the README says so where it describes them.
- **MCP** gives each day read a `missed` list beside `blocks`, not among them,
  since a block holds time: `{ task_id, title, all_day, start_time,
  duration_minutes, reason, missed_at, recurring }` (`missed.js`).
  `dayglance_get_jobo_day`'s `skipped` and `summary` take in one-off tasks. The time summary does not
  change: it sums recorded time only. No tool writes a miss, as
  [now](#mcp). A client no longer has to read reasons out of the note's text.

### Taking it back

- **Undo** removes the row with the rest of the step.
- **Restore**, on the timeline or in the Recycle Bin, brings the task back as it
  was, and removes the row. The bin's entry says "Missed". An occurrence is
  restored by Skip's own inverse, as in the Check, and at any time, since
  nothing about it is in the bin.
- **Once the bin has let go of a one-off task, it cannot be restored**, whether
  the bin was emptied by hand or on its schedule (30 days on a new install,
  never by default on an older one). Its notes, subtasks and links are deleted
  for good, as emptying promises, and the record does not keep a copy of them
  on the quiet.
- **The miss stays on the timeline, and offers Add again in place of Restore.**
  That opens the task form filled in from the record: title with its tags,
  colour, project, assignees and duration, with today's date. It makes a new
  task; the old one stays missed on its day, since it was. Nothing is made
  until the form is saved.
- **Remove from the timeline** removes the row alone. The note's line and the
  bin entry stay. For an occurrence it is not offered: its record is the skip.
- **A row is never drawn or counted beside its live task.** The task can come
  back by a way that knows nothing of the row: an older build's Restore, or
  the line opened again in Obsidian. While a task with that id is in either
  list the row is left out, and once that task's `lastModified` is newer than
  the row, the row is removed, so deleting the task later does not bring the
  miss back.

### The figures

A missed one-off task counts as **planned and not done**, as a skipped
occurrence does, in the daily summary, MONTH's statistics, the Weekly Review
and JOBO. Today it leaves the figures and the day's rate rises (see
[Statistics](#statistics)).
The rows are added where the skips already are (`skipTotals`,
`skippedOccurrences`), through `missedOneOffRows` and `daySkips` in jobo-core, so
no figure is counted a second way. All-time figures
lose a miss when its row ages out.

### What does not change

- The note's line, its order (the line first, the task after), the hold, the
  vault's cancelled line and the plugin version it needs.
- Tasks logged as missed before this ships have no row, and are not added
  after the fact: the bin entry does not say why a task is in the bin.
  Occurrences skipped since the Check's Skip shipped do appear, since their
  record is already there, back to the retention window.
- Custom statuses stay out of scope.

### Decided

2026-12-24, by the maintainer:

8. **In the bin as well.** A missed one-off task is both on the timeline and in
   the Recycle Bin, labelled "Missed" there, since the bin is where Restore
   gets the task from.
9. **All skipped occurrences**, from JOBO's Skip and from Log as missed alike:
   they write the same record, and the user sees one kind of thing: planned,
   and it did not happen. Occurrences skipped before this ships appear too.
   This changes what [the skip's own note](jobo-skip-occurrence.md) says, that
   a skip takes the occurrence off the timeline; step 2 updates it.
10. **365 days.** The slice syncs whole, so it should not grow without end.
11. **Every surface, the Weekly Review, the AI briefings and MCP included**, as
    above.
12. **After the bin is emptied: Add again, not Restore.** The other way was to
    keep the whole task in the record for the year, so Restore always works.
    Then emptying the bin would not have deleted what it says it deletes, and the
    record would have had to outrank the deletion on every device.

### Building it

Each step is a PR of its own, and leaves the app right without the next.

1. **The record.** The slice, its merge in both tiers, the hook, the headless
   reader, `missedRowsReader`, the action, Undo, the bin's Restore and the
   live-task rule. A scenario walks save, push, pull and apply on a second device, and
   one has a peer that does not know the slice. Mutation-check the live-task
   rule.
2. **The app's views:** every surface in the table that is drawn by the app, the
   panel with Restore, Add again and Remove, the bin's label, the guard test, and a layout test beside
   `skippedEvent.layout.js`.
3. **Figures, reviews and AI:** daily, MONTH, JOBO and Weekly Review figures,
   the Check, the briefings, and MCP with its reference.
4. **The widgets**, on Android and iOS.
5. **The clients released on their own:** the launcher's snapshot (its drawing
   is in the launcher's repository), the Stream Deck, TRMNL and the Obsidian
   sidebar, on top of #2647.
6. **The words:** the README, the JOBO guide and the action's hint, which now
   says only that the task moves to the Recycle Bin, in every language.

Steps 1 and 2 ship together at least: a record no view draws would only move
the figures. #2261 closes with step 2.

## MCP

Every day read already carries the day's note (`daily_note` in
`dayglance_get_today`, `dayglance_get_day` and the schedule resources), and
tasks in the Recycle Bin are never listed as tasks. The Missed tasks section, with
its reasons, was how an assistant saw the misses: "Read my last two weeks:
what do I keep missing, and why?" Since step 3 each day read also carries them as
data, in `missed` ([above](#reviews-and-ai)). No MCP tool is added, and the action is
not offered over MCP in this note.

## What stays as it is

- **No new task field**, and no change to how tasks sync (with decision 2's
  first answer). The one mark added, `_lineRetiredAt`, is on a Recycle Bin
  entry while it is in the bin.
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
   tasks logged before it would not be counted. **Reopened 2026-12-24:** see
   [Staying on the timeline](#staying-on-the-timeline), which reaches (b)'s
   figures without a task field.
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
