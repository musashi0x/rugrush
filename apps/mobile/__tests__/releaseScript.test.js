// Plain JS: the app's tsconfig has no Node types, and this test drives a shell script
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CHECK = fileURLToPath(new URL('../scripts/zip-entry-contains.sh', import.meta.url));
const ENTRY = 'assets/index.android.bundle';
const API_URL = 'https://rugrush-api.example.workers.dev';

describe('release build: the check that the API URL got into the bundle', () => {
  let dir;
  let apk;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'rugrush-apk-'));
    mkdirSync(join(dir, 'assets'));
    // Like the real bundle: megabytes long, with the URL near the start
    const filler = 'var __d=function(){return 0};\n'.repeat(300_000);
    writeFileSync(join(dir, ENTRY), `var API="${API_URL}";\n${filler}`);
    apk = join(dir, 'app.apk');
    execFileSync('zip', ['-q', '-r', apk, 'assets'], { cwd: dir });
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const run = (text, entry = ENTRY) => spawnSync('bash', [CHECK, apk, entry, text]).status;

  it('passes when the URL is in a large bundle', () => {
    expect(run(API_URL)).toBe(0);
  });

  it('fails when the bundle was built against another URL', () => {
    expect(run('https://somewhere-else.example')).not.toBe(0);
  });

  it('fails when the APK has no bundle', () => {
    expect(run(API_URL, 'assets/missing.bundle')).not.toBe(0);
  });
});

describe('release build: reading the settings file', () => {
  const SCRIPT = fileURLToPath(new URL('../scripts/build-release-apk.sh', import.meta.url));
  let dir;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'rugrush-env-'));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Runs the script with no keystore: it stops at the first thing it objects to. */
  const firstComplaint = (envText) => {
    const envFile = join(dir, 'env');
    writeFileSync(envFile, envText);
    const env = { ...process.env, RUGRUSH_ENV_FILE: envFile };
    delete env.RUGRUSH_KEYSTORE;
    delete env.RUGRUSH_KS_PASS;
    const run = spawnSync('bash', [SCRIPT], { env, encoding: 'utf8' });
    return { status: run.status, stdout: run.stdout, stderr: run.stderr };
  };

  const VAULT = 'EXPO_PUBLIC_VAULT_PUBLIC_KEY=11111111111111111111111111111111\n';

  it('accepts a clean https URL and moves on to the signing inputs', () => {
    const run = firstComplaint(`EXPO_PUBLIC_API_URL=https://rugrush.example.workers.dev\n${VAULT}`);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('RUGRUSH_KEYSTORE is not set');
  });

  it('ignores spaces around a value', () => {
    const run = firstComplaint(`EXPO_PUBLIC_API_URL =  https://rugrush.example.workers.dev  \n${VAULT}`);
    expect(run.stderr).toContain('RUGRUSH_KEYSTORE is not set');
  });

  it('drops a comment written after the value', () => {
    const run = firstComplaint(
      `EXPO_PUBLIC_API_URL=https://rugrush.example.workers.dev # production\n${VAULT}`,
    );
    expect(run.stdout).toContain('API URL: https://rugrush.example.workers.dev\n');
    expect(run.stderr).toContain('RUGRUSH_KEYSTORE is not set');
  });

  it('refuses a URL with anything but a URL in it', () => {
    const run = firstComplaint(`EXPO_PUBLIC_API_URL=https://rugrush.example.workers.dev;oops here\n${VAULT}`);
    expect(run.stderr).toContain('API URL');
    expect(run.stderr).not.toContain('RUGRUSH_KEYSTORE');
  });

  it('refuses plain http', () => {
    const run = firstComplaint(`EXPO_PUBLIC_API_URL=http://10.0.2.2:8787\n${VAULT}`);
    expect(run.stderr).toContain('must be https');
  });
});
