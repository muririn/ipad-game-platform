import { readFileSync } from 'node:fs';
import process from 'node:process';

// Scope: same-repository references in a main-targeted PR description only.
// Conservative textual matching is intentional, including in examples.
const closingReference = /(?<![\w/-])(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)(?:\s*:\s*|\s+)(?:#|muririn\/ipad-game-platform#|https:\/\/github\.com\/muririn\/ipad-game-platform\/issues\/)(0*(?:567|605))(?![\w/-])/i;

try {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = event.pull_request;
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request'
    || event.repository?.full_name !== 'muririn/ipad-game-platform'
    || pr?.base?.ref !== 'main'
    || (typeof pr.body !== 'string' && pr.body !== null)) {
    throw new TypeError('Unexpected PR event');
  }
  if (closingReference.test(pr.body ?? '')) {
    process.stderr.write('Operational issues #567 and #605 need live evidence. Use Refs, not a closing keyword.\n');
    process.exitCode = 1;
  }
} catch {
  process.stderr.write('Could not validate the operational-issue closing policy.\n');
  process.exitCode = 2;
}
