import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';
import {URL} from 'node:url';
import {expect, it} from 'vitest';

const fixture = `#!/bin/bash
set -eu
[[ "$1 $2" = '--no-cli-pager --no-cli-auto-prompt' ]] || exit 60
shift 2
case "$1 $2" in
  'sts get-caller-identity') echo 'arn:aws:sts::111111111111:assumed-role/ipad-game-github-developer/ipad-game-seed-audit';;
  'cloudformation describe-stacks') printf '%s\\t%s\\n' 'ipad-game-budget-tag-seed' 'CREATE_COMPLETE';;
  'configservice list-configuration-recorders') echo '{"ConfigurationRecorderSummaries":[]}';;
  'configservice describe-configuration-recorder-status') echo '{"ConfigurationRecordersStatus":[]}';;
  'cloudtrail describe-trails') echo '{"trailList":[]}';;
  'ec2 describe-regions') echo '{"Regions":[{"RegionName":"ap-northeast-1"},{"RegionName":"ap-southeast-2"}]}';;
  'cloudtrail list-event-data-stores')
    [[ "$3" = '--region' ]] || exit 61
    echo "$4" >> "$CALLS"
    case "$4" in
      ap-northeast-1) echo '{"EventDataStores":[{}]}';;
      ap-southeast-2)
        if [[ "$FAIL_SECOND" = 1 ]]; then echo 'private fixture provider error' >&2; exit 33; fi
        echo '{"EventDataStores":[{},{}]}';;
      *) exit 62;;
    esac;;
  *) exit 63;;
esac
`;

function execute(failSecond) {
  const workflow = readFileSync(new URL('../.github/workflows/aws-tokyo-seed-audit-readonly.yml', import.meta.url), 'utf8');
  // Extract the final shell step verbatim, removing only its YAML indentation.
  const lines = workflow.split('\n');
  const step = lines.indexOf('      - name: Check the fixed seed stack and only aggregate audit metadata');
  if (step === -1) throw new Error('Seed audit step missing');
  const run = lines.indexOf('        run: |', step);
  if (run === -1) throw new Error('Seed audit shell missing');
  const body = [];
  for (const line of lines.slice(run + 1)) {
    if (!line.startsWith('          ') && line !== '') break;
    body.push(line.slice(10));
  }
  if (body.length === 0) throw new Error('Seed audit shell empty');
  const dir = mkdtempSync(join(tmpdir(), 'seed-audit-fixture-'));
  const calls = join(dir, 'calls');
  try {
    writeFileSync(join(dir, 'aws'), fixture, {mode: 0o700, flag: 'wx'});
    writeFileSync(calls, '', {mode: 0o600, flag: 'wx'});
    const result = spawnSync('/bin/bash', ['--noprofile', '--norc'], {
      cwd: dir,
      input: body.join('\n') + '\n',
      encoding: 'utf8',
      timeout: 5000,
      env: {
        PATH: dir + ':/usr/bin:/bin', HOME: dir, TMPDIR: dir, LC_ALL: 'C',
        EXPECTED_ACCOUNT: '111111111111', CALLS: calls, FAIL_SECOND: failSecond ? '1' : '0',
      },
    });
    if (result.error) throw result.error;
    return {...result, regions: readFileSync(calls, 'utf8').trim().split('\n')};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

// Match the Linux Actions runner (macOS system Bash lacks mapfile).
it.skipIf(process.platform !== 'linux')('visits both enabled regions, then prints only combined Lake counts', () => {
  const result = execute(false);
  expect(result.status).toBe(0);
  expect(result.regions).toEqual(['ap-northeast-1', 'ap-southeast-2']);
  expect(result.stdout).toContain('enabled-region event data stores: 3');
  expect(result.stdout).not.toContain('111111111111');
});

it.skipIf(process.platform !== 'linux')('holds on a failed second region without printing a partial count', () => {
  const result = execute(true);
  expect(result.status).toBe(1);
  expect(result.regions).toEqual(['ap-northeast-1', 'ap-southeast-2']);
  expect(result.stderr).toContain('CloudTrail Lake inventory inconclusive (HOLD)');
  expect(result.stderr).not.toContain('private fixture provider error');
  expect(result.stdout).not.toContain('enabled-region event data stores:');
});
