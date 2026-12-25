import {appendFileSync, readFileSync} from 'node:fs';
import process from 'node:process';
import {pathToFileURL} from 'node:url';

const owner = 'muririn';
const repo = `${owner}/ipad-game-platform`;
const repoId = 1499292716;
const api = 'https://api.github.com';
const projectNumber = 1;
const verifyWorkflowId = 456588732;
// Operational acceptance in #529 requires live evidence, not a merged code PR.
const liveAcceptanceIssues = new Set([566, 567, 570, 572, 575, 577, 580, 581, 605]);
const statuses = ['Todo', 'In Progress', 'In Review', 'Done'];
const validNumber = n => Number.isSafeInteger(n) && n > 0;
function issueNumber(v) {
  if (typeof v !== 'string' || !/^[1-9][0-9]{0,9}$/.test(v)) return;
  return Number(v);
}
const canonicalBranch = n => `feature/${n}`;
const featureBranchNumber = ref => typeof ref === 'string'
  ? issueNumber(/^feature\/([1-9][0-9]{0,9})$/.exec(ref)?.[1]) : undefined;
const legacyBranchNumber = ref => typeof ref === 'string'
  ? issueNumber(/^issue-([1-9][0-9]{0,9})$/.exec(ref)?.[1]) : undefined;
const slugBranchNumber = ref => typeof ref === 'string' && ref.length <= 96
  ? issueNumber(/^issue-([1-9][0-9]{0,9})-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.exec(ref)?.[1]) : undefined;
const createBranchNumber = ref => featureBranchNumber(ref) ?? legacyBranchNumber(ref) ?? slugBranchNumber(ref);
const sameRepo = r => r?.id === repoId && r.full_name === repo;

function matchingPull(pr, branch) {
  return sameRepo(pr?.head?.repo) && pr.head.ref === branch &&
    sameRepo(pr?.base?.repo) && pr.base.ref === 'main';
}

// Event data chooses an issue number, never the desired status or code to run.
export function classify(event, payload, dispatchOnMain = false) {
  if (!sameRepo(payload?.repository)) return;
  let n;
  if (event === 'issues' && payload.action === 'opened' && !payload.issue?.pull_request) {
    n = payload.issue?.number;
  } else if (event === 'create' && payload.ref_type === 'branch') {
    n = createBranchNumber(payload.ref);
  } else if (event === 'workflow_run' && ['requested', 'completed'].includes(payload.action)) {
    const run = payload.workflow_run;
    if (run?.workflow_id === verifyWorkflowId && run.event === 'pull_request' && sameRepo(run.head_repository)) {
      n = createBranchNumber(run.head_branch);
    }
  } else if (event === 'workflow_dispatch' && dispatchOnMain) {
    n = issueNumber(payload.inputs?.issue_number);
  }
  return validNumber(n) ? n : undefined;
}

// Protected main push: resolve associations through GitHub, not commit messages.
export async function routeEvent(event, payload, dispatchOnMain, read, recordBranch = () => {}) {
  if (event === 'workflow_dispatch') {
    const n = classify(event, payload, dispatchOnMain);
    if (n === undefined) return;
    const branch = payload.inputs?.branch_name;
    if (branch === undefined || branch === '') return n;
    if (createBranchNumber(branch) !== n) throw new Error('Manual branch must match the selected issue');
    recordBranch(branch);
    return n;
  }
  if (event !== 'push') return classify(event, payload, dispatchOnMain);
  if (!sameRepo(payload?.repository) || payload.ref !== 'refs/heads/main' ||
      payload.deleted || typeof payload.after !== 'string' || !/^[a-f0-9]{40}$/.test(payload.after) ||
      /^0+$/.test(payload.after)) return;
  const pulls = await read(`/commits/${payload.after}/pulls?per_page=100`);
  if (!Array.isArray(pulls) || pulls.length >= 100) throw new Error('Incomplete merge association data');
  const matches = pulls.filter(pr => pr.merge_commit_sha === payload.after &&
    pr.state === 'closed' && Boolean(pr.merged_at) && matchingPull(pr, pr.head?.ref) &&
    validNumber(createBranchNumber(pr.head.ref)));
  if (matches.length === 1) {
    const branch = matches[0].head.ref;
    recordBranch(branch);
    return createBranchNumber(branch);
  }
}

