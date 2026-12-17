import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('builds reproducible, import-checked Lambda artifacts offline', () => {
  const root = mkdtempSync(join(tmpdir(), 'game-lambda-package-test-'));
  const script = fileURLToPath(new URL('./package-lambda.mjs', import.meta.url));
  try {
    const first = join(root, 'first');
    const second = join(root, 'second');
    execFileSync(process.execPath, [script, first], {stdio:'pipe'});
    execFileSync(process.execPath, [script, second], {stdio:'pipe', env:{...process.env,TZ:'UTC'}});
    expect(readFileSync(join(first, 'lambda.zip')).equals(readFileSync(join(second, 'lambda.zip')))).toBe(true);
    const firstManifest = readFileSync(join(first, 'manifest.json'), 'utf8');
    expect(firstManifest).toBe(readFileSync(join(second, 'manifest.json'), 'utf8'));
    const manifest = JSON.parse(firstManifest);
    expect(manifest.handler).toBe('index.handler');
    expect(manifest.sourceFiles.filter((source: string) => source.includes('incident-signal'))).toEqual([
      'server/runtime/incident-signal.ts',
    ]);
  } finally {
    rmSync(root, {recursive:true,force:true});
  }
}, 20000);
