// Pure decision. The caller must fetch the exact latest current evidence from
// trusted main; this function cannot establish authenticity of its inputs.
const repoName = 'muririn/ipad-game-platform';
const repoId = 1499292716;
const ownerId = 51231871;
const workflowId = 456588732;
const workflowPath = '.github/workflows/verify.yml';
const lowRisk = new Set(['docs/PROJECT_BOARD.md', 'docs/game-design-playtest-guide.md']);
const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const sha256 = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const pos = value => Number.isSafeInteger(value) && value > 0;
const hold = reason => ({ state: 'hold', reason });
const own = repo => repo?.id === repoId && repo.full_name === repoName &&
  repo.private === true && repo.owner?.id === ownerId;

export function decideVerifyCompletion(input) {
  if (!input || typeof input !== 'object') return hold('INPUT_MISSING');
  const { trigger, run, pr, latest, main, jobs, receipt, testedCommit, policy, changeSet } = input;
  if (trigger?.action !== 'completed' || !own(trigger.repository) || !own(run?.repository) ||
    run.head_repository?.id !== repoId || run.workflow_id !== workflowId ||
    run.path !== workflowPath || run.event !== 'pull_request') return hold('WORKFLOW_SCOPE');
  if (!pos(run.id) || !pos(run.run_attempt) || run.status !== 'completed' || run.conclusion !== 'success' ||
    trigger.workflow_run?.id !== run.id || trigger.workflow_run?.run_attempt !== run.run_attempt ||
    latest?.complete !== true || latest.id !== run.id || latest.attempt !== run.run_attempt)
    return hold('RUN_NOT_CURRENT_SUCCESS');
  if (!pos(pr?.number) || pr.state !== 'open' || pr.draft !== false || pr.merged !== false ||
    pr.mergeable !== true || pr.mergeable_state !== 'clean' || pr.user?.id !== ownerId ||
    pr.user.type !== 'User' || pr.author_association !== 'OWNER' ||
    !own(pr.base?.repo) || !own(pr.head?.repo) || pr.base.ref !== 'main' ||
    typeof pr.head.ref !== 'string' || !pr.head.ref || pr.head.ref === 'main') return hold('PR_NOT_ELIGIBLE');
  if (!sha(main) || !sha(pr.head.sha) || !sha(pr.merge_commit_sha) ||
    pr.head.sha === main || pr.base.sha !== main || run.head_sha !== pr.head.sha) return hold('LIVE_HEAD_BASE');
  if (policy?.runnerCommit !== main || policy?.protectedInputsUnchanged !== true ||
    !sha256(policy?.trustedWorkflowDigest) || policy.testedWorkflowDigest !== policy.trustedWorkflowDigest)
    return hold('VERIFY_DEFINITION');
  const files = changeSet?.files;
  if (changeSet?.complete !== true || changeSet.base !== main || changeSet.head !== pr.head.sha ||
    !Array.isArray(files) || files.length < 1 || files.length > lowRisk.size ||
    new Set(files.map(f => f?.path)).size !== files.length ||
    files.some(f => !lowRisk.has(f?.path) || f.status !== 'modified' ||
      f.baseMode !== '100644' || f.headMode !== '100644' || f.previousPath != null))
    return hold('CHANGE_SCOPE');
  if (!receipt || receipt.schema !== 'ipad-game.verify-pr-checkout.v1' ||
    receipt.repoId !== repoId || receipt.pr !== pr.number || receipt.run !== run.id ||
    receipt.attempt !== run.run_attempt || receipt.base !== main || receipt.head !== pr.head.sha ||
    receipt.testedMerge !== pr.merge_commit_sha) return hold('RECEIPT_BINDING');
  const parents = testedCommit?.parents;
  if (testedCommit?.sha !== receipt.testedMerge || receipt.testedMerge === main ||
    receipt.testedMerge === pr.head.sha || !Array.isArray(parents) || parents.length !== 2 ||
    parents[0]?.sha !== main || parents[1]?.sha !== pr.head.sha) return hold('TESTED_MERGE');
  if (!Array.isArray(jobs)) return hold('REQUIRED_JOBS');
  for (const name of ['Local checks', 'Record tested PR merge binding']) {
    const instances = jobs.filter(job => job?.name === name);
    if (instances.length !== 1) return hold('REQUIRED_JOBS');
    const job = instances[0];
    if (job.run_id !== run.id || job.run_attempt !== run.run_attempt ||
      job.head_sha !== pr.head.sha || job.status !== 'completed' || job.conclusion !== 'success')
      return hold('REQUIRED_JOBS');
  }
  return { state: 'dry-run-eligible', pullRequest: pr.number, head: pr.head.sha, base: main, run: run.id, attempt: run.run_attempt };
}
