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
