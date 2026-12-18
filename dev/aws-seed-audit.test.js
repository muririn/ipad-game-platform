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
printf '%s\\n' "$1 $2" >> "$OPERATIONS"
case "$1 $2" in
  'sts get-caller-identity') echo 'arn:aws:sts::111111111111:assumed-role/ipad-game-github-developer/ipad-game-seed-audit';;
  'cloudformation describe-stacks')
    [[ "$*" == *'--region ap-northeast-1 --stack-name ipad-game-budget-tag-seed '* ]] || exit 64
    case "$SEED" in
      present) printf '%s\\t%s\\n' 'ipad-game-budget-tag-seed' 'CREATE_COMPLETE';;
      absent) echo 'An error occurred (ValidationError): Stack with id ipad-game-budget-tag-seed does not exist' >&2; exit 35;;
      denied) echo 'An error occurred (AccessDenied): private fixture denial' >&2; exit 36;;
      *) exit 65;;
    esac;;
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
        if [[ "$FAIL_SECOND" = 2 ]]; then echo '{"EventDataStores":[],"NextToken":"PRIVATE_CURSOR"}'; exit 0; fi
        if [[ "$FAIL_SECOND" = 1 ]]; then echo 'private fixture provider error' >&2; exit 33; fi
        echo '{"EventDataStores":[{},{}]}';;
      *) exit 62;;
    esac;;
  *) exit 63;;
esac
`;

function execute(failSecond, seed = 'absent') {
  const body = readFileSync(new URL('./fixtures/aws-seed-audit.bash.txt', import.meta.url), 'utf8');
  const dir = mkdtempSync(join(tmpdir(), 'seed-audit-fixture-'));
  const calls = join(dir, 'calls');
  const operations = join(dir, 'operations');
  try {
    writeFileSync(join(dir, 'fake-aws'), fixture, {mode: 0o700, flag: 'wx'});
    writeFileSync(calls, '', {mode: 0o600, flag: 'wx'});
    writeFileSync(operations, '', {mode: 0o600, flag: 'wx'});
    const result = spawnSync('/bin/bash', ['--noprofile', '--norc'], {
      cwd: dir,
      input: body,
      encoding: 'utf8',
      timeout: 5000,
      env: {
        PATH: dir + ':/usr/bin:/bin', HOME: dir, TMPDIR: dir, LC_ALL: 'C',
        SEED_OFFLINE_FIXTURE: 'synthetic-seed-test-v1', EXPECTED_ACCOUNT: '111111111111', CALLS: calls, OPERATIONS: operations, SEED: seed, FAIL_SECOND: failSecond === 'incomplete' ? '2' : failSecond ? '1' : '0',
      },
    });
    if (result.error) throw result.error;
    return {...result, regions: readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean),
      operations: readFileSync(operations, 'utf8').trim().split('\n').filter(Boolean)};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

// Match the Linux Actions runner (macOS system Bash lacks mapfile).
it.skipIf(process.platform !== 'linux')('visits both enabled regions, then prints only combined Lake counts', () => {
  const result = execute(false);
  expect(result.status).toBe(0);
  expect(result.regions).toEqual(['ap-northeast-1', 'ap-southeast-2']);
  expect(result.stdout).toContain('Exact Tokyo seed stack: not found.');
  expect(result.operations).toContain('configservice list-configuration-recorders');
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

it.skipIf(process.platform !== 'linux')('does not inventory audit services when the exact seed already exists', () => {
  const result = execute(false, 'present');
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('present; do not recreate');
  expect(result.stdout).toContain('tag status and costs remain unverified');
  expect(result.operations).toEqual(['sts get-caller-identity', 'cloudformation describe-stacks']);
  expect(result.regions).toEqual([]);
});

it.skipIf(process.platform !== 'linux')('holds on denied DescribeStacks without inventory or leaking the provider denial', () => {
  const result = execute(false, 'denied');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Exact Tokyo seed stack lookup inconclusive (HOLD)');
  expect(result.stderr).not.toContain('private fixture denial');
  expect(result.stdout).not.toContain('not found');
  expect(result.operations).toEqual(['sts get-caller-identity', 'cloudformation describe-stacks']);
  expect(result.regions).toEqual([]);
});

it.skipIf(process.platform !== 'linux')('cannot run the shell fixture outside its synthetic harness', () => {
  const body = readFileSync(new URL('./fixtures/aws-seed-audit.bash.txt', import.meta.url), 'utf8');
  const result = spawnSync('/bin/bash',['--noprofile','--norc'], {
    input: body, env: {PATH: '/usr/bin:/bin'}, encoding: 'utf8', timeout: 5000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(64);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('');
});

it.skipIf(process.platform !== 'linux')('holds on an exit-zero Lake response with an unresolved page cursor', () => {
  const result = execute('incomplete');
  expect(result.status).toBe(1);
  expect(result.regions).toEqual(['ap-northeast-1', 'ap-southeast-2']);
  expect(result.stderr).toContain('CloudTrail Lake inventory inconclusive (HOLD)');
  expect(result.stderr).not.toContain('PRIVATE_CURSOR');
  expect(result.stdout).not.toContain('enabled-region event data stores:');
});
