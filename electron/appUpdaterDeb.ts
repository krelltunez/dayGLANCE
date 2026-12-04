// In-app updates for the .deb: detecting that install, and handing a
// downloaded package to apt behind the system's password prompt.
//
// A .deb is installed for every user and owned by the package manager, so the
// app cannot replace it the way the other builds replace themselves. What it
// can do is everything up to that point (find the release, download the new
// .deb, verify it) and then ask the system to install it. electron-updater
// has an install for this, and it is not used: it runs synchronously, which
// freezes the app behind the password prompt, and through a shell. This one
// is asynchronous and passes its arguments as arguments.
//
// No Electron import: appUpdater.ts supplies the process facts, and the tests
// supply their own. Named appUpdater* so the Mac App Store build excludes it
// with the rest (electron-builder.config.cjs).

import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DownloadedUpdate, InstallResult, PackageInstaller } from './appUpdaterController.js';

/** The package the .deb target builds: package.json's `name` (updatePackaging.test.ts holds the two together). */
export const DEB_PACKAGE_NAME = 'dayglance';

/**
 * Where the system's own tools are looked for. Fixed, and never PATH: what is
 * found here asks for the user's password and runs as root, and a directory
 * the user can write to must not be able to supply it.
 */
export const SYSTEM_BIN_DIRS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];

export function findSystemBinary(name: string, exists: (file: string) => boolean = fs.existsSync): string | null {
  for (const dir of SYSTEM_BIN_DIRS) {
    const file = path.join(dir, name);
    if (exists(file)) return file;
  }
  return null;
}

/**
 * The package that owns `file`, from `dpkg-query -S <file>`, whose answer is
 * `dayglance: /opt/dayGLANCE/dayglance` (or `dayglance:amd64: ...`).
 */
export function parseDpkgOwner(stdout: string, file: string): string | null {
  const suffix = `: ${file}`;
  for (const line of String(stdout).split('\n')) {
    if (!line.endsWith(suffix)) continue;
    const owners = line.slice(0, -suffix.length);
    // A diversion's line, or a path several packages share: not an owner to act on.
    if (/[\s,]/.test(owners)) continue;
    const name = owners.split(':')[0];
    if (name) return name;
  }
  return null;
}

export type RunQuery = (command: string, args: string[]) => Promise<string>;

const runQuery: RunQuery = (command, args) => new Promise((resolve, reject) => {
  execFile(command, args, { timeout: 5000, encoding: 'utf-8' }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

/**
 * Whether the running executable belongs to the installed dayglance .deb.
 * Asked of dpkg rather than read from a marker in the app's own files: the
 * same unpacked directory becomes the AppImage and the .deb, so nothing in it
 * says which one this is, and only an install dpkg knows can be upgraded by
 * handing apt a newer package.
 */
export async function isDebInstall(
  execPath: string,
  deps: { findBinary?: (name: string) => string | null; run?: RunQuery } = {},
): Promise<boolean> {
  const dpkgQuery = (deps.findBinary ?? findSystemBinary)('dpkg-query');
  if (!dpkgQuery) return false;
  try {
    const stdout = await (deps.run ?? runQuery)(dpkgQuery, ['-S', execPath]);
    return parseDpkgOwner(stdout, execPath) === DEB_PACKAGE_NAME;
  } catch {
    // dpkg does not know the file: an unpacked directory, or another format.
    return false;
  }
}

/** The checksum the release recorded for the downloaded .deb, or null when the feed does not say. */
export function expectedDebSha512(update: DownloadedUpdate): string | null {
  const debs = update.files.filter((f) => f.url.endsWith('.deb'));
  if (debs.length === 1) return debs[0].sha512;
  const named = debs.filter((f) => path.posix.basename(f.url) === path.basename(update.file));
  return named.length === 1 ? named[0].sha512 : null;
}

export interface DebInstallPlan {
  command: string;
  args: string[];
  /** Run through pkexec, so its exit codes for the prompt apply. */
  elevated: boolean;
}

/**
 * The command that installs `file`. apt-get rather than dpkg -i: it is what
 * the README tells a user to install the .deb with, it resolves a dependency
 * a new version has gained, and when it cannot it refuses before touching
 * anything, where dpkg leaves a half-installed package. It waits up to a
 * minute for another package operation (the system's own unattended upgrade)
 * to finish instead of failing on the lock.
 *
 * As root it runs directly; otherwise through pkexec, which shows the
 * desktop's password prompt. No other way to ask is tried: sudo has no
 * terminal here, and the graphical wrappers of old are gone.
 */
export function debInstallPlan(o: { file: string; isRoot: boolean; aptGet: string | null; pkexec: string | null }): DebInstallPlan | { error: string } {
  if (!o.aptGet) return { error: 'apt-get was not found on this system' };
  const args = ['install', '-y', '-o', 'DPkg::Lock::Timeout=60', o.file];
  if (o.isRoot) return { command: o.aptGet, args, elevated: false };
  if (!o.pkexec) return { error: 'This system has no way to ask for your password (pkexec is not installed)' };
  return { command: o.pkexec, args: [o.aptGet, ...args], elevated: true };
}

export interface InstallExit {
  /** The exit code, or null when the process could not be started or was killed. */
  code: number | null;
  stderr: string;
  /** Why it could not be started. */
  error?: string;
}

/** apt's own account of a failure (its `E:` lines), else the last thing it said. */
function failureLine(stderr: string): string | null {
  const lines = String(stderr).split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => l.startsWith('E:')) ?? lines[lines.length - 1] ?? null;
}

/**
 * What an install's exit means. pkexec keeps two codes for itself: 126 when
 * the user dismissed the prompt, which is a choice and not a failure, and 127
 * when authorization could not be had at all (a wrong password three times,
 * or a session with no agent to show the prompt).
 */
export function debInstallOutcome(plan: DebInstallPlan, exit: InstallExit): InstallResult {
  if (exit.code === 0) return { ok: true };
  if (exit.error) return { ok: false, message: exit.error };
  if (plan.elevated && exit.code === 126) return { ok: false, cancelled: true };
  if (plan.elevated && exit.code === 127) {
    return { ok: false, message: 'The password prompt could not be shown, or the password was not accepted' };
  }
  return { ok: false, message: failureLine(exit.stderr) ?? `The package manager exited with code ${exit.code ?? 'none'}` };
}

/** sha512 of a file, base64, as the feed records it. */
export function sha512Base64(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('base64')));
  });
}

