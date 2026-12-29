# dayGLANCE JOBO Guide

JOBO puts what you planned beside what you actually did. The **Plan** is your
day as you scheduled it. The **Do** is the work as it happened: when you
started, when you stopped, how far you got. JOBO keeps a record of each piece
of work, compares it with the plan, and at the end of the day helps you decide
what comes next for anything left unfinished.

This guide covers turning it on, recording work, reading the comparison, the
end-of-day Check, the statistics, and how it behaves on phones, tablets and
across devices.

---

## Turning it on

JOBO is **experimental and off by default**. With it off, nothing in the app
changes.

Turn it on under Settings → **Features** → **Experimental** → **JOBO view**,
on phones and on desktop alike.

The switch is per device, so turn it on wherever you want to use it. See
[Devices and sync](#devices-and-sync) for what that means for your records.

Once it is on, JOBO is a view like the others:

- **Desktop and landscape tablets:** the sixth view, on key **`6`** and in the
  view cycler.
- **Phones and tablets held upright:** a view in the timeline's view switcher.

---

## The basics

### Plan and Do

| | What it is | Where it comes from |
|---|---|---|
| **Plan** | A task's scheduled block | Your timeline, as you planned it |
| **Do** | One piece of work actually done | Recorded as you work: see below |

A **Do record** is either an interval (from 9:10 to 9:50) or, when only the
moment of completion is known, a point in time. Each has a **progress**:
Started, Partial, Mostly or Completed.

Two rules hold throughout:

- **A Do never changes your plan.** Recording work does not move, resize or
  complete the task.
- **A Do keeps what it recorded.** Its title and the plan it was measured
  against are captured when it is created, so renaming, moving or deleting the
  task later does not rewrite history.

### Where Do comes from

| Source | What is recorded |
|---|---|
| **Completing a task** | The moment you checked it off. Every way of completing counts: the checkbox in any view, a widget, voice, the MCP server, an Obsidian checkbox. A completion seen by two devices is recorded once. |
| **Adding it yourself** | Any interval, linked to a task or left as unplanned work. |
| **Focus sessions** | The time you actually worked, without pauses or breaks. See [Focus sessions](#focus-sessions). |

Unchecking a completed task keeps its Do and drops its progress to Partial.

---

## The JOBO view

On desktop the view has two columns on one hour axis:

- **Plan** on the left is your ordinary day timeline. Everything works as in
  DAY: drag, resize, click to add, the context menu, Frames and the task cards.
- **Do** on the right shows the recorded work, with the same NOW line.

Do cards are drawn with **stripes in the task's colour**, so a record never
passes for a plan block. Work with no task is drawn in purple. Each card shows
its interval and progress, and how it compared with the plan: for example
"Started 10 min late · Finished 20 min late · On estimate". Hovering a card
highlights its counterpart on the other side.

Above the columns:

- **The date row** shows the day's figures: Scheduled tasks, Recorded time,
  Late starts, Late finishes and Ran long. Hover a figure for exactly what it
  counts. The chart button at the end opens the full
  [statistics](#statistics).
- **The Plan / Do row** has **Check** (the [end-of-day review](#the-check)),
  **Add Do**, and **Notes** for a notes sidebar with the Daily Note and the
  selected task's notes.

### Recording and editing work

- **Add:** click an empty spot in the Do column to add a 30-minute Do there,
  or use **Add Do**. In the editor, type to find a task to link it to, or
  leave it unlinked as unplanned work.
- **Move and resize:** drag a Do card, or drag its bottom edge. Times snap to
  15 minutes, as everywhere in the app.
- **Edit:** the pencil on a card opens the editor: date, start, end and
  progress, with Delete. The title shows but cannot be changed: a Do keeps the
  title it was recorded with, even if the task is renamed later. To record
  work under another title, add a new Do and delete the old one.
- **Another session:** the **+** on an unfinished Do logs another session of
  the same task.
- **Undo and redo:** `Ctrl/Cmd + Z` and `Ctrl/Cmd + Shift + Z`, as for any
  other change.

### Completion moments

Checking a task off records *when*, not *how long*. It appears on the Do side
as a marker at that time. To record the actual work, drag the marker into an
interval, or press `Enter` on it and type the start and end.

When the task had a planned duration, JOBO may draw an **estimate** ending at
the completion, with a dashed outline. An estimate is a guess, not a
measurement: it is left out of recorded time and exact comparisons until you
choose **Keep as shown** or set the times yourself.

### Completed, and completing the task

A Do linked to a task cannot be marked **Completed** on its own: whether the
task is finished is the task's own checkbox. The editor offers **Complete
task**, which checks the task off exactly as its checkbox does, and the
completion is recorded as a Do of its own. Unlinked work can be marked
Completed directly.

### Make a task

Unplanned work sometimes turns out to need a task of its own. An unlinked Do
that is not marked Completed offers **Make a task**, in the editor and in the
Check. It opens the new-task form for the Inbox with the Do's title and tags.
Saving creates the task first, then links the Do to it, so the Do takes the
task's colour and its Check entry offers the task's next step. The Do still
counts as unplanned work, since it had no plan when it happened.

If the Do changed in the meantime (edited, deleted, or linked on another
device) or the link cannot be saved, the task is still made but stays
unlinked, and a message says so. Undo takes the two steps back in turn: the
first removes the link, the second the new task.

---

## Focus sessions

With JOBO on, [Focus Mode](../README.md#focus-mode) records the time you
actually work as Do:

- **Only work counts.** Pausing closes a session and resuming opens a new one.
  Breaks never count.
- **One task in the block:** each work phase is recorded automatically as
  Partial when it ends or is skipped, and the break starts as usual.
- **Several tasks, or leaving Focus early:** a short review asks which task
  you worked on and offers **Task completed**, **Still in progress** or
  **Don't record**.
- **A task you already checked off** is not asked about again. If it was the
  only one, its time is saved without a review; in a block with several tasks
  the review only asks which task the time belongs to.
- **Times are rounded to the minute**, so the recorded total can differ
  slightly from the timer.

**Task completed** saves the work first, then checks the task off. If a save
fails, the review stays open and says so, and nothing is completed until the
work is saved.

---

## The Check

**Check** is the end-of-day review: a journal of the day, one entry per piece
of work, each with its plan against what actually happened, its sessions,
progress and timing, and a link to the task's notes.

At the top, a line says how many tasks from the day still need a next step, or
that every one has one.

### The next step for each entry

Each entry offers one action, chosen by the task's state now:

| The task now | Offers | What it does |
|---|---|---|
| Unfinished, still on that day | **Continue** | Moves the task to tomorrow at its planned time, with what is left of the plan, rounded up to 15 minutes. If nothing timed was recorded, or the work already took as long as planned or longer, it keeps the full planned duration. An all-day task stays all-day. |
| Finished | **Add follow-up** | Opens the new-task form with the task's project, tags and colour. The follow-up starts unscheduled. |
| In the Inbox or a project's list, with work recorded | **Schedule…** | Opens the task editor on tomorrow, since there is no planned time to carry. |
| Unlinked work | **Make a task** | See [Make a task](#make-a-task). |
| Already moved to another day | **Next: Fri 9:00** | Nothing to do: it has been continued already. |
| A recurring occurrence | Nothing | The next occurrence carries the work on. |
| A task since deleted or archived | Nothing | There is nothing left to move. |

"Tomorrow" means the day after today, not after the day you are reviewing: a
Monday reviewed on Wednesday continues on Thursday. If the slot clashes with
a calendar event, Continue says so and moves nothing.

### Not started

Below the journal, **Not started** lists the tasks planned for the day that
ended with nothing recorded and are not completed. An all-day task appears
there once its day has passed. A task of your own offers:

- **Continue**, to tomorrow at its planned time with its full duration;
- **Move to Inbox**, or **Move to its project** when it has one;
- **Log as missed**, once its planned end has passed: it asks why, writes a
  line under **Missed tasks** in that day's note, and moves the task to the
  Recycle Bin, leaving it on the timeline marked as missed (see [Missed tasks](../README.md#missed-tasks));
- **Delete**, to the Recycle Bin.

A task from a task calendar offers Continue only, since a move or a delete
here would not reach its calendar.

A recurring occurrence is never moved or deleted from here: the next
occurrence carries the work on. On today's Check, a timed occurrence whose
planned time is over also offers **Skip this occurrence**, to say you
decided not to do it today. Skip asks why, optionally, and writes a line
under **Missed tasks** in the day's note, as Log as missed does elsewhere,
so a recurring miss has one record wherever you logged it. The occurrence
moves to the **Skipped** group, and stays in its place on the timeline, hatched,
struck through and labelled "Missed", with its time free. Skip changes that
one date only, never the series. The Check does not offer it on past days,
or for an all-day occurrence; there, the occurrence's right-click menu
offers Log as missed, which skips it the same way.

### Skipped

**Skipped** lists the day's skipped occurrences, and the one-off tasks logged
as missed that day, which it calls Missed. Each shows the plan it had when you
skipped or logged it. A later change to the series does not rewrite that plan.
If you complete the occurrence after all, or record work against it, its row
says **Completed later** or **Work recorded**. An occurrence's row offers
**Restore**, which puts it back on the timeline as it was. A missed one-off
task's offers Restore while the task is in the Recycle Bin, and **Add again**
once it is not: a new task filled in from the record.

Continue, Skip, Restore and the Not started actions can be undone from the
entry itself, and each is one step of the app's normal undo history. Undoing
a skip or a restore changes nothing if the occurrence has changed since, for
example on another device. Undoing a Skip or a Log as missed also removes its
line from the note, unless you have edited the line since. Restore in the
Skipped group leaves the note alone: by then the line is a record of what
happened. A follow-up or a task made
from a Do is undone like any new task. The Check never changes the times or
progress of your Do records; the only change it makes to one is the link that
Make a task adds.

---

## Statistics

The figures in the date row describe the day. The chart button opens **JOBO
statistics**, with **Day**, **Week**, **Month** and **All time** tabs. The
arrows beside the dates step to the day, week or month before or after, so
you can look back without leaving the panel:

| Section | What it shows |
|---|---|
| **Overview** | Scheduled tasks completed, recorded time, tasks with no Do recorded, and how many could be compared with their plan. |
| **Plan vs actual** | Late starts, late finishes, ran long and within plan, out of the tasks that could be compared. |
| **Execution** | Do records, how many tasks were done in a single session or split across several, and the Do records' own progress (Marked completed, Mostly, Partial, Started). |
| **Plan changes** | How often a task's plan changed between when it was first planned and when the work was done: its start, finish or duration. |
| **Priority** | Completion, recorded time and comparisons by priority. |
| **Timing detail** | Overlapping time, time inside and outside the plan, the longest span, and the largest late start, late finish and overrun. |

The **?** beside a section's heading explains its figures: what each one
counts, and what it is counted out of. It opens under the heading and closes
with a second press, on a phone as on a desktop.

How the numbers are counted:

- **Recorded time** is measured intervals only. Overlapping records count once.
  Estimates and completion moments without times are not included.
- **Sessions against the same plan count once** in the comparisons: the same
  task with the same planned date, start and duration, however many sessions
  or days the work took. Work against a different plan, for example after the
  task was moved to another day, is compared separately.
- **There is no margin** in the comparisons: a start one minute after the
  plan is a late start, and on time means the planned minute exactly.
- **Missed recurring occurrences** on past days are not counted: only
  occurrences that were completed, changed, skipped, or have work recorded.
- **A skipped occurrence counts as planned and not done,** and so does a
  one-off task logged as missed, so skipping never
  raises a completion rate, here, in MONTH or in the daily summary. It is not
  counted under No Do recorded or compared with its plan. The Scheduled tasks
  tile's tooltip and the Overview say how many occurrences were skipped. One
  completed after the skip counts as done. A restored occurrence keeps its
  place in the past day's figures.

---

## Past days in the other views

With JOBO on, the other views show what was done as well as what was planned:

- **DAY, MULTI and WEEK:** on past days, and today up to the NOW line,
  recorded work appears as striped cards at the times it happened. A completed
  task's plan block gives way to its Do once its planned time is over. An
  unfinished task keeps its plan block beside its Do, so what is still owed
  stays in sight.
- **MONTH:** a day's bars follow the recorded work.
- **SCHED:** a task card carries a striped **Do** badge with the time recorded
  that day.

Clicking a recorded card shows the interval and **Open in JOBO**, which opens
JOBO at that time, where it can be edited. Only measured times appear outside
JOBO: estimates and comparisons stay inside it.

---

## On the phone

The phone shows Plan and Do side by side on the timeline, sharing the width:

- **One side is wide**, with full cards. The other is a **narrow lane of
  bars** at the same times.
- **To swap,** tap the narrow lane or the **⇄** button on the divider. Tapping
  a bar swaps and highlights that item.
- **Plan opens wide** for today and later, **Do** for past days.
- **Tap a card** to highlight its counterpart on the other side.

The date header adds JOBO's buttons:

- **Side by side** shows Plan and Do at half width each, both as cards, for
  comparing. Your choice is remembered on the device.
- **Check** and **Statistics** open as sheets, with the same content as on
  desktop.
- **Add Do** adds a Do.

To record work, tap an empty spot on the wide Do side, or tap a Do card to
edit it in a sheet. Each change shows a toast with **Undo**. Do cards cannot be
dragged on the phone, so set exact times in the editor.

**Tablets:** held upright, a tablet uses the phone's layout. In landscape it
shows the desktop view.

---

## Devices and sync

- **Do records sync with the rest of your data,** on every sync method.
  Backups include them.
- **The switch is per device, the records are not.** A device with JOBO off
  still keeps, syncs and merges everyone's records; nothing is lost by turning
  it off.
- **Records are created by devices with JOBO on.** A device with JOBO off
  records no Do itself. When its completion syncs to a device with JOBO on,
  that device records it if it had already seen the task unfinished; a task it
  first sees as already completed is not recorded, and turning JOBO on later
  does not create records for earlier completions. To be sure every
  completion is recorded, turn JOBO on on every device where you complete
  tasks.
- **Shared households:** with multi-user on, JOBO shows only the work visible
  to you, as the rest of the app does.
- **Occurrence edits sync per date.** A skip, a move or a deleted occurrence
  made on one device survives an edit to the same series on another before
  they sync. Only two edits to the same occurrence compete: the later one is
  kept. Edits made by an older app version follow the old rule until every
  device is updated.

---

## Good to know

- **Deleting a task keeps its Do records,** under the title they recorded.
- **Editing a task does not change the work already recorded** against it.
- **JOBO's own Plan column always shows the plan,** even on past days: the
  recorded work is on its Do side.
- **LIST** shows the plan only.
