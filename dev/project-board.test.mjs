import {describe, expect, it, vi} from 'vitest';
import {classify, routeEvent, statusFromFacts, synchronize, transition} from './project-board.mjs';

const repository = {id: 1499292716, full_name: 'muririn/ipad-game-platform'};
const pr = (set = {}) => ({
  head: {repo: repository, ref: 'issue-117'},
  base: {repo: repository, ref: 'main'}, state: 'open', merged_at: null, ...set,
});
const merged = pr({state: 'closed', merged_at: '2026-01-01T01:00:00Z'});
const sortOptions = ['Todo', 'In Progress', 'In Review', 'Done'].map((name, i) => ({name, id: String(i)}));
const fixture = ({pulls = [], branch = true, status = 'Todo', account = 'muririn', options = sortOptions, archived = false} = {}) => {
  const reads = vi.fn(async path => {
    if (path === '/issues/117') return {number: 117, node_id: 'issue-id', repository_url: 'https://api.github.com/repos/muririn/ipad-game-platform'};
    if (path.startsWith('/pulls?state=all&base=main&head=muririn%3Aissue-117&per_page=100')) return pulls;
    if (path === '/git/ref/heads/issue-117') return branch ? {ref: 'refs/heads/issue-117'} : null;
    throw new Error('Unexpected endpoint');
  });
  const calls = vi.fn(async query => {
    if (query.startsWith('query Board')) return {viewer: {login: account}, user: {projectV2: {id: 'board', number: 1, field: {id: 'field', options}}}};
    if (query.startsWith('mutation Add')) return {addProjectV2ItemById: {item: {id: 'card'}}};
    if (query.startsWith('query Item')) return {node: {id: 'card', isArchived: archived, project: {id: 'board'}, content: {id: 'issue-id'}, fieldValueByName: {name: status}}};
    if (query.startsWith('mutation SetStatus')) return {updateProjectV2ItemFieldValue: {projectV2Item: {id: 'card'}}};
    throw new Error('Unexpected operation');
  });
  return {calls, reads, run: (dryRun = false) => synchronize({n: 117, read: reads, graphql: calls, dryRun})};
};

describe('project board lifecycle', () => {
  it('recognizes only the configured repo, real issue events and the canonical branch', () => {
    expect(classify('issues', {repository, action: 'opened', issue: {number: 117}})).toBe(117);
    expect(classify('issues', {repository, action: 'edited', issue: {number: 117}})).toBeUndefined();
    expect(classify('create', {repository, ref_type: 'branch', ref: 'issue-117'})).toBe(117);
    for (const ref of ['issue-0117','issue-117-extra','main','issue-0','issue-117\n']) {
      expect(classify('create', {repository, ref_type: 'branch', ref})).toBeUndefined();
    }
    expect(classify('create', {repository, ref_type: 'tag', ref: 'issue-117'})).toBeUndefined();
    expect(classify('create', {repository: {...repository, id: 1}, ref_type: 'branch', ref: 'issue-117'})).toBeUndefined();
  });

  it('recognizes the existing Verify workflow for same-repo PRs only', () => {
    const run = {workflow_id: 456588732, event: 'pull_request', head_repository: repository, head_branch: 'issue-117'};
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
