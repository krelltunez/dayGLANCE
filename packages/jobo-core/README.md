# @glance-apps/jobo-core

The read rules of JOBO, dayGLANCE's plan-versus-actual ledger: what a Do
record is, how a day's plan and its record are laid side by side, and what
the Check says about the two. One copy, used by the app's JOBO view and by
anything that answers for it (the MCP read surface).

Pure: no storage, React, browser globals or clock. The caller supplies the
tasks, the ledger's records and the date.

| Module | What it holds |
| --- | --- |
| `core.js` | The Do record: validation, creation, edits, linking, tombstones, and the comparison of a record to its plan (`compareExecutionToPlan`, `summarizeTiming`). `pickJoboRecord` is re-exported from `@glance-apps/dayglance-vault`. |
| `viewDates.js` | Civil dates and clock minutes. |
| `occurrence.js` | `resolveOccurrence`: one occurrence of a series, its date's exception over the template. |
| `recurringSubtasks.js` | The subtasks ticked on one occurrence. |
| `recurringInstance.js` | `recurringTaskInstance`: an occurrence, task-shaped. |
| `missedRows.js` | `missedRowsReader(state)`: what a date shows of the tasks missed on it, one-off (the vault package's `missedTasks`) and skipped occurrences alike. `missedOneOffRows` is its one-off half, for figures over many days; `daySkips` puts those beside a day's skips, for the Check and `summarizeJoboDayModel`. |
| `skipOccurrence.js` | An occurrence skipped from the Check: the exception that marks it, its frozen plan, what it is now (`skippedOccurrences`, `skipState`), and its totals over a range. |
| `completionMarker.js` | The marker of a completion with no measured time. |
| `viewModel.js` | The day model: `buildJoboDayModel`, `projectJoboRecords`, `buildJoboTaskResolver`, `timedSliceOnDate`. |
| `pastDay.js` | The index of measured time by day (`buildPastDayIndex`), cut to the days it fell on. |
| `dayStats.js` | A day's figures (`summarizeJoboDayModel`). |
| `checkSummary.js` | The Check's summary of a day (`buildCheckSummary`). |

What stays in the app: the ledger's storage and its only writer
(`useJoboLedger`), the completion detector, and everything that writes.

Tests: `npm test` here, or the repository's suite.
