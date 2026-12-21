import { describe, it, expect } from 'vitest';
import { HABIT_ICON_NAMES, HABIT_COLORS } from './habits.js';
import { HABIT_ICON_NAMES as MCP_ICONS, HABIT_COLOR_NAMES as MCP_COLORS } from '@glance-apps/dayglance-mcp/model';

// dayglance_create_habit (#2609) accepts the icons and colours the habit
// editor offers, by name. The package cannot import the app's lucide list, so
// it keeps its own copy; this holds the two equal.
describe('the MCP habit vocabulary matches the habit editor', () => {
  it('icons', () => {
    expect(MCP_ICONS).toEqual(HABIT_ICON_NAMES);
  });
  it('colours', () => {
    expect(MCP_COLORS).toEqual(HABIT_COLORS.map((c) => c.name));
  });
});
