// Apple Intelligence on the Mac and the iPhone is three programs that have to
// agree and one file two of them share (docs/apple-intelligence.md). None of
// the Swift can be compiled or run by this suite, and none of what is checked
// here fails a build when it is wrong: a helper that is not packaged, a
// channel name that differs by a letter, or a shared file that grows an
// iPhone-only import each ships quietly and shows up as a provider that is
// not offered, or a Mac release that does not build. Each leg is pinned here.

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(file, 'utf-8');

function loadConfig(env: Record<string, string | undefined>): Record<string, never> {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  try {
    delete require.cache[require.resolve('../electron-builder.config.cjs')];
    return require('../electron-builder.config.cjs');
  } finally {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

const HELPER = 'electron/native/intelligence-helper/build/dayglance-intelligence-helper';
const HELPER_MAIN = 'electron/native/intelligence-helper/Sources/main.swift';
const CORE = 'dayglance-ios/DayGlance/Bridges/AppleIntelligenceCore.swift';
const BUILD_SCRIPT = 'scripts/build-intelligence-helper.sh';

describe('the Mac helper is built and packaged', () => {
  it.each([
    ['direct build', undefined],
    ['MAS build', 'com.dayglance'],
  ])('%s bundles it into resources/intelligence-helper', (_label, appId) => {
    const mac = (loadConfig({ DAYGLANCE_APP_ID: appId })['mac'] as unknown as { extraResources: { from: string; to: string }[] }).extraResources;
    const entry = mac.find((r) => r.from === HELPER);
    expect(entry, 'mac.extraResources must declare the intelligence helper').toBeDefined();
    expect(entry?.to).toBe('intelligence-helper/dayglance-intelligence-helper');
  });

  it('is where the main process looks for it', () => {
    const protocol = read('electron/intelligenceProtocol.ts');
    expect(protocol).toContain("HELPER_NAME = 'dayglance-intelligence-helper'");
    expect(protocol).toContain("'intelligence-helper', HELPER_NAME");
  });

  // A universal build merges an x64 and an arm64 app; a helper that is
  // already universal is the same file in both and has to be named as such.
  it('is covered by the universal build\'s identical-file pattern', () => {
    const mas = loadConfig({ DAYGLANCE_APP_ID: 'com.dayglance' })['mas'] as unknown as { x64ArchFiles: string };
    expect(mas.x64ArchFiles).toBe('**/dayglance-*-helper');
  });

  it('build:helpers compiles it, so build:electron cannot skip it', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['build:intelligence-helper']).toContain('build-intelligence-helper.sh');
    expect(pkg.scripts['build:helpers']).toContain('build:intelligence-helper');
    expect(pkg.scripts['build:electron']).toContain('build:helpers');
    expect(pkg.scripts['build:electron:mas']).toContain('build:helpers');
  });

  it('the release check expects it in the artifact', () => {
    expect(read('scripts/verify-mas-compileout.mjs')).toContain('intelligence-helper/dayglance-intelligence-helper');
  });

  it('its build output is not committed', () => {
    expect(read('.gitignore')).toContain('electron/native/intelligence-helper/build/');
  });
});

describe('the build script', () => {
  const script = existsSync(BUILD_SCRIPT) ? read(BUILD_SCRIPT) : '';

  it('compiles the pipe and the shared core into one binary', () => {
    expect(existsSync(HELPER_MAIN)).toBe(true);
    expect(existsSync(CORE)).toBe(true);
    expect(script).toContain('electron/native/intelligence-helper');
    expect(script).toContain(CORE);
    // Both halves of the universal binary get both files.
    expect(script.match(/"\$SRC" "\$CORE"/g)).toHaveLength(2);
  });

  // The helper runs on Macs older than the framework. Linked the ordinary
  // way it would not start there at all.
  it('weak-links the framework, and refuses to ship a helper that is not', () => {
    expect(script).toContain('-weak_framework');
    expect(script).toMatch(/otool[^\n]*-L/);
    expect(script).toContain('FoundationModels is not weak-linked');
  });

  it('looks for an SDK that has the framework instead of trusting the selected one', () => {
    expect(script).toContain('FoundationModels.framework');
    expect(script).toContain('/Applications/Xcode*.app');
    expect(script).toContain('::warning');
  });
});

