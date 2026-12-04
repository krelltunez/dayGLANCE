import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEB_PACKAGE_NAME, SYSTEM_BIN_DIRS, createDebInstaller, debInstallOutcome, debInstallPlan, expectedDebSha512,
  findSystemBinary, isDebInstall, parseDpkgOwner, sha512Base64,
  type DebInstallPlan, type InstallExit,
} from './appUpdaterDeb';
import type { DownloadedUpdate } from './appUpdaterController';

const EXEC = '/opt/dayGLANCE/dayglance';

describe('where the system’s tools are looked for', () => {
  it('is a fixed list of system directories, first match wins', () => {
    expect(findSystemBinary('pkexec', (f) => f === '/usr/bin/pkexec' || f === '/bin/pkexec')).toBe('/usr/bin/pkexec');
    expect(findSystemBinary('apt-get', (f) => f === '/usr/sbin/apt-get')).toBe('/usr/sbin/apt-get');
    expect(findSystemBinary('pkexec', () => false)).toBeNull();
  });

  // What is found asks for the user's password and runs as root: a directory
  // the user can write to must not be able to supply it.
  it('never consults PATH, and holds nothing a user can write to', () => {
    const before = process.env.PATH;
    const asked: string[] = [];
    try {
      process.env.PATH = '/home/u/bin:/tmp/evil';
      findSystemBinary('pkexec', (f) => { asked.push(f); return false; });
    } finally {
      process.env.PATH = before;
    }
    expect(asked).toEqual(SYSTEM_BIN_DIRS.map((d) => `${d}/pkexec`));
    for (const dir of SYSTEM_BIN_DIRS) {
      expect(path.isAbsolute(dir)).toBe(true);
      expect(dir).not.toMatch(/^\/(home|tmp|var\/tmp|usr\/local)/);
    }
  });
});

describe('who dpkg says owns the running executable', () => {
  it('reads the package from dpkg-query -S', () => {
    expect(parseDpkgOwner(`dayglance: ${EXEC}\n`, EXEC)).toBe('dayglance');
    expect(parseDpkgOwner(`dayglance:amd64: ${EXEC}\n`, EXEC)).toBe('dayglance');
  });
  it('answers only for the file asked about', () => {
    expect(parseDpkgOwner('dayglance: /opt/dayGLANCE/dayglance-helper\n', EXEC)).toBeNull();
    expect(parseDpkgOwner('', EXEC)).toBeNull();
  });
  it('does not take a diversion or a shared path for an owner', () => {
    expect(parseDpkgOwner(`diversion by other from: ${EXEC}\n`, EXEC)).toBeNull();
    expect(parseDpkgOwner(`dayglance, other: ${EXEC}\n`, EXEC)).toBeNull();
  });
});

describe('whether this is the installed .deb', () => {
  const found = (name: string) => `/usr/bin/${name}`;

  it('is, when dpkg says the dayglance package owns the executable', async () => {
    const calls: Array<[string, string[]]> = [];
    const run = async (command: string, args: string[]) => { calls.push([command, args]); return `${DEB_PACKAGE_NAME}: ${EXEC}\n`; };
    expect(await isDebInstall(EXEC, { findBinary: found, run })).toBe(true);
    expect(calls).toEqual([['/usr/bin/dpkg-query', ['-S', EXEC]]]);
  });
  it('is not, when another package owns it: apt would be handed a package that conflicts', async () => {
    expect(await isDebInstall(EXEC, { findBinary: found, run: async () => `dayglance-nightly: ${EXEC}\n` })).toBe(false);
  });
  it('is not, when dpkg does not know the file (an unpacked directory, another format)', async () => {
    const run = async () => { throw new Error('dpkg-query: no path found matching pattern'); };
    expect(await isDebInstall(EXEC, { findBinary: found, run })).toBe(false);
  });
  it('is not, on a system with no dpkg, and nothing is run', async () => {
    let ran = false;
    expect(await isDebInstall(EXEC, { findBinary: () => null, run: async () => { ran = true; return ''; } })).toBe(false);
    expect(ran).toBe(false);
  });
});

const update = (over: Partial<DownloadedUpdate> = {}): DownloadedUpdate => ({
  version: '5.19.0',
  file: '/home/u/.cache/dayglance-updater/pending/dayglance_5.19.0_amd64.deb',
  files: [
    { url: 'dayGLANCE-5.19.0-x86_64.AppImage', sha512: 'appimage-sum' },
    { url: 'dayglance_5.19.0_amd64.deb', sha512: 'deb-sum' },
  ],
  ...over,
});

