// The energy axis (#2331): whether a timed block is EFFORT or RESTORE, as the
// app's summary strip counts it and its cards mark it. Moved here from the
// app's src/utils/energyAxis.js (now a re-export shim) so the MCP read surface
// (@glance-apps/dayglance-mcp) reports the energy the app shows (#2613).

// The app's tag rule (src/utils/taskUtils.js extractTags, mirrored by hand as
// in title.js): a letter, then letters, digits, _, - and /, lowercased, with a
// web address matched first and skipped, so …/guide#setup is not a tag.
const TAG_OR_ADDRESS = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)|#(\p{L}[\p{L}\p{N}_/-]*)/gu;
const tagsOf = (title) => [...title.matchAll(TAG_OR_ADDRESS)]
  .filter((m) => m[1] === undefined)
  .map((m) => m[2].toLowerCase());

// Energy axis (summary strip phase 2): every timed block is either EFFORT
// (output — work, meetings, errands) or RESTORE (input — meals, movement,
// rest). Binary by design, and the labels are deliberately judgment-free:
// "Effort/Restore", never "Grind". Tone decides whether the strip reads as
// clarifying or as scolding.
//
// Resolution order:
//   1. Explicit per-block override (task.energy) — the user's word is final.
//   2. Keyword match on the block's #tags and title words, or a Chinese
//      phrase anywhere in the title → restore.
//   3. Everything else → effort.
//
// Effort is the fallback because scheduled blocks are output by default; the
// keyword list only argues a block INTO restore, never out of it, so a wrong
// guess is always one tap away from correct via the override.
//
// Deliberately NOT derived from GTD frame energyLevel: that field means energy
// REQUIRED for the frame's work ("high energy → deep/complex work, low energy →
// admin/easy tasks" — see ai-prompts.js). A low-energy frame is still effort,
// so mapping it to restore would misclassify exactly the admin blocks it
// describes.

export const ENERGY_EFFORT = 'effort';
export const ENERGY_RESTORE = 'restore';

const isOverride = (energy) => energy === ENERGY_RESTORE || energy === ENERGY_EFFORT;

// Conservative on purpose — false "restore" reads worse than false "effort",
// and the per-block override exists for everything this list misses. Matched
// against whole words only, so "restaurant" never matches "rest". The Android
// launcher provider keeps a copy for device events (LauncherDeviceEvents.kt);
// launcherDeviceEvents.fixture.test.js holds the two equal.
//
// Every language the app ships, matched whatever the interface language is: a
// title is written in whatever the user thinks in (#2331, where every block a
// Chinese-speaking user wrote resolved to Effort). Base forms only, and a word
// that is also an ordinary word elsewhere is left out: French "repos" (rest)
// is English "repos", "course" (run) is an errand, "marche" is "it works";
// German and French "pause" is the English verb ("Pause the campaign"),
// Polish "spacer" (walk) and "sen" (sleep) are "spacer" and "Sen."; German
// "laufen" (run) is also software running. Inflected forms are a miss,
// never a false match, and the override covers them.
const RESTORE_WORDS = {
  en: [
    'health', 'gym', 'workout', 'exercise', 'run', 'running', 'walk', 'yoga',
    'meditate', 'meditation', 'breakfast', 'lunch', 'dinner', 'meal', 'eat',
    'break', 'rest', 'nap', 'sleep', 'recharge', 'recovery',
    'relax', 'relaxation', 'unwind', 'chill',
  ],
  de: [
    'fitnessstudio', 'joggen', 'spaziergang', 'spazieren', 'meditieren',
    'frühstück', 'mittagessen', 'abendessen', 'essen', 'mittagspause',
    'nickerchen', 'schlafen', 'schlaf', 'erholung', 'entspannen', 'entspannung',
  ],
  es: [
    'gimnasio', 'ejercicio', 'correr', 'caminar', 'paseo', 'meditar', 'meditación',
    'desayuno', 'almuerzo', 'comida', 'cena', 'comer', 'descanso', 'descansar',
    'siesta', 'dormir', 'relajarse',
  ],
  fr: [
    'exercice', 'courir', 'promenade', 'méditer', 'méditation', 'déjeuner',
    'dîner', 'repas', 'manger', 'sieste', 'détente', 'détendre',
  ],
  it: [
    'palestra', 'allenamento', 'esercizio', 'corsa', 'correre', 'camminata',
    'passeggiata', 'meditare', 'meditazione', 'colazione', 'pranzo', 'pasto',
    'mangiare', 'pausa', 'riposo', 'pisolino', 'dormire', 'rilassarsi',
  ],
  pl: [
    'siłownia', 'trening', 'ćwiczenia', 'bieg', 'bieganie', 'spacerować', 'joga',
    'medytacja', 'śniadanie', 'obiad', 'kolacja', 'posiłek', 'jedzenie',
    'przerwa', 'odpoczynek', 'drzemka', 'spanie', 'relaks',
  ],
  pt: [
    'ginásio', 'treino', 'exercício', 'corrida', 'caminhada', 'passeio',
    'meditação', 'almoço', 'jantar', 'refeição', 'descanso', 'descansar',
    'soneca', 'sesta', 'relaxar',
  ],
  uk: [
    'спортзал', 'тренування', 'біг', 'прогулянка', 'йога', 'медитація',
    'сніданок', 'обід', 'вечеря', 'їжа', 'перерва', 'відпочинок', 'сон',
    'дрімота', 'релакс',
  ],
};
export const RESTORE_KEYWORDS = new Set(Object.values(RESTORE_WORDS).flat());

