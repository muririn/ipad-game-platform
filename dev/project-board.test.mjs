import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, URL} from 'node:url';
import process from 'node:process';
import assert from 'node:assert/strict';
import {describe, expect, it, vi} from 'vitest';
import {classify, routeEvent, statusFromFacts, synchronize, transition} from './project-board.mjs';

const repository = {id: 1499292716, full_name: 'muririn/ipad-game-platform'};
const pr = (set = {}) => ({
  head: {repo: repository, ref: 'feature/117'},
  base: {repo: repository, ref: 'main'}, state: 'open', merged_at: null, ...set,
});
const merged = pr({state: 'closed', merged_at: '2026-01-01T01:00:00Z'});
const sortOptions = ['Todo', 'In Progress', 'In Review', 'Done'].map((name, i) => ({name, id: String(i)}));
const fixture = ({pulls = [], branch = true, status = 'Todo', account = 'muririn', options = sortOptions, archived = false, staleReadback = false} = {}) => {
  let current = status;
  const reads = vi.fn(async path => {
    if (path === '/issues/117') return {number: 117, node_id: 'issue-id', repository_url: 'https://api.github.com/repos/muririn/ipad-game-platform'};
    if (path.startsWith('/pulls?state=all&base=main&head=muririn%3Afeature%2F117&per_page=100')) return pulls;
    if (path === '/git/ref/heads/feature/117') return branch ? {ref: 'refs/heads/feature/117'} : null;
    throw new Error('Unexpected endpoint');
  });
  const calls = vi.fn(async (query, variables) => {
    if (query.startsWith('query Board')) return {viewer: {login: account}, user: {projectV2: {id: 'board', number: 1, field: {id: 'field', options}}}};
    if (query.startsWith('mutation Add')) return {addProjectV2ItemById: {item: {id: 'card'}}};
    if (query.startsWith('query Item')) return {node: {id: 'card', isArchived: archived, project: {id: 'board'}, content: {id: 'issue-id'}, fieldValueByName: {name: current}}};
    if (query.startsWith('mutation SetStatus')) {
      if (!staleReadback) current = options.find(o => o.id === variables.option)?.name;
      return {updateProjectV2ItemFieldValue: {projectV2Item: {id: 'card'}}};
    }
    throw new Error('Unexpected operation');
  });
  return {calls, reads, run: (dryRun = false) => synchronize({n: 117, read: reads, graphql: calls, dryRun})};
};