describe('the checksum the release recorded for the .deb', () => {
  it('is the feed’s .deb entry, never the AppImage’s', () => {
    expect(expectedDebSha512(update())).toBe('deb-sum');
  });
  it('with several .debs, is the one with the downloaded file’s name', () => {
    const files = [{ url: 'dayglance_5.19.0_arm64.deb', sha512: 'arm-sum' }, { url: 'dayglance_5.19.0_amd64.deb', sha512: 'amd-sum' }];
    expect(expectedDebSha512(update({ files }))).toBe('amd-sum');
    expect(expectedDebSha512(update({ files, file: '/cache/update.deb' }))).toBeNull();
  });
  it('is nothing when the feed names no .deb', () => {
    expect(expectedDebSha512(update({ files: [{ url: 'dayGLANCE-5.19.0-x86_64.AppImage', sha512: 'appimage-sum' }] }))).toBeNull();
  });
});

describe('the command that installs it', () => {
  const file = '/home/u/.cache/dayglance-updater/pending/dayglance_5.19.0_amd64.deb';
  const install = ['install', '-y', '-o', 'DPkg::Lock::Timeout=60', file];

  it('is apt-get behind the desktop’s password prompt', () => {
    expect(debInstallPlan({ file, isRoot: false, aptGet: '/usr/bin/apt-get', pkexec: '/usr/bin/pkexec' }))
      .toEqual({ command: '/usr/bin/pkexec', args: ['/usr/bin/apt-get', ...install], elevated: true });
  });
  it('is apt-get directly for root, with no prompt', () => {
    expect(debInstallPlan({ file, isRoot: true, aptGet: '/usr/bin/apt-get', pkexec: null }))
      .toEqual({ command: '/usr/bin/apt-get', args: install, elevated: false });
  });
  it('passes the file as its own argument, whatever is in its name', () => {
    const odd = '/home/a b/.cache/x; rm -rf ~/dayglance_5.19.0_amd64.deb';
    const plan = debInstallPlan({ file: odd, isRoot: false, aptGet: '/usr/bin/apt-get', pkexec: '/usr/bin/pkexec' }) as DebInstallPlan;
    expect(plan.args.at(-1)).toBe(odd);
    expect(plan.args).toHaveLength(6);
  });
  it('says why when there is no apt, or no way to ask for the password', () => {
    expect(debInstallPlan({ file, isRoot: false, aptGet: null, pkexec: '/usr/bin/pkexec' })).toEqual({ error: expect.stringContaining('apt-get') });
    expect(debInstallPlan({ file, isRoot: false, aptGet: '/usr/bin/apt-get', pkexec: null })).toEqual({ error: expect.stringContaining('pkexec') });
  });
});

describe('what an install’s exit means', () => {
  const elevated: DebInstallPlan = { command: '/usr/bin/pkexec', args: [], elevated: true };
  const direct: DebInstallPlan = { command: '/usr/bin/apt-get', args: [], elevated: false };
  const exit = (code: number | null, stderr = '', error?: string): InstallExit => ({ code, stderr, error });

  it('0 is installed', () => {
    expect(debInstallOutcome(elevated, exit(0, 'N: Download is performed unsandboxed as root'))).toEqual({ ok: true });
  });
  it('pkexec’s 126 is the user dismissing the prompt: a choice, not a failure', () => {
    expect(debInstallOutcome(elevated, exit(126))).toEqual({ ok: false, cancelled: true });
  });
  it('pkexec’s 127 is no authorization: no agent to ask, or the password refused', () => {
    expect(debInstallOutcome(elevated, exit(127, 'Error executing command as another user: Not authorized')))
      .toEqual({ ok: false, message: expect.stringContaining('password') });
  });
  it('those codes mean nothing special without pkexec', () => {
    expect(debInstallOutcome(direct, exit(126, 'E: something else'))).toEqual({ ok: false, message: 'E: something else' });
  });
  it('apt’s failure is reported in apt’s words: its E: line, else the last thing it said', () => {
    const stderr = 'W: a warning\nE: Could not get lock /var/lib/dpkg/lock-frontend\nE: Unable to acquire the dpkg frontend lock\n';
    expect(debInstallOutcome(elevated, exit(100, stderr))).toEqual({ ok: false, message: 'E: Could not get lock /var/lib/dpkg/lock-frontend' });
    expect(debInstallOutcome(elevated, exit(1, 'dpkg: error processing archive\n'))).toEqual({ ok: false, message: 'dpkg: error processing archive' });
    expect(debInstallOutcome(elevated, exit(100))).toEqual({ ok: false, message: 'The package manager exited with code 100' });
  });
  it('a process that could not be started says so', () => {
    expect(debInstallOutcome(elevated, exit(null, '', 'The installer could not be started: spawn EACCES')))
      .toEqual({ ok: false, message: 'The installer could not be started: spawn EACCES' });
  });
});

