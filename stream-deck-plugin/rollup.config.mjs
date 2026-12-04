import commonjs from "@rollup/plugin-commonjs";
import resolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";

export default {
  input: "src/plugin.ts",
  output: {
    file: "com.dayglance.streamdeck.sdPlugin/bin/plugin.js",
    format: "cjs",
    sourcemap: true,
  },
  plugins: [
    resolve({ browser: false }),
    commonjs(),
    typescript({
      tsconfig: "./tsconfig.json",
      // rootDir must span both src/ and ../../electron/ to allow the cross-package
      // protocol import without a TypeScript rootDir violation during bundling.
      rootDir: "../..",
    }),
  ],
  external: [],
  onwarn(warning, warn) {
    // zod's own source trips two warnings that say nothing about this plugin:
    // a pure-call annotation Rollup cannot place (it drops the comment, which
    // costs only tree-shaking), and the core.js <-> util.js cycle inside zod.
    // Only those, only from zod: the same codes from any other file still show.
    const inZod = (id) => /[\\/]node_modules[\\/]zod[\\/]/.test(id ?? "");
    if (warning.code === "INVALID_ANNOTATION" && inZod(warning.id)) return;
    if (warning.code === "CIRCULAR_DEPENDENCY" && (warning.ids ?? []).every(inZod)) return;
    warn(warning);
  },
};
