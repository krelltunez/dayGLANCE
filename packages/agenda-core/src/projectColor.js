// The colour palette and a project's colour, shared by the app (its pickers and
// every view that draws a project, through src/utils/colorUtils.js) and by MCP
// (@glance-apps/dayglance-mcp and the desktop's write tools), so an agent is
// told the colour the user sees and can choose only what the app offers.
// Stored as the Tailwind class; on the wire, the plain name.

/** The colours the app offers for a task, project, goal or area. */
export const TASK_COLORS = [
  { name: 'Blue',   class: 'bg-blue-500' },
  { name: 'Purple', class: 'bg-purple-500' },
  { name: 'Green',  class: 'bg-green-500' },
  { name: 'Orange', class: 'bg-orange-500' },
  { name: 'Pink',   class: 'bg-pink-500' },
  { name: 'Indigo', class: 'bg-indigo-500' },
  { name: 'Red',    class: 'bg-red-500' },
  { name: 'Teal',   class: 'bg-teal-500' },
  { name: 'Yellow', class: 'bg-yellow-500' },
];

/** Default color for projects with no explicit color and no parent goal. */
export const PROJECT_FALLBACK_COLOR = 'bg-blue-500';

/**
 * Effective display color for a project: its own color if one was picked,
 * else the parent goal's color, else the standalone default (blue).
 * Colors are copied at creation (a later goal-color change does not ripple
 * into existing projects that saved their own color), but projects created
 * before the color field existed fall through to the goal here.
 */
export const getProjectColor = (project, parentGoal) =>
  project?.color || parentGoal?.color || PROJECT_FALLBACK_COLOR;

/** The palette's names as MCP takes and reports them. */
export const COLOR_NAMES = TASK_COLORS.map((c) => c.name.toLowerCase());

/** A palette name → the stored class; undefined for anything else. */
export const colorClassOf = (name) => TASK_COLORS.find((c) => c.name.toLowerCase() === name)?.class;

/** A stored class → its palette name; a colour outside the palette as it is stored. */
export const colorNameOf = (cls) => TASK_COLORS.find((c) => c.class === cls)?.name.toLowerCase() ?? cls;
