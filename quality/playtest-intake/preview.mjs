import { Buffer } from 'node:buffer';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { collectPlaytestCandidates } from './intake.mjs';

const maxBytes = 64 * 1024;
const keys = ['observations','openIssues','dispositions'];

try {
  if (process.argv.length !== 4 || process.argv[2] !== '--app') throw new TypeError('unexpected arguments');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxBytes) throw new RangeError('input too large');
    chunks.push(chunk);
  }
  const input = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== keys.length || !keys.every(k=>Object.hasOwn(input,k))) {
    throw new TypeError('invalid input');
  }
  const {observations,openIssues,dispositions} = input;
  const preview = collectPlaytestCandidates(process.argv[3],observations,openIssues,dispositions);
  process.stdout.write(JSON.stringify(preview)+'\n');
} catch {
  process.stderr.write('Invalid approved playtest JSON.\n');
  process.exitCode=2;
}