const STDERR_KEPT = 16 * 1024;

function runInstall(plan: DebInstallPlan): Promise<InstallExit> {
  return new Promise((resolve) => {
    let stderr = '';
    let settled = false;
    const settle = (exit: InstallExit): void => { if (!settled) { settled = true; resolve(exit); } };
    try {
      // No stdin: nothing here may wait for an answer nobody can give.
      const child = spawn(plan.command, plan.args, {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });
      child.stderr?.setEncoding('utf-8');
      child.stderr?.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-STDERR_KEPT); });
      child.on('error', (err) => settle({ code: null, stderr, error: `The installer could not be started: ${err.message}` }));
      child.on('close', (code) => settle({ code, stderr }));
    } catch (err) {
      settle({ code: null, stderr, error: `The installer could not be started: ${err instanceof Error ? err.message : String(err)}` });
    }
  });
}

export interface DebInstallerDeps {
  isRoot: boolean;
  log(message: string): void;
  findBinary?: (name: string) => string | null;
  hashFile?: (file: string) => Promise<string>;
  run?: (plan: DebInstallPlan) => Promise<InstallExit>;
}

/**
 * Installs the .deb electron-updater downloaded.
 *
 * The file is checked against the release's checksum again, here, immediately
 * before it is handed over: it has been sitting in the user's cache directory
 * since the download was verified, and this is the step that runs as root.
 */
export function createDebInstaller(deps: DebInstallerDeps): PackageInstaller {
  const findBinary = deps.findBinary ?? findSystemBinary;
  const hashFile = deps.hashFile ?? sha512Base64;
  const run = deps.run ?? runInstall;
  return {
    async install(update: DownloadedUpdate): Promise<InstallResult> {
      const { file } = update;
      if (!path.isAbsolute(file) || !file.endsWith('.deb')) return { ok: false, message: 'The downloaded update is not a .deb package' };
      const expected = expectedDebSha512(update);
      if (!expected) return { ok: false, message: 'The release names no checksum for the .deb' };
      let actual: string;
      try {
        actual = await hashFile(file);
      } catch {
        return { ok: false, message: 'The downloaded update is no longer on disk. Restart dayGLANCE to download it again' };
      }
      if (actual !== expected) {
        return { ok: false, message: 'The downloaded update no longer matches the release. Restart dayGLANCE to download it again' };
      }
      const plan = debInstallPlan({ file, isRoot: deps.isRoot, aptGet: findBinary('apt-get'), pkexec: findBinary('pkexec') });
      if ('error' in plan) return { ok: false, message: plan.error };
      deps.log(`update: ${plan.elevated ? 'asking for the password to run' : 'running'} ${path.basename(plan.elevated ? plan.args[0] : plan.command)} install on ${path.basename(file)}`);
      const exit = await run(plan);
      if (exit.code !== 0 && exit.stderr.trim()) deps.log(`update: the installer said: ${failureLine(exit.stderr)}`);
      return debInstallOutcome(plan, exit);
    },
  };
}