describe('installing the downloaded .deb', () => {
  const setup = (over: {
    isRoot?: boolean; hash?: string | Error; binaries?: Record<string, string | null>; exit?: InstallExit;
  } = {}) => {
    const plans: DebInstallPlan[] = [];
    const logs: string[] = [];
    const binaries: Record<string, string | null> = { 'apt-get': '/usr/bin/apt-get', pkexec: '/usr/bin/pkexec', ...over.binaries };
    const installer = createDebInstaller({
      isRoot: over.isRoot ?? false,
      log: (m) => logs.push(m),
      findBinary: (name) => binaries[name] ?? null,
      hashFile: async () => {
        const hash = over.hash ?? 'deb-sum';
        if (hash instanceof Error) throw hash;
        return hash;
      },
      run: async (plan) => { plans.push(plan); return over.exit ?? { code: 0, stderr: '' }; },
    });
    return { installer, plans, logs };
  };

  it('checks the file against the release again, then runs apt behind the prompt', async () => {
    const h = setup();
    expect(await h.installer.install(update())).toEqual({ ok: true });
    expect(h.plans).toEqual([{
      command: '/usr/bin/pkexec',
      args: ['/usr/bin/apt-get', 'install', '-y', '-o', 'DPkg::Lock::Timeout=60', update().file],
      elevated: true,
    }]);
  });

  // The file has sat in the user's cache directory since it was verified, and
  // this is the step that runs as root.
  it('refuses a file that no longer matches the release, and never asks for a password', async () => {
    const h = setup({ hash: 'something-else' });
    expect(await h.installer.install(update())).toEqual({ ok: false, message: expect.stringContaining('no longer matches the release') });
    expect(h.plans).toEqual([]);
  });
  it('refuses when the file is gone', async () => {
    const h = setup({ hash: new Error('ENOENT') });
    expect(await h.installer.install(update())).toEqual({ ok: false, message: expect.stringContaining('no longer on disk') });
    expect(h.plans).toEqual([]);
  });
  it('refuses when the feed gives it nothing to check against', async () => {
    const h = setup();
    const result = await h.installer.install(update({ files: [{ url: 'dayGLANCE-5.19.0-x86_64.AppImage', sha512: 'deb-sum' }] }));
    expect(result).toEqual({ ok: false, message: expect.stringContaining('checksum') });
    expect(h.plans).toEqual([]);
  });
  it('refuses anything that is not an absolute path to a .deb', async () => {
    const h = setup();
    for (const file of ['dayglance_5.19.0_amd64.deb', '/cache/dayGLANCE-5.19.0-x86_64.AppImage', '--option.deb']) {
      expect(await h.installer.install(update({ file }))).toEqual({ ok: false, message: expect.stringContaining('.deb') });
    }
    expect(h.plans).toEqual([]);
  });
  it('says so when the system cannot ask for a password, and runs nothing', async () => {
    const h = setup({ binaries: { pkexec: null } });
    expect(await h.installer.install(update())).toEqual({ ok: false, message: expect.stringContaining('pkexec') });
    expect(h.plans).toEqual([]);
  });
  it('as root, runs apt with no prompt', async () => {
    const h = setup({ isRoot: true, binaries: { pkexec: null } });
    expect(await h.installer.install(update())).toEqual({ ok: true });
    expect(h.plans[0]).toMatchObject({ command: '/usr/bin/apt-get', elevated: false });
  });
  it('a dismissed prompt and a failed install come back as what they are, the failure logged', async () => {
    expect(await setup({ exit: { code: 126, stderr: '' } }).installer.install(update())).toEqual({ ok: false, cancelled: true });
    const h = setup({ exit: { code: 100, stderr: 'E: Unmet dependencies\n' } });
    expect(await h.installer.install(update())).toEqual({ ok: false, message: 'E: Unmet dependencies' });
    expect(h.logs.join('\n')).toContain('E: Unmet dependencies');
  });
});

describe('the checksum of a file', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dayglance-deb-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('is its sha512 in base64, as the feed records it, and changes with the file', async () => {
    const file = path.join(dir, 'dayglance_5.19.0_amd64.deb');
    fs.writeFileSync(file, 'the package');
    expect(await sha512Base64(file)).toBe(createHash('sha512').update('the package').digest('base64'));
    fs.appendFileSync(file, ' and something added');
    expect(await sha512Base64(file)).not.toBe(createHash('sha512').update('the package').digest('base64'));
    await expect(sha512Base64(path.join(dir, 'gone.deb'))).rejects.toThrow();
  });

  it('the real installer refuses a real file that was changed after its download', async () => {
    const file = path.join(dir, 'dayglance_5.19.0_amd64.deb');
    fs.writeFileSync(file, 'the package');
    const sum = createHash('sha512').update('the package').digest('base64');
    const ran: DebInstallPlan[] = [];
    const installer = createDebInstaller({
      isRoot: false, log: () => {}, findBinary: (n) => `/usr/bin/${n}`,
      run: async (plan) => { ran.push(plan); return { code: 0, stderr: '' }; },
    });
    const downloaded = { version: '5.19.0', file, files: [{ url: 'dayglance_5.19.0_amd64.deb', sha512: sum }] };
    expect(await installer.install(downloaded)).toEqual({ ok: true });
    fs.appendFileSync(file, ' and something added');
    expect(await installer.install(downloaded)).toEqual({ ok: false, message: expect.stringContaining('no longer matches') });
    expect(ran).toHaveLength(1);
  });
});