// Chinese puts no space between words, so no word can be split out of a
// title; these are matched as substrings instead ("中午吃饭" holds "吃饭").
// Two characters at least, each naming the restoring thing itself; a word
// that also has a working sense is left out (锻炼 is to exercise and also to
// build a skill, 运动 is also a campaign). Simplified, then the Traditional
// forms where they differ.
export const RESTORE_PHRASES = [
  '早餐', '早饭', '午餐', '午饭', '晚餐', '晚饭', '吃饭', '用餐',
  '午休', '午睡', '小睡', '休息', '睡觉', '健身', '跑步', '散步',
  '瑜伽', '冥想', '放松',
  '早飯', '午飯', '晚飯', '吃飯', '睡覺', '放鬆',
];

/**
 * @param task Timeline block (needs title; energy optional).
 * @returns 'effort' | 'restore'
 */
export function deriveBlockEnergy(task) {
  if (isOverride(task?.energy)) return task.energy;
  return titleEnergy(task?.title);
}

/** What a title alone argues for: restore on a keyword or phrase, else effort. */
function titleEnergy(rawTitle) {
  const title = rawTitle || '';
  const words = new Set([
    ...tagsOf(title),
    ...title.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean),
  ]);
  for (const w of words) {
    if (RESTORE_KEYWORDS.has(w)) return ENERGY_RESTORE;
  }
  if (RESTORE_PHRASES.some((phrase) => title.includes(phrase))) return ENERGY_RESTORE;
  return ENERGY_EFFORT;
}

/**
 * What the block resolves to and why (#2331, the card's marker; #2613, the MCP
 * blocks): `energy` as deriveBlockEnergy gives it, `setByUser` when that is
 * the user's own override, and `source` saying where it came from: 'set' (the
 * override), 'title' (a restore keyword or phrase in the title) or 'default'
 * (effort, the fallback).
 *
 * @returns {{ energy: 'effort' | 'restore', setByUser: boolean, source: 'set' | 'title' | 'default' }}
 */
export function blockEnergySource(task) {
  if (isOverride(task?.energy)) return { energy: task.energy, setByUser: true, source: 'set' };
  const energy = titleEnergy(task?.title);
  return { energy, setByUser: false, source: energy === ENERGY_RESTORE ? 'title' : 'default' };
}