describe('the shared Swift core', () => {
  const core = read(CORE);

  // It is compiled into a command-line helper on the Mac. One iPhone-only
  // import and the next Mac release does not build.
  it('imports Foundation and FoundationModels and nothing else', () => {
    const imports = [...core.matchAll(/^\s*import\s+(\w+)/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual(['Foundation', 'FoundationModels']);
  });

  // The Intel half of the Mac helper is linked without the framework, so no
  // Intel build may reference it: every use sits behind the same condition.
  it('keeps every use of the framework behind one compile condition', () => {
    const conditions = [...core.matchAll(/^\s*#if (.*FoundationModels.*)$/gm)].map((m) => m[1].trim());
    expect(conditions.length).toBeGreaterThanOrEqual(3);
    expect(new Set(conditions)).toEqual(new Set(['canImport(FoundationModels) && !arch(x86_64)']));
    // Walk the file's #if nesting: a line is guarded when any condition
    // around it is that one.
    const stack: boolean[] = [];
    const unguarded: string[] = [];
    for (const line of core.split('\n')) {
      const text = line.trim();
      if (text.startsWith('#if ')) { stack.push(text === '#if canImport(FoundationModels) && !arch(x86_64)'); continue; }
      if (text.startsWith('#endif')) { stack.pop(); continue; }
      if (text.startsWith('//')) continue;
      if (/\b(SystemLanguageModel|LanguageModelSession|GenerationOptions)\b/.test(text) && !stack.includes(true)) unguarded.push(text);
    }
    expect(stack).toEqual([]);
    expect(unguarded).toEqual([]);
    for (const symbol of ['SystemLanguageModel', 'LanguageModelSession', 'GenerationOptions']) expect(core).toContain(symbol);
  });

  it('checks the system before every use', () => {
    expect(core.match(/#available\(iOS 26\.0, macOS 26\.0, \*\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(core.match(/@available\(iOS 26\.0, macOS 26\.0, \*\)/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('answers in the words the web layer reads', () => {
    const web = read('src/appleIntelligence.js');
    for (const key of ['availability', 'contextSize', 'text', 'error', 'case', 'message']) {
      expect(core, key).toContain(`"${key}"`);
    }
    for (const word of ['unsupported', 'unavailable']) {
      expect(core).toContain(`"${word}"`);
      expect(web).toContain(word);
    }
    // The framework's own case names, which the core passes through as they are.
    for (const name of ['deviceNotEligible', 'appleIntelligenceNotEnabled', 'modelNotReady']) expect(web).toContain(name);
  });
});

describe('the three shells speak one protocol', () => {
  const web = read('src/appleIntelligence.js');

  it('the iPhone handler is registered under the name the web layer looks up', () => {
    const handler = read('dayglance-ios/DayGlance/WebView/AppleIntelligenceMessageHandler.swift');
    expect(handler).toContain('static let name = "dgAppleIntelligence"');
    expect(web).toContain('messageHandlers?.dgAppleIntelligence');
    expect(read('dayglance-ios/DayGlance/WebView/WebView.swift')).toContain('AppleIntelligenceMessageHandler()');
  });

  it.each([
    ['the iPhone handler', 'dayglance-ios/DayGlance/WebView/AppleIntelligenceMessageHandler.swift'],
    ['the Mac helper', HELPER_MAIN],
  ])('%s answers status, complete and cancel', (_label, file) => {
    const source = read(file);
    for (const op of ['status', 'complete', 'cancel']) {
      expect(source, op).toContain(`case "${op}":`);
      expect(web, op).toContain(`op: '${op}'`);
    }
    expect(source).toContain('AppleIntelligenceCore.status()');
    expect(source).toContain('AppleIntelligenceCalls.shared.start(');
    expect(source).toContain('AppleIntelligenceCalls.shared.cancel(');
  });

  // The answer's shape reaches the one place that builds it, from both shells.
  it.each([
    ['the iPhone handler', 'dayglance-ios/DayGlance/WebView/AppleIntelligenceMessageHandler.swift', 'body["schema"] as? String'],
    ['the Mac helper', HELPER_MAIN, 'message["schema"] as? String'],
  ])('%s hands the schema to the core unread', (_label, file, read_) => {
    const source = read(file);
    expect(source).toContain(read_);
    expect(source).toMatch(/AppleIntelligenceCalls\.shared\.start\([^)]*schema: schema\)/);
    expect(read(CORE)).toContain('static func complete(instructions: String, prompt: String, schema: String? = nil)');
    expect(read('electron/intelligenceProtocol.ts')).toContain('schema');
    expect(web).toContain('schema: JSON.stringify(');
  });

  it('the Mac helper reads the fields the main process writes', () => {
    const helper = read(HELPER_MAIN);
    for (const field of ['id', 'op', 'prompt', 'instructions', 'schema', 'target', 'reply']) {
      expect(helper, field).toContain(`"${field}"`);
    }
  });

  // A tool that sits in readLine() on its main thread never serves the main
  // queue, and a framework call that waits on it never returns: the app shows
  // a spinner for ever. The speech helper learned the same thing.
  it('the Mac helper keeps its main thread free', () => {
    const helper = read(HELPER_MAIN).replace(/^\s*\/\/.*$/gm, '');
    expect(helper).toContain('RunLoop.main.run()');
    const loop = helper.indexOf('while let line = readLine(');
    const thread = helper.indexOf('Thread {');
    expect(thread).toBeGreaterThan(-1);
    expect(loop).toBeGreaterThan(thread);
    expect(loop).toBeLessThan(helper.indexOf('reader.start()'));
  });

  it('the preload and the main process use the same channels', () => {
    const preload = read('electron/preload.ts');
    const main = read('electron/intelligence.ts');
    for (const channel of ['intelligence:supports', 'intelligence:send']) {
      expect(preload, channel).toContain(`'${channel}'`);
      expect(main, channel).toContain(`'${channel}'`);
    }
    expect(preload).toContain('appleIntelligence: {');
    expect(web).toContain('electronAPI?.appleIntelligence');
    expect(read('electron/main.ts')).toContain('registerIntelligenceHandlers();');
  });
});
