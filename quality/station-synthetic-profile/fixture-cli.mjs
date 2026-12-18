import console from 'node:console';
import process from 'node:process';
import { lstatSync, readFileSync, mkdtempSync, writeFileSync, linkSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { verifyCandidate } from './profile.mjs';

const stages = ['input','portrait-neutral','portrait-warm','portrait-worried','intermediate-1','intermediate-2','final','csp'];
const fail = () => { throw Error('Expected --profile station-synthetic-v1 --input-dir DIR --output FILE'); };
try {
  const [pf, profile, inf, dir, outf, file, ...extra] = process.argv.slice(2);
  if (pf !== '--profile' || profile !== 'station-synthetic-v1' || inf !== '--input-dir' || !dir ||
      outf !== '--output' || !file || extra.length) fail();
  const input = resolve(dir), output = resolve(file);
  if (!lstatSync(input).isDirectory() || !lstatSync(dirname(output)).isDirectory()) throw Error('Input and output parent must be existing directories');
  const mapped = new Map();
  for (const stage of stages) {
    const path = join(input, stage + '.fixture');
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 256) throw Error('Unexpected synthetic stage file');
    mapped.set(stage, readFileSync(path));
  }
  verifyCandidate({requested:profile, profile, artifacts:mapped});

  // Same parent filesystem. Link atomically creates a complete output; no overwrite.
  const staging = mkdtempSync(join(dirname(output), '.station-synthetic-'));
  try {
    const temp = join(staging, 'result');
    writeFileSync(temp, mapped.get('final'), {mode:0o600,flag:'wx'});
    linkSync(temp, output);
  } finally { rmSync(staging,{recursive:true,force:true}); }
  console.log('Verified and exported synthetic fixture');
} catch {
  console.error('Synthetic fixture rejected; check profile, staged bytes and fresh output path');
  process.exitCode = 1;
}
