# #228 activation boundary

1. Proposed: a `workflow_run` completion launches the trusted-main reader
   with only Actions/contents/pull-requests read. It validates the exact Verify
   run and attempt, binding job receipt, current base/head and allowed change.
   PR diffs, file bodies, and artifacts are never downloaded. Only PR/ref metadata,
   full Git trees (paths, modes and blob IDs), the trusted base Verify blob, and
   one bounded log from the exact binding job are read. A head tree that differs
   from its tested merge tree is held; sync the branch and retest.
   This stage cannot modify GitHub, configure authorization, or deploy.
2. Not implemented: a separately reviewed short-lived, narrowly scoped write
   operation would serialize approved candidates, recheck live main/PR and squash
   only the matching expected head, then read back the new main revision.
3. Not implemented: deliberately dispatch the existing/approved main verification
   entry with `workflow_dispatch` (or a separately reviewed read/write transport
   once supported), bind the dispatched run and result to the new main SHA, and
   record success/failure. A merge authenticated by the built-in `GITHUB_TOKEN`
   must not be assumed to produce a downstream push-triggered CI run. Ensure the
   main verification trigger supports the exact trusted dispatch before enabling
   any write phase. Fail closed if the post-merge verification cannot be proved.
   This does not change or activate deployment after merging.