describe('project board lifecycle', () => {
  it.each([
    ['automatic issue event', 'issues', {action: 'opened', issue: {number: 117}}, 0],
    ['manual dry run', 'workflow_dispatch', {inputs: {issue_number: '117', dry_run: true}}, 1],
    ['manual apply', 'workflow_dispatch', {inputs: {issue_number: '117', dry_run: false}}, 1],
  ])('reports a missing credential for %s without network access', (_label, event, payload, expectedExit) => {
    const dir = mkdtempSync(join(tmpdir(), 'project-board-test-'));
    try {
      const eventPath = join(dir, 'event.json');
      const summaryPath = join(dir, 'summary.md');
      writeFileSync(eventPath, JSON.stringify({repository, ...payload}));
      const result = spawnSync(process.execPath, [
        '--import', 'data:text/javascript,globalThis.fetch=()=>process.exit(99)',
        fileURLToPath(new URL('./project-board.mjs', import.meta.url)),
      ], {encoding: 'utf8', env: {
        GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: eventPath, GITHUB_REF: 'refs/heads/main',
        GITHUB_STEP_SUMMARY: summaryPath, BOARD_ISSUE: '117',
      }});
      expect(result.status, result.stderr).toBe(expectedExit);
      expect(result.stdout).toContain('::warning::Project board: not applied');
      expect(readFileSync(summaryPath, 'utf8')).toContain('PROJECT_BOARD_TOKEN is not configured');
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it('recognizes only the configured repo, real issue events and approved branch names', () => {
    expect(classify('issues', {repository, action: 'opened', issue: {number: 117}})).toBe(117);
    expect(classify('issues', {repository, action: 'edited', issue: {number: 117}})).toBeUndefined();
    expect(classify('create', {repository, ref_type: 'branch', ref: 'issue-117'})).toBe(117);
    expect(classify('create', {repository, ref_type: 'branch', ref: 'issue-117-review'})).toBe(117);
    expect(classify('create', {repository, ref_type: 'branch', ref: 'feature/117'})).toBe(117);
    for (const ref of ['feature/0117','feature/0','feature/117-fix','feature/117/1','feature/117\n','refs/heads/feature/117','issue-0117','issue-117-123','main','issue-0','issue-117\n']) {
      expect(classify('create', {repository, ref_type: 'branch', ref})).toBeUndefined();
    }
    expect(classify('create', {repository, ref_type: 'tag', ref: 'issue-117'})).toBeUndefined();
    expect(classify('create', {repository: {...repository, id: 1}, ref_type: 'branch', ref: 'issue-117'})).toBeUndefined();
  });

  it('recognizes the existing Verify workflow for same-repo PRs only', () => {
    const run = {workflow_id: 456588732, event: 'pull_request', head_repository: repository, head_branch: 'feature/117'};
    const e = workflow_run => ({repository, action: 'requested', workflow_run});
    expect(classify('workflow_run', e(run))).toBe(117);
    expect(classify('workflow_run', {...e(run), action: 'completed'})).toBe(117);
    expect(classify('workflow_run', e({...run, head_repository: {...repository,id: 1}}))).toBeUndefined();
    expect(classify('workflow_run', e({...run, workflow_id: 11}))).toBeUndefined();
    expect(classify('workflow_run', e({...run, event: 'push'}))).toBeUndefined();
    expect(classify('workflow_dispatch', {repository, inputs: {issue_number: '117'}}, false)).toBeUndefined();
    expect(classify('workflow_dispatch', {repository, inputs: {issue_number: '117'}}, true)).toBe(117);
  });

  it('resolves an exact merged PR for a main push and rejects ambiguity', async () => {
    const after = 'a'.repeat(40);
    const payload = {repository, after, ref: 'refs/heads/main', deleted: false};
    const row = {...merged, merge_commit_sha: after};
    const reader = vi.fn(async () => [row]);
    expect(await routeEvent('push', payload, false, reader)).toBe(117);
    expect(reader).toHaveBeenCalledWith(`/commits/${after}/pulls?per_page=100`);
    expect(await routeEvent('push', {...payload, ref: 'refs/heads/dev'}, false, reader)).toBeUndefined();
    expect(await routeEvent('push', payload, false, async () => [row, row])).toBeUndefined();
    expect(await routeEvent('push', payload, false, async () => [pr({merge_commit_sha: after})])).toBeUndefined();
    expect(await routeEvent('push', payload, false, async () => [{...row, merge_commit_sha: 'b'.repeat(40)}])).toBeUndefined();
  });

  it('derives Todo, In Progress, In Review and Done from current facts, not event order', () => {
    expect(statusFromFacts(117, [], false)).toBe('Todo');
    expect(statusFromFacts(117, [], true)).toBe('In Progress');
    expect(statusFromFacts(117, [pr({state: 'closed'}), pr()], true)).toBe('In Review');
    expect(statusFromFacts(117, [pr({state: 'closed'})], true)).toBe('In Progress');
    expect(statusFromFacts(117, [pr({state: 'closed'})], false)).toBe('Todo');
    expect(statusFromFacts(117, [pr(), merged], false)).toBe('Done');
    expect(() => statusFromFacts(117, Array(100).fill(pr()), true)).toThrow();
    expect(transition('Done', 'Todo')).toBeUndefined();
    expect(transition('ブロック中', 'Todo')).toBeUndefined();
  });

  it('keeps a live-work issue out of Done until operational acceptance', async () => {
    const n = 570;
    const branch = 'feature/570';
    const head = {repo: repository, ref: branch};
    const historical = {...merged, head};
    const review = pr({head});
    const run = (state, pulls, exists = true) => synchronize({
      n, dryRun: true,
      read: async path => {
        if (path === '/issues/570') return {
          number: n, node_id: 'issue-id', state,
          repository_url: 'https://api.github.com/repos/muririn/ipad-game-platform',
        };
        if (path === '/git/ref/heads/feature/570') return exists ? {ref: 'refs/heads/feature/570'} : null;
        if (path === '/pulls?state=all&base=main&head=muririn%3Afeature%2F570&per_page=100') return pulls;
        throw new Error('Unexpected endpoint');
      },
      graphql: async () => ({
        viewer: {login: 'muririn'}, user: {projectV2: {
          id: 'board', number: 1, field: {id: 'field', options: sortOptions},
        }},
      }),
    });
    await expect(run('open', [historical])).resolves.toEqual({desired: 'In Progress', changed: false});
    await expect(run('open', [historical, review])).resolves.toEqual({desired: 'In Review', changed: false});
    await expect(run('open', [historical], false)).resolves.toEqual({desired: 'Todo', changed: false});
    await expect(run('closed', [historical])).resolves.toEqual({desired: 'Done', changed: false});
    await expect(run(undefined, [historical])).rejects.toThrow('Missing live-acceptance issue state');
    expect(statusFromFacts(117, [merged], false)).toBe('Done');
    expect(transition('Done', 'In Progress')).toBeUndefined();
  });

  it('adds the issue to the fixed project and writes the pinned item, field and option', async () => {
    const f = fixture({pulls: [pr()]});
    expect(await f.run()).toEqual({desired: 'In Review', changed: true});
    expect(f.calls.mock.calls[0][1]).toEqual({owner: 'muririn', number: 1});
    expect(f.calls.mock.calls[1][1]).toEqual({project: 'board', content: 'issue-id'});
    expect(f.calls.mock.calls[3][1]).toEqual({project: 'board', item: 'card', field: 'field', option: '2'});
    const opened = fixture({branch: false, status: null});
    expect(await opened.run()).toEqual({desired: 'Todo', changed: true});
    expect(opened.calls.mock.calls[3][1].option).toBe('0');
  });

  it('requires the observed status after review, merge, and initial Todo writes', async () => {
    for (const facts of [{pulls: [pr()]}, {pulls: [merged], branch: false}, {status: null, branch: false}]) {
      const f = fixture({...facts, staleReadback: true});
      await expect(f.run()).rejects.toThrow('Project status readback failed');
      expect(f.calls.mock.calls.filter(([query]) => query.startsWith('query Item'))).toHaveLength(2);
      expect(f.calls.mock.calls.filter(([query]) => query.startsWith('mutation SetStatus'))).toHaveLength(1);
    }
  });

  it('reconciles the same feature card through review and confirmed merge without moving backwards', async () => {
    const pulls = [];
    const f = fixture({pulls});
    expect(await f.run()).toEqual({desired: 'In Progress', changed: true});
    pulls.push(pr());
    expect(await f.run()).toEqual({desired: 'In Review', changed: true});
    pulls[0] = merged;
    expect(await f.run()).toEqual({desired: 'Done', changed: true});
    pulls.pop();
    expect(await f.run()).toEqual({desired: 'In Progress', changed: false});
    expect(f.calls.mock.calls.filter(([query]) => query.startsWith('mutation SetStatus'))
      .map(([, fields]) => [fields.item, fields.option])).toEqual([['card', '1'], ['card', '2'], ['card', '3']]);
  });

  it('does not mutate on dry run, account mismatch, or absent status configuration', async () => {
    const readOnly = fixture();
    expect(await readOnly.run(true)).toEqual({desired: 'In Progress', changed: false});
    expect(readOnly.calls).toHaveBeenCalledTimes(1);
    for (const f of [fixture({account: 'different'}), fixture({options: sortOptions.slice(0, 3)})]) {
      await expect(f.run()).rejects.toThrow();
      expect(f.calls).toHaveBeenCalledTimes(1);
    }
  });


  it('does not mutate if two Status names resolve to the same option ID', async () => {
    const options = sortOptions.map(o => o.name === 'Done' ? {...o, id: sortOptions[0].id} : o);
    const f = fixture({options, pulls: [merged]});
    await expect(f.run()).rejects.toThrow('Ambiguous Status option IDs');
    expect(f.calls).toHaveBeenCalledTimes(1);
    expect(f.calls.mock.calls[0][0]).toMatch(/^query Board/);
  });
  it('does not regress Done, override an archived card, or rewrite an identical status', async () => {
    for (const f of [fixture({status: 'Done'}), fixture({archived: true}), fixture({pulls: [merged], status: 'Done'})]) {
      expect((await f.run()).changed).toBe(false);
      expect(f.calls).toHaveBeenCalledTimes(3);
    }
  });
});

const slug = 'issue-117-review';
function createFixture({initial = 'Todo', branch = slug, open = true, live = true, archived = false, pulls = [], openedIssue = false, staleReadback = false} = {}) {
  let current = initial, writes = 0;
  const operations = [];
  const read = async path => {
    if (path === '/issues/117') return {number: 117, node_id: 'issue-id', state: open ? 'open' : 'closed', repository_url: 'https://api.github.com/repos/muririn/ipad-game-platform'};
    if (path === '/git/ref/heads/' + (openedIssue ? 'feature/117' : branch)) return !openedIssue && live ? {ref: 'refs/heads/' + branch} : null;
    if (path === '/pulls?state=' + (openedIssue ? 'all' : 'open') + '&base=main&head=' + encodeURIComponent('muririn:' + (openedIssue ? 'feature/117' : branch)) + '&per_page=100') return pulls;
    throw new Error('Unanticipated repository read');
  };
  const graphql = async (query, variables) => {
    operations.push(query.split('(')[0]);
    if (query.startsWith('query Board')) return {viewer: {login: 'muririn'}, user: {projectV2: {id: 'board', number: 1, field: {id: 'field', options: sortOptions}}}};
    if (query.startsWith('mutation Add')) return {addProjectV2ItemById: {item: {id: 'card'}}};
    if (query.startsWith('query Item')) return {node: {id: 'card', isArchived: archived, project: {id: 'board'}, content: {id: 'issue-id'}, fieldValueByName: {name: current}}};
    if (query.startsWith('mutation SetStatus')) {
      writes++;
      if (!staleReadback) current = sortOptions.find(o => o.id === variables.option)?.name;
      return {updateProjectV2ItemFieldValue: {projectV2Item: {id: 'card'}}};
    }
    throw new Error('Unanticipated project request');
  };
  return {get writes() { return writes; }, operations,
    run: () => synchronize({n: 117, read, graphql, dryRun: false, createdBranch: openedIssue ? undefined : branch, openedIssue})};
}

describe('branch creation reconciliation', () => {
  it('promotes one exact branch create and reads back the new column; duplicate does not write', async () => {
    for (const branch of ['feature/117', 'issue-117', slug]) {
      const f = createFixture({branch});
      assert.deepEqual(await f.run(), {desired: 'In Progress', changed: true});
      assert.equal(f.operations.filter(op => op === 'query Item').length, 2);
      assert.equal((await f.run()).changed, false);
      assert.equal(f.writes, 1);
    }
  });

  it('does not report a successful write when the current status cannot be read back', async () => {
    await assert.rejects(createFixture({staleReadback: true}).run(), /status readback failed/);
  });

  it('does not promote closed issues, vanished branches, archived cards or cards beyond Todo', async () => {
    for (const options of [{open: false}, {live: false}, {archived: true}, {initial: 'In Review'}, {initial: 'Done'}, {initial: 'ブロック中'}]) {
      const f = createFixture(options);
      assert.equal((await f.run()).changed, false);
      assert.equal(f.writes, 0);
      if (options.open === false || options.live === false) assert.deepEqual(f.operations, []);
    }
  });

  it('gives an earlier same-repo/main open PR precedence without treating a different branch as associated', async () => {
    const exact = pr({head: {repo: repository, ref: slug}});
    const f = createFixture({pulls: [exact]});
    assert.equal((await f.run()).changed, false);
    assert.deepEqual(f.operations, []);
    const fork = pr({head: {repo: {...repository, id: 7}, ref: slug}});
    assert.equal((await createFixture({pulls: [fork, pr()]}).run()).changed, true);
  });

  it('does not roll back In Progress when issues.opened arrives late', async () => {
    const f = createFixture({openedIssue: true, initial: 'In Progress'});
    assert.equal((await f.run()).changed, false);
    assert.equal(f.writes, 0);
  });

  it('uses the validated full suffix branch for the #348 merge and review', () => {
    const run = {workflow_id: 456588732, event: 'pull_request', head_repository: repository, head_branch: slug};
    assert.equal(classify('workflow_run', {repository, action: 'completed', workflow_run: run}), 117);
    const suffixMerge = pr({head: {repo: repository, ref: slug}, state: 'closed', merged_at: '2026-12-19T17:39:21Z'});
    assert.equal(statusFromFacts(117, [suffixMerge], false), 'Todo');
    assert.equal(statusFromFacts(117, [suffixMerge], false, slug), 'Done');
    assert.throws(() => statusFromFacts(118, [suffixMerge], false, slug), /Incomplete repository facts/);
  });
});

it('binds branch validation to CLI sync and reports missing Projects access as not applied', async () => {
  const {spawnSync} = await import('node:child_process');
  const {mkdtempSync, readFileSync, rmSync, writeFileSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {fileURLToPath, URL} = await import('node:url');
  const process = (await import('node:process')).default;
  const dir = mkdtempSync(join(tmpdir(), 'project-board-cli-'));
  try {
    const event = join(dir, 'event.json'), output = join(dir, 'output'), summary = join(dir, 'summary');
    writeFileSync(event, JSON.stringify({repository, ref_type: 'branch', ref: 'issue-117-test'}));
    const disableFetch = 'data:text/javascript,globalThis.fetch=()=>{process.exit(99)}';
    const cli = fileURLToPath(new URL('./project-board.mjs', import.meta.url));
    const run = (action, issue) => spawnSync(process.execPath, ['--import', disableFetch, cli, action], {
      encoding: 'utf8', timeout: 5000,
      env: {GITHUB_EVENT_NAME: 'create', GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, BOARD_ISSUE: issue},
    });
    const classifyResult = run('classify', '');
    assert.equal(classifyResult.status, 0, classifyResult.stderr);
    assert.equal(readFileSync(output, 'utf8'), 'issue=117\n');
    const missing = run('sync', '117');
    assert.equal(missing.status, 0, missing.stderr);
    assert.match(missing.stdout, /not applied/);
    assert.match(readFileSync(summary, 'utf8'), /not applied/);
    assert.doesNotMatch(missing.stdout, /updated/);
    const mismatch = run('sync', '118');
    assert.equal(mismatch.status, 1, mismatch.stderr);
    assert.match(mismatch.stderr, /Project board sync stopped/);
    assert.equal(mismatch.stdout, '');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

it('routes the production #348 push using the exact GitHub-associated PR branch', async () => {
  const after = '14e669cfffdf6122728cc6d316a5c61aa5dd7f1d';
  const branch = 'issue-117-cli-board-receipt';
  const push = {repository, ref: 'refs/heads/main', after, deleted: false};
  const associated = pr({number: 348, head: {repo: repository, ref: branch}, state: 'closed',
    merge_commit_sha: after, merged_at: '2026-12-19T17:39:21Z'});
  let routed;
  assert.equal(await routeEvent('push', push, false, async path => {
    assert.equal(path, `/commits/${after}/pulls?per_page=100`);
    return [associated];
  }, value => { routed = value; }), 117);
  assert.equal(routed, branch);
  assert.equal(statusFromFacts(117, [associated], false, routed), 'Done');
  const fork = {...associated, head: {...associated.head, repo: {...repository, id: 42}}};
  assert.equal(await routeEvent('push', push, false, async () => [fork]), undefined);
});

it('keeps a reviewed issue in review when a delayed event sees only another live branch', async () => {
  const f = fixture({status: 'In Review', branch: true});
  assert.deepEqual(await f.run(), {desired: 'In Progress', changed: false});
  assert.equal(f.calls.mock.calls.some(([query]) => query.startsWith('mutation SetStatus')), false);
});

it('keeps progress when a lagging event sees no branch, but permits a verified merge', async () => {
  const older = fixture({status: 'In Progress', branch: false});
  assert.deepEqual(await older.run(), {desired: 'Todo', changed: false});
  const newer = fixture({status: 'In Review', pulls: [merged], branch: false});
  assert.deepEqual(await newer.run(), {desired: 'Done', changed: true});
});

describe('manual branch reconciliation', () => {
  const branch = 'issue-117-board-repair';
  const event = branch_name => ({repository, inputs: {issue_number: '117', branch_name}});
  it.each([[undefined, undefined], ['', undefined], ['feature/117', 'feature/117'], ['issue-117', 'issue-117'], [branch, branch]])('routes %s only on main', async (value, expected) => {
    const record = vi.fn();
    expect(await routeEvent('workflow_dispatch', event(value), false, undefined, record)).toBeUndefined();
    expect(record).not.toHaveBeenCalled();
    expect(await routeEvent('workflow_dispatch', event(value), true, undefined, record)).toBe(117);
    expect(record.mock.calls).toEqual(expected ? [[expected]] : []);
  });
  it.each(['feature/118', 'feature/117-extra', 'issue-118-board-repair', 'refs/heads/issue-117', 'issue-117-Bad', null, 117])('rejects out-of-scope input %s before recording', async value => {
    const record = vi.fn();
    await expect(routeEvent('workflow_dispatch', event(value), true, undefined, record)).rejects.toThrow('Manual branch must match the selected issue');
    expect(record).not.toHaveBeenCalled();
  });
  it.each([['In Progress', []], ['In Review', [{state: 'open'}]], ['Done', [{state: 'closed', merged_at: '2026-12-22T03:00:00Z'}]], [null, []]])('derives %s from the selected ref and PR facts', async (desired, pulls) => {
    const f = fixture();
    const read = vi.fn(async path => {
      if (path === '/git/ref/heads/' + branch) return desired ? {ref: 'refs/heads/' + branch} : null;
      if (path === '/pulls?state=all&base=main&head=muririn%3A' + branch + '&per_page=100') return pulls.map(p => pr({...p, head: {repo: repository, ref: branch}}));
      return f.reads(path);
    });
    const run = synchronize({n: 117, read, graphql: f.calls, dryRun: true, manual: true, routedBranch: branch});
    if (desired === null) {
      await expect(run).rejects.toThrow('Manual branch does not exist');
      expect(f.calls).not.toHaveBeenCalled();
    } else {
      await expect(run).resolves.toEqual({desired, changed: false});
      expect(f.calls).toHaveBeenCalledTimes(1);
    }
  });
});