export function statusFromFacts(n, pulls, branchExists, branch = canonicalBranch(n), issueState) {
  if (!validNumber(n) || createBranchNumber(branch) !== n || !Array.isArray(pulls) || pulls.length >= 100 || typeof branchExists !== 'boolean') {
    throw new Error('Incomplete repository facts');
  }
  const relevant = pulls.filter(pr => matchingPull(pr, branch));
  const requiresLiveAcceptance = liveAcceptanceIssues.has(n);
  if (requiresLiveAcceptance && !['open', 'closed'].includes(issueState)) {
    throw new Error('Missing live-acceptance issue state');
  }
  if ((!requiresLiveAcceptance || issueState === 'closed') && relevant.some(pr => pr.state === 'closed' && typeof pr.merged_at === 'string' && pr.merged_at.length > 0)) return 'Done';
  if (relevant.some(pr => pr.state === 'open')) return 'In Review';
  return branchExists ? 'In Progress' : 'Todo';
}

export function transition(current, desired) {
  if (!statuses.includes(desired)) throw new Error('Unexpected desired status');
  // The board card summarizes the issue, but a late event can see only one branch.
  // Never move a card backwards based on incomplete per-branch lifecycle facts.
  const currentRank = statuses.indexOf(current);
  if (currentRank >= 0 && statuses.indexOf(desired) <= currentRank) return;
  if (current === 'ブロック中' && desired === 'Todo') return;
  if (current && currentRank < 0 && current !== 'ブロック中') return;
  return desired;
}

function nonEmpty(v) { return typeof v === 'string' && v.length > 0; }

export async function synchronize({n, read, graphql, dryRun, createdBranch, openedIssue = false, routedBranch, manual = false}) {
  if (!validNumber(n)) throw new Error('Invalid issue');
  const issue = await read(`/issues/${n}`);
  if (issue?.number !== n || issue.pull_request || issue.repository_url !== `${api}/repos/${repo}` || !nonEmpty(issue.node_id)) {
    throw new Error('Expected an issue in the configured repository');
  }
  let desired;
  if (createdBranch !== undefined) {
    if (createBranchNumber(createdBranch) !== n) throw new Error('Unexpected branch create scope');
    if (issue.state !== 'open') return {desired: null, changed: false};
    const ref = await read(`/git/ref/heads/${createdBranch}`, true);
    if (ref === null) return {desired: null, changed: false};
    if (ref?.ref !== `refs/heads/${createdBranch}`) throw new Error('Unexpected branch response');
    const pulls = await read(`/pulls?state=open&base=main&head=${encodeURIComponent(`${owner}:${createdBranch}`)}&per_page=100`);
    if (!Array.isArray(pulls) || pulls.length >= 100) throw new Error('Incomplete open PR data');
    if (pulls.some(pr => pr.state === 'open' && matchingPull(pr, createdBranch))) return {desired: null, changed: false};
    desired = 'In Progress';
  } else {
    const branch = routedBranch ?? canonicalBranch(n);
    if (createBranchNumber(branch) !== n) throw new Error('Unexpected routed branch scope');
    const pulls = await read(`/pulls?state=all&base=main&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=100`);
    const ref = await read(`/git/ref/heads/${branch}`, true);
    if (ref !== null && ref?.ref !== `refs/heads/${branch}`) throw new Error('Unexpected branch response');
    if (manual && routedBranch && ref === null) throw new Error('Manual branch does not exist');
    desired = statusFromFacts(n, pulls, ref !== null, branch, issue.state);
    // A stale event for a deleted/closed branch cannot downgrade parallel work.
    if (routedBranch && desired === 'Todo') return {desired: null, changed: false};
  }

  const cfg = await graphql(`query Board($owner: String!, $number: Int!) {
    viewer { login }
    user(login: $owner) {
      projectV2(number: $number) {
        id number
        field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
      }
    }
  }`, {owner, number: projectNumber});
  const p = cfg.user?.projectV2;
  const f = p?.field;
  if (cfg.viewer?.login !== owner || p?.number !== projectNumber || !nonEmpty(p.id) || !nonEmpty(f?.id) || !Array.isArray(f.options)) {
    throw new Error('Expected project owner, project and Status field');
  }
  const options = Object.fromEntries(statuses.map(name => {
    const matches = f.options.filter(o => o.name === name && nonEmpty(o.id));
    if (matches.length !== 1) throw new Error('Missing or ambiguous Status option');
    return [name, matches[0].id];
  }));
  if (new Set(Object.values(options)).size !== statuses.length) throw new Error('Ambiguous Status option IDs');
  if (dryRun) return {desired, changed: false};

  // GitHub returns the existing item when its content is already in this project.
  const added = await graphql(`mutation Add($project: ID!, $content: ID!) {
    addProjectV2ItemById(input: {projectId: $project, contentId: $content}) { item { id } }
  }`, {project: p.id, content: issue.node_id});
  const itemId = added.addProjectV2ItemById?.item?.id;
  if (!nonEmpty(itemId)) throw new Error('Project item not confirmed');
  const readItem = () => graphql(`query Item($item: ID!) {
    node(id: $item) { ... on ProjectV2Item {
      id isArchived project { id } content { ... on Issue { id } }
      fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
    } }
  }`, {item: itemId});
  const item = (await readItem()).node;
  if (item?.id !== itemId || item.project?.id !== p.id || item.content?.id !== issue.node_id ||
      typeof item.isArchived !== 'boolean') throw new Error('Project item identity not confirmed');
  if (item.isArchived) return {desired, changed: false};
  const current = item.fieldValueByName?.name;
  if ((createdBranch !== undefined || (openedIssue && desired === 'Todo')) && current && current !== 'Todo') {
    return {desired, changed: false};
  }
  const next = transition(current, desired);
  if (!next) return {desired, changed: false};
  const result = await graphql(`mutation SetStatus($project: ID!, $item: ID!, $field: ID!, $option: String!) {
    updateProjectV2ItemFieldValue(input: {
      projectId: $project, itemId: $item, fieldId: $field, value: {singleSelectOptionId: $option}
    }) { projectV2Item { id } }
  }`, {project: p.id, item: itemId, field: f.id, option: options[next]});
  if (result.updateProjectV2ItemFieldValue?.projectV2Item?.id !== itemId) throw new Error('Status update not confirmed');
  const confirmed = (await readItem()).node;
  if (confirmed?.id !== itemId || confirmed.project?.id !== p.id || confirmed.content?.id !== issue.node_id ||
      confirmed.isArchived !== false || confirmed.fieldValueByName?.name !== next) {
    throw new Error('Project status readback failed');
  }
  return {desired, changed: true};
}

