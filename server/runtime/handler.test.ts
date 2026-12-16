import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

it('exercises the production boundary with isolated domain ports', () => {
  execFileSync(process.execPath, ['--test', fileURLToPath(new URL('./handler.node-spec.mjs',import.meta.url))], {stdio:'pipe'});
});

it('connects the production API to SDK wire-mocked durable adapters', () => {
  execFileSync(process.execPath, ['--test', fileURLToPath(new URL('./production.node-spec.mjs',import.meta.url))], {stdio:'pipe'});
});

it('exercises the opaque directory races and issuer boundaries', () => {
  execFileSync(process.execPath, ['--test', fileURLToPath(new URL('./score-owner-directory.node-spec.mjs',import.meta.url))], {stdio:'pipe'});
});
