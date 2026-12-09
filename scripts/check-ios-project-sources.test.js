// The guards against the two iOS build problems behind the 5.19.0 review:
// a generated Xcode project older than the sources (the simulator's
// "Cannot find 'AppleIntelligenceMessageHandler' in scope"), and
// FoundationModels being linked as a required library (a launch failure
// before iOS 26). The project and the binaries are built on macOS only, so
// these hold the script and project.yml to what makes them work there.

import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const IOS_DIR = path.join(here, '..', 'dayglance-ios');
const SCRIPT = path.join(here, 'check-ios-project-sources.sh');

function swiftFiles(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (full.includes(`${path.sep}Resources${path.sep}web`)) continue;
    if (statSync(full).isDirectory()) found.push(...swiftFiles(full));
    else if (name.endsWith('.swift')) found.push(full);
  }
  return found;
}

const SOURCES = ['DayGlance', 'Shared', 'ShareExtension', 'DayGlanceWidget']
  .flatMap((dir) => swiftFiles(path.join(IOS_DIR, dir)));

// The lines XcodeGen writes for each compiled file, as a pbxproj has them.
function pbxproj(files) {
  return files
    .map((file, i) => `\t\t${String(i).padStart(24, '0')} /* ${path.basename(file)} in Sources */ = {isa = PBXBuildFile; };`)
    .join('\n');
}

let scratch;
afterEach(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); scratch = null; });

function check(files) {
  scratch = mkdtempSync(path.join(tmpdir(), 'dg-pbx-'));
  const project = path.join(scratch, 'project.pbxproj');
  writeFileSync(project, pbxproj(files));
  return spawnSync('bash', [SCRIPT, IOS_DIR, project], { encoding: 'utf8' });
}

describe('check-ios-project-sources.sh', () => {
  it('passes a project that compiles every Swift source', () => {
    expect(SOURCES.some((f) => f.endsWith('AppleIntelligenceMessageHandler.swift'))).toBe(true);
    const run = check(SOURCES);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });

  it('fails a project generated before the Apple Intelligence files, naming them and the fix', () => {
    const before = SOURCES.filter((f) => !/AppleIntelligence(MessageHandler|Core)\.swift$/.test(f));
    const run = check(before);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('error: DayGlance/WebView/AppleIntelligenceMessageHandler.swift is not in the Xcode project');
    expect(run.stderr).toContain('error: DayGlance/Bridges/AppleIntelligenceCore.swift is not in the Xcode project');
    expect(run.stderr).toContain('npm run ios:generate');
  });

  it('fails when the project file is missing', () => {
    scratch = mkdtempSync(path.join(tmpdir(), 'dg-pbx-'));
    const run = spawnSync('bash', [SCRIPT, IOS_DIR, path.join(scratch, 'none.pbxproj')], { encoding: 'utf8' });
    expect(run.status).toBe(1);
  });
});

describe('project.yml', () => {
  const spec = readFileSync(path.join(IOS_DIR, 'project.yml'), 'utf8');
  const app = spec.slice(spec.indexOf('\n  DayGlance:\n'), spec.indexOf('\n  DayGlanceWidget:\n'));

  it('runs the source check before the app compiles', () => {
    const pre = app.slice(app.indexOf('preBuildScripts:'), app.indexOf('postBuildScripts:'));
    expect(pre).toContain('scripts/check-ios-project-sources.sh');
    expect(pre).toContain('basedOnDependencyAnalysis: false');
  });

  it('weak-links FoundationModels wherever the app imports it: device and arm64 simulator', () => {
    expect(app).toContain('"OTHER_LDFLAGS[sdk=iphoneos2*]": "$(inherited) -weak_framework FoundationModels"');
    expect(app).toContain('"OTHER_LDFLAGS[sdk=iphonesimulator2*][arch=arm64]": "$(inherited) -weak_framework FoundationModels"');
    // Never a plain -framework, which would make it required.
    expect(spec).not.toMatch(/(?<!weak_)-framework FoundationModels/);
  });
});
