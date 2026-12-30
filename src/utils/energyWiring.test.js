import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// How App.jsx joins the Energy score to what leaves the device. The pieces have
// their own tests; App.jsx cannot be mounted in one, and each of these, wired
// wrong, sends a value its user did not agree to send or loses one.
const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
const between = (from, to) => {
  const start = app.indexOf(from);
  expect(start, from).toBeGreaterThan(-1);
  const end = app.indexOf(to, start);
  expect(end, to).toBeGreaterThan(-1);
  return app.slice(start, end);
};

describe('App.jsx and the Energy score', () => {
  it('a backup that goes to a server is built as one', () => {
    expect(between('const performRemoteBackup', 'JSON.stringify')).toContain('buildAutoBackupPayload({ remote: true })');
    expect(app).toMatch(/buildBackupPayload: \(\) => buildAutoBackupPayload\(\{ remote: true \}\)/);
    expect(between('const buildAutoBackupPayload', 'deviceSettings:')).toContain('...energyBackupField({ remote })');
  });

  it('every restore puts the values back itself, since the sync apply drops them with sync off', () => {
    expect(app.match(/^\s*restoreEnergyScores\((data|backup\.data)\);$/gm)).toHaveLength(3);
  });

  it('the values become the named user\'s in the main window, once the data is loaded', () => {
    expect(app).toContain('useEnergyScores({ owner: meUserSyncId, tidy: dataLoaded && !isTrayMode })');
  });

  it('a change is synced only where the values are', () => {
    expect(app).toContain('energySyncEnabled ? energyScores : null,');
  });
});
