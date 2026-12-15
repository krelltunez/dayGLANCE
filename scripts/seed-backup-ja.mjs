// The Japanese demo data (seed-demo-data-ja.js) as a dayGLANCE backup file,
// to restore on a phone for the captures that have to come from a real
// device: the home-screen widget frames.
//
// Restoring REPLACES the device's data (Settings > Backup > Restore), so use
// a test device or a fresh install, and set the device's language to
// Japanese first.
//
// The seed is dated relative to the day it runs, so generate the file for the
// day you will capture on:
//
//   node scripts/seed-backup-ja.mjs 2026-12-16      # -> dayglance-demo-ja-2026-12-16.json
//
// It runs the seed in a sandbox with a stand-in localStorage and a clock set
// to that day, 11:20, then writes the keys the way the app's export and its
// folder backups do: the data fields by name, every other day-planner-* key
// (frames, today's routines, view modes) under deviceSettings, which the
// restore applies first.

import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const day = process.argv[2] ?? new Date().toISOString().slice(0, 10)
if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Expected a date as YYYY-MM-DD, got ${day}`)
const [y, m, d] = day.split('-').map(Number)
const AT = new Date(y, m - 1, d, 11, 20).getTime()

const store = new Map()
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}
class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : [AT])) }
  static now() { return AT }
}
vm.runInNewContext(fs.readFileSync(path.join(here, 'seed-demo-data-ja.js'), 'utf8'),
  { localStorage, Date: FixedDate, console: { log: () => {} } })

const json = (k, fallback) => (store.has(k) ? JSON.parse(store.get(k)) : fallback)
const DATA_KEYS = {
  tasks: 'day-planner-tasks',
  unscheduledTasks: 'day-planner-unscheduled',
  recycleBin: 'day-planner-recycle-bin',
  recurringTasks: 'day-planner-recurring-tasks',
  routineDefinitions: 'day-planner-routine-definitions',
  habits: 'day-planner-habits',
  habitLogs: 'day-planner-habit-logs',
  habitsEnabled: 'day-planner-habits-enabled',
  routinesEnabled: 'day-planner-routines-enabled',
  goals: 'day-planner-goals',
  projects: 'day-planner-projects',
  areas: 'day-planner-areas',
  goalsProjectsEnabled: 'day-planner-goals-projects-enabled',
  dailyNotes: 'day-planner-daily-notes',
}
const data = { darkMode: true, gettingStartedDismissed: true }
for (const [field, key] of Object.entries(DATA_KEYS)) data[field] = json(key, undefined)
const taken = new Set(Object.values(DATA_KEYS))
data.deviceSettings = Object.fromEntries([...store].filter(([k]) => k.startsWith('day-planner-') && !taken.has(k)))

const out = path.resolve(`dayglance-demo-ja-${day}.json`)
fs.writeFileSync(out, JSON.stringify({ version: 1, exportedAt: new Date(AT).toISOString(), data }, null, 2))
console.log(out, `${data.tasks.length} scheduled, ${data.unscheduledTasks.length} in the inbox`)
