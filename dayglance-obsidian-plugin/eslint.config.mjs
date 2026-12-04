// Obsidian's own lint rules (eslint-plugin-obsidianmd), the ones the
// community directory's automated review is built on. The Bridge mirror
// workflow runs `npm run lint`, which allows no warnings (--max-warnings 0):
// fix a new one, or settle it in this file, since Obsidian's rules cannot be
// disabled inline.
import { defineConfig } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
// The rule's own brand list (the package has no exports map; this is the
// list its sentence-case rule defaults to), plus the proper nouns this
// plugin's UI cannot avoid: the product names (without them every "Add to
// dayGLANCE" or "GLANCEvault" string reads as a casing mistake), Obsidian's
// names for its views, and the dayGLANCE settings the pairing dialog points
// to, quoted as they appear there. Less "Cursor": the default list has the
// editor of that name, and here it is only ever the text cursor. Obsidian's
// rules forbid disabling theirs inline, so this list is the one place.
import { DEFAULT_BRANDS } from 'eslint-plugin-obsidianmd/dist/lib/rules/ui/brands.js';

export default defineConfig([
  // Not plugin code: build output, installs, the shared packages the mirror
  // copies in, the scenario harness (it drives the dayGLANCE app), the
  // mirror-only files, and the Node build script.
  { ignores: ['main.js', 'node_modules/', 'packages/', 'test/', 'mirror/', 'esbuild.config.mjs'] },
  ...obsidianmd.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'obsidianmd/ui/sentence-case': ['warn', {
        brands: [
          ...DEFAULT_BRANDS.filter((b) => b !== 'Cursor'), 'dayGLANCE', 'GLANCEvault',
          'Live Preview', 'Reading view', 'Obsidian Integration', 'Bridge plugin',
        ],
        // Placeholders that show a value's shape, not words: the pairing
        // code's format, and folder and tag examples one per line, where case
        // is part of the value.
        ignoreRegex: ['^x{4}-x{4}-x{5}$', '^\\S+(\\n\\S+)+$'],
      }],
    },
  },
  // The settings tab supports Obsidian from 1.7.2 (manifest.json's
  // minAppVersion), but what replaces its two deprecated calls only exists
  // from 1.13.0: getSettingDefinitions() for display(), setDestructive() for
  // setWarning(). Exempt exactly those, here, because Obsidian's rules forbid
  // an inline disable; any other deprecation still warns. Remove this block
  // when minAppVersion reaches 1.13.0 and the tab moves to the declarative API.
  {
    files: ['src/settingsTab.ts'],
    rules: {
      'obsidianmd/settings-tab/prefer-setting-definitions': 'off',
      '@typescript-eslint/no-deprecated': ['warn', {
        allow: [
          { from: 'package', package: 'obsidian', name: ['display', 'setWarning'] },
          // this.display(), which resolves to the tab's own override.
          { from: 'file', path: 'src/settingsTab.ts', name: 'display' },
        ],
      }],
    },
  },
]);
