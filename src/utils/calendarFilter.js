// The calendar filter (#2307): what the calendar views leave out, on this
// device only. Two parts, applied together:
//
// - the TAG filter (useTagFilter's selectedTags): a tagged task shows only if
//   one of its tags is selected; untagged tasks and imported events always show;
// - HIDE PROJECTS (useTagFilter's hiddenProjects): a task whose project the
//   user ticked is left out, e.g. "Household" while at work.
//
// It is a VIEW filter and nothing else, both its parts. A hidden task still
// occupies its time: frames' free slots, scheduling, day occupancy, the frame
// nudge, focus, the dial, widget and launcher snapshots and the MCP read model
// read the day without it. In App.jsx it rides getCalendarTasksForDate,
// getDayDisplayForDate and the continuations only; getTasksForDate is the day
// as it holds, with no filter (hooks/useDayReads.js).
//
// Pure, so the rules and the count are tested without the app.

import { extractTags, dateToString } from './taskUtils.js';
import { isActiveProject } from './inboxProjectGroups.js';
import { projectRecurrenceOf } from './repeatingProject.js';

export const HIDDEN_PROJECTS_KEY = 'day-planner-hidden-projects';

/** The saved list, as the hook's initialiser reads it: anything unreadable is no list. */
export function readHiddenProjects(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(HIDDEN_PROJECTS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * The tag filter's rule (OR): untagged tasks and imported events always show;
 * with no tag selected, tagged tasks are hidden; otherwise a tagged task shows
 * when it carries a selected tag.
 */
export function passesTagFilter(task, selectedTags = []) {
  const taskTags = extractTags(task.title);
  if (task.imported || taskTags.length === 0) return true;
  if (selectedTags.length === 0) return false;
  return selectedTags.some((tag) => taskTags.includes(tag));
}

const NONE = new Set();

/**
 * The saved hidden list minus what the "Hide projects" section does not offer:
 * an archived, completed, deleted or unknown project, or every project while
 * Goals & Projects is off. Ignored at READ time, never pruned from the saved
 * list (the Inbox filter's rule, #2137): projects keep arriving after the
 * first load, and one unarchived comes back hidden as it was. Whatever is
 * live can therefore always be unticked in the section.
 *
 * @returns {Set<string>} project ids as strings
 */
export function liveHiddenProjectIds(hidden = [], projects = [], { enabled = true } = {}) {
  if (!enabled || !Array.isArray(hidden) || hidden.length === 0) return NONE;
  const offered = new Set((projects || []).filter(isActiveProject).map((p) => String(p.id)));
  const live = new Set();
  for (const id of hidden) if (id != null && offered.has(String(id))) live.add(String(id));
  return live.size ? live : NONE;
}

/**
 * How much of a group (an area, a goal, the standalone projects) is hidden:
 * 'all' | 'some' | 'none' of `ids` in the live hidden set (#2332).
 */
export function hiddenGroupState(liveHidden = NONE, ids = []) {
  if (!ids.length) return 'none';
  const hidden = ids.filter((id) => liveHidden.has(String(id))).length;
  return hidden === 0 ? 'none' : hidden === ids.length ? 'all' : 'some';
}

/**
 * Ticking a group in Hide projects (#2332), the Inbox filter's rule
 * (toggleProjectGroup): every project in it hidden becomes none of them,
 * anything less becomes all of them. The rest of the saved list, stale ids
 * included, is kept as it was. Ids compare as strings, as everywhere the list
 * is read. A group hides the projects it holds NOW: a project added to the
 * goal later shows until it is ticked, as the Inbox filter selects.
 */
export function toggleHiddenGroup(hidden = [], ids = []) {
  if (!ids.length) return hidden;
  const saved = new Set(hidden.map(String));
  const wanted = new Set(ids.map(String));
  if (ids.every((id) => saved.has(String(id)))) return hidden.filter((id) => !wanted.has(String(id)));
  return [...hidden, ...ids.filter((id) => !saved.has(String(id)))];
}

/** Whether hide-projects leaves this task out. A task with no project never is. */
export function isHiddenByProject(task, liveHidden = NONE) {
  if (!liveHidden.size || !task) return false;
  const { projectId } = task;
  if (projectId == null || projectId === '') return false;
  return liveHidden.has(String(projectId));
}

// A repeating project's own setting (#2565 follow-ups): how its all-day series
// stand on the calendar. `project.seriesOnCalendar` is 'summary' (one chip
// per project and day, its tasks ticked from the chip's list) or 'hidden'
// (ticked on the project card alone); absent is each task as its own chip.
// Either way the occurrences leave the calendar's list of tasks, the GLANCE
// agenda, Overdue and SCHED's rows. It is the PROJECT's setting, not this
// device's filter: it travels with the project row to every device, and the
// filter button does not count it. Like the filter it is display-only:
// nothing that schedules or measures the day reads it, and an all-day task
// holds no time anyway.
export const SERIES_MODE_FIELD = 'seriesOnCalendar';
export const SERIES_EACH = 'each';
export const SERIES_SUMMARY = 'summary';
export const SERIES_HIDDEN = 'hidden';
// The switch this setting grew from: true was what 'hidden' is now. Still
// read, so a project saved with it keeps its series off.
export const LEGACY_HIDE_SERIES_FIELD = 'hideSeriesOnCalendar';

const NO_MODES = new Map();

/** The project's own setting, whatever its state: 'each', 'summary' or 'hidden'. */
export function seriesCalendarModeOf(project) {
  const mode = project?.[SERIES_MODE_FIELD];
  if (mode === SERIES_SUMMARY || mode === SERIES_HIDDEN) return mode;
  if (project?.[LEGACY_HIDE_SERIES_FIELD] === true) return SERIES_HIDDEN;
  return SERIES_EACH;
}

/**
 * The projects whose all-day series are not drawn task by task: active,
 * still repeating, set to 'summary' or 'hidden', and Goals & Projects on. A
 * project whose repeat was turned off shows its series again: its form no
 * longer offers the setting, so a setting it cannot show must not hide
 * anything.
 *
 * @returns {Map<string, 'summary'|'hidden'>} by project id as a string
 */
export function liveSeriesModes(projects = [], { enabled = true } = {}) {
  if (!enabled || !Array.isArray(projects)) return NO_MODES;
  const modes = new Map();
  for (const p of projects) {
    const mode = seriesCalendarModeOf(p);
    if (mode !== SERIES_EACH && isActiveProject(p) && projectRecurrenceOf(p)) modes.set(String(p.id), mode);
  }
  return modes.size ? modes : NO_MODES;
}

/**
 * How this row stands: 'summary' or 'hidden' for an occurrence of an all-day
 * series in such a project, null otherwise. An occurrence given a time of its
 * own (that date's exception) is a timed row, and shows; so do the project's
 * one-offs.
 */
export function seriesModeOfTask(task, modes = NO_MODES) {
  if (!modes.size || !task?.isRecurring || !task.isAllDay) return null;
  const { projectId } = task;
  if (projectId == null || projectId === '') return null;
  return modes.get(String(projectId)) ?? null;
}

/** Whether the row is left out of the calendar's tasks (summed up or hidden). */
export function isSeriesOffCalendar(task, modes = NO_MODES) {
  return seriesModeOfTask(task, modes) !== null;
}

/**
 * A list without those rows (only those of one mode, given `mode`); the list
 * itself when none is left out.
 */
export function withoutSeriesOffCalendar(list, modes = NO_MODES, { mode } = {}) {
  if (!modes.size) return list;
  const kept = list.filter((task) => {
    const own = seriesModeOfTask(task, modes);
    return own === null || (mode !== undefined && own !== mode);
  });
  return kept.length === list.length ? list : kept;
}

const SUMMED = [SERIES_SUMMARY];
// Every series the GLANCE agenda leaves out, which its Repeating projects
// lists instead: summed up in a chip or not shown.
export const SERIES_OFF_AGENDA = [SERIES_SUMMARY, SERIES_HIDDEN];

/**
 * One summary per project set to 'summary' that has an occurrence in the
 * list: the project, its occurrences in the list's order, and how many are
 * done. Ordered by the project's title. `include` names the modes summed up:
 * the calendar's chips are 'summary' alone; GLANCE's Repeating projects lists
 * 'hidden' ones too, every series the agenda leaves out.
 *
 * @returns {Array<{projectId: string, project: object, mode: string, tasks: object[], done: number, total: number}>}
 */
export function seriesSummaries(list, modes = NO_MODES, projects = [], { include = SUMMED } = {}) {
  if (!modes.size || !Array.isArray(list)) return [];
  const byId = new Map();
  for (const task of list) {
    if (!include.includes(seriesModeOfTask(task, modes))) continue;
    const id = String(task.projectId);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(task);
  }
  if (!byId.size) return [];
  const projectOf = new Map((projects || []).map((p) => [String(p?.id), p]));
  return [...byId.entries()]
    .map(([projectId, tasks]) => ({
      projectId,
      project: projectOf.get(projectId) || { id: projectId, title: '' },
      mode: modes.get(projectId),
      tasks,
      done: tasks.filter((t) => t.completed).length,
      total: tasks.length,
    }))
    .sort((a, b) => String(a.project.title || '').localeCompare(String(b.project.title || '')));
}

/**
 * The calendar filter as one function over a list of rows: the tag filter and
 * hide-projects together. Returns the list itself when nothing is left out.
 */
export function makeCalendarFilter({ selectedTags = [], liveHidden = NONE } = {}) {
  return (list) => {
    const kept = list.filter((task) => passesTagFilter(task, selectedTags) && !isHiddenByProject(task, liveHidden));
    return kept.length === list.length ? list : kept;
  };
}

const range = (from, to) => {
  const out = [];
  const last = new Date(`${to}T12:00:00`);
  for (const d = new Date(`${from}T12:00:00`); d <= last; d.setDate(d.getDate() + 1)) out.push(dateToString(d));
  return out;
};

/**
 * The dates the calendar on screen draws with the filter applied, for the
 * filter button's count. `mode` is the view on screen: the desktop cycler's
 * (effectiveViewMode), or on a phone and an upright tablet the toggle's
 * (mobileViewMode, whose 'grid' is MULTI's timeline). SCHED is none: it opts
 * out of the calendar filter and has its own.
 *
 * @returns {string[]} 'YYYY-MM-DD', no duplicates
 */
export function calendarFilterDates({
  mode, selectedDate, visibleDates = [], weekViewDates = [], dayViewColumns = [], monthViewRange = null,
}) {
  let dates;
  switch (mode) {
    case 'sched': return [];
    case 'month':
      dates = monthViewRange?.from && monthViewRange?.to ? range(monthViewRange.from, monthViewRange.to) : [];
      break;
    case 'week': dates = weekViewDates.map(dateToString); break;
    case 'day': dates = dayViewColumns.map((col) => col.dateStr || dateToString(col.date)); break;
    case 'list':
    case 'one':
    case 'jobo': dates = selectedDate ? [dateToString(selectedDate)] : []; break;
    default: dates = visibleDates.map(dateToString);
  }
  return [...new Set(dates)];
}

/**
 * How many of the dates' rows the filter leaves out: the tag filter and
 * hide-projects together, each task counted once. `rowsForDate` is the day's
 * rows before any filter (getTasksForDate(date)'s map).
 */
export function countHiddenOnDates(dateStrs, rowsForDate, filter) {
  let hidden = 0;
  for (const dateStr of dateStrs) {
    const all = rowsForDate(dateStr) || [];
    if (all.length) hidden += all.length - filter(all).length;
  }
  return hidden;
}