function jsonRequest(path, token, payload) {
  return globalThis.fetch(api + path, {
    headers: {accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'content-type': 'application/json'},
    method: payload ? 'POST' : 'GET', body: payload && JSON.stringify(payload), redirect: 'error',
    signal: globalThis.AbortSignal.timeout(15000),
  });
}

async function main() {
  const env = process.env;
  const payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const read = async (path, allowAbsent = false) => {
    if (!env.REPO_READ_TOKEN) throw new Error('Missing repository read credential');
    const response = await jsonRequest(`/repos/${repo}${path}`, env.REPO_READ_TOKEN);
    if (allowAbsent && response.status === 404) return null;
    if (!response.ok || /rel="next"/.test(response.headers.get('link') ?? '')) throw new Error('Repository read incomplete');
    return response.json();
  };
  let routedBranch;
  const n = await routeEvent(env.GITHUB_EVENT_NAME, payload, env.GITHUB_REF === 'refs/heads/main', read,
    branch => { routedBranch = branch; });
  if (n && env.GITHUB_EVENT_NAME === 'workflow_run') routedBranch = payload.workflow_run.head_branch;
  if (process.argv[2] === 'classify') {
    appendFileSync(env.GITHUB_OUTPUT, `issue=${n ?? ''}\n`);
    return;
  }
  if (!n || String(n) !== env.BOARD_ISSUE) throw new Error('Validated issue not confirmed');
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  if (!env.PROJECT_BOARD_TOKEN) {
    const summary = 'Project board: not applied (PROJECT_BOARD_TOKEN is not configured).';
    process.stdout.write(`::warning::${summary}\n`);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`);
    if (manual) throw new Error('Project board manual verification requires credentials');
    return;
  }
  const graphql = async (query, variables) => {
    const response = await jsonRequest('/graphql', env.PROJECT_BOARD_TOKEN, {query, variables});
    if (!response.ok) throw new Error('Project API request failed');
    const decoded = await response.json();
    if (decoded.errors?.length || !decoded.data) throw new Error('Project API access or configuration failed');
    return decoded.data;
  };
  const dryRun = manual && String(payload.inputs?.dry_run) !== 'false';
  const createdBranch = env.GITHUB_EVENT_NAME === 'create' ? payload.ref : undefined;
  const openedIssue = env.GITHUB_EVENT_NAME === 'issues' && payload.action === 'opened';
  const result = await synchronize({n, read, graphql, dryRun, createdBranch, openedIssue, routedBranch, manual});
  process.stdout.write(`#${n}: ${result.desired} (${dryRun ? 'dry run' : result.changed ? 'updated' : 'unchanged'})\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    if (['Manual branch must match the selected issue', 'Manual branch does not exist'].includes(error?.message)) {
      process.stderr.write(error.message + '\n');
      process.exitCode = 1;
      return;
    }
    process.stderr.write('Project board sync stopped; check target, workflow inputs, credentials and Status options.\n');
    process.exitCode = 1;
  });
}
