import { describe, expect, it } from 'vitest';
import { buildBrainDumpContext } from './context.js';

const base = {
  areas: [{ id: 'area-1', name: 'Work' }, { id: 'area-2', name: '  ' }],
  goals: [
    { id: 'goal-1', title: 'Ship the app', status: 'active', areaId: 'area-1' },
    { id: 'goal-2', title: 'Done already', status: 'completed' },
    { id: 'goal-3', title: 'No status means open' },
  ],
  projects: [
    { id: 'proj-1', title: 'Launch  site', status: 'active', goalId: 'goal-1' },
    { id: 'proj-2', title: 'Finished', status: 'completed' },
    { id: 'proj-3', title: 'Put away', status: 'archived' },
    { id: 'proj-4', title: 'Paused', status: 'on-hold', goalId: 'goal-2' },
  ],
  tags: ['Work', 'work', 'obsidian', 'home'],
  provider: 'openai',
  todayDate: '2026-12-05',
  timezone: 'Europe/Berlin',
};

describe('buildBrainDumpContext', () => {
  it('gives every open area, goal and project an alias that maps back to its id', () => {
    const c = buildBrainDumpContext({ ...base, structure: true });
    expect(c.areas).toEqual([{ alias: 'A1', title: 'Work' }]);
    expect(c.goals).toEqual([
      { alias: 'G1', title: 'Ship the app', area: 'A1' },
      { alias: 'G2', title: 'No status means open', area: null },
    ]);
    expect(c.ids.goals.get('G1')).toBe('goal-1');
    expect(c.ids.goals.get('G2')).toBe('goal-3');
    expect(c.ids.areas.get('A1')).toBe('area-1');
    for (const p of c.projects) expect(base.projects.find((x) => x.id === c.ids.projects.get(p.alias)).title.replace(/\s+/g, ' ')).toBe(p.title);
  });

  // MUTATION: list a completed or archived project, and a task can be
  // proposed into a project the create planner then refuses.
  it('lists only what is open, and names a project\'s goal only when that goal is listed', () => {
    const c = buildBrainDumpContext({ ...base, structure: true });
    expect(c.projects.map((p) => p.title)).toEqual(['Launch site', 'Paused']);
    expect(c.projects[0].goal).toBe('G1');
    expect(c.projects[1].goal).toBeNull(); // its goal is completed, so it has no alias
    expect([...c.ids.projects.values()]).not.toContain('proj-2');
    expect([...c.ids.projects.values()]).not.toContain('proj-3');
  });

  // MUTATION: ignore the scoping, and another household member's project
  // titles are sent to the provider and offered as destinations.
  it('leaves out what this user does not see', () => {
    const c = buildBrainDumpContext({ ...base, structure: true, isVisible: (e) => e.id !== 'proj-1' && e.id !== 'goal-3' });
    expect(c.projects.map((p) => p.title)).toEqual(['Paused']);
    expect(c.goals.map((g) => g.title)).toEqual(['Ship the app']);
  });

  it('says which wording of the priority rule the prompt carries', () => {
    expect(buildBrainDumpContext({ ...base, structure: true, provider: 'nano' }).priorityRule).toBe('brief');
    for (const provider of [undefined, 'apple', 'openai', 'ollama']) expect(buildBrainDumpContext({ ...base, structure: true, provider }).priorityRule).toBe('full');
  });

  it('says whose priorities are checked against the text: the on-device models\'', () => {
    for (const provider of ['apple', 'nano']) expect(buildBrainDumpContext({ ...base, structure: true, provider }).ratedInText).toBe(true);
    for (const provider of [undefined, 'openai', 'ollama']) expect(buildBrainDumpContext({ ...base, structure: true, provider }).ratedInText).toBe(false);
  });

  // D5.
  it('sends no structure at all when Goals & Projects is off', () => {
    const c = buildBrainDumpContext({ ...base, structure: false });
    expect(c.structure).toBe(false);
    expect(c.areas).toEqual([]);
    expect(c.goals).toEqual([]);
    expect(c.projects).toEqual([]);
    expect(c.ids.projects.size).toBe(0);
  });

  // Two replies' goals and projects cannot be put together (parts.js), so
  // only a provider that is asked for tasks alone is asked in parts.
  // MUTATION: set `parts` before the structure check, and a provider that
  // makes projects would be asked for them a paragraph at a time.
  it('says a provider is asked in parts only where it is asked for tasks alone', () => {
    const apple = buildBrainDumpContext({ ...base, structure: true, provider: 'apple' });
    expect(apple.structure).toBe(false);
    expect(apple.parts).toEqual({ tokens: 250, max: 8 });
    for (const provider of [undefined, 'openai', 'ollama', 'nano']) {
      expect(buildBrainDumpContext({ ...base, structure: true, provider }).parts).toBe(null);
      // Tasks alone because the user switched structure off: still one call.
      expect(buildBrainDumpContext({ ...base, structure: false, provider }).parts).toBe(null);
    }
  });

  // D14.
  it('offers the tag vocabulary without duplicates and without obsidian', () => {
    const c = buildBrainDumpContext({ ...base, structure: false });
    expect(c.tags).toEqual(['work', 'home']);
  });

  it('caps the tags, and caps the projects lower for a local model', () => {
    const projects = Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, title: `Project ${i}`, status: 'active' }));
    const tags = Array.from({ length: 80 }, (_, i) => `tag${i}`);
    expect(buildBrainDumpContext({ ...base, projects, tags, structure: true }).projects).toHaveLength(150);
    expect(buildBrainDumpContext({ ...base, projects, tags, structure: true, provider: 'ollama' }).projects).toHaveLength(60);
    expect(buildBrainDumpContext({ ...base, projects, tags, structure: true }).tags).toHaveLength(50);
  });
});
