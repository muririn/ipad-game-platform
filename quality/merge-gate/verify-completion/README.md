# #228 — merge completion dry-run candidate

This new module makes no reads, no writes and grants no authorization. Run its
synthetic tests using `node --test dry-run.test.mjs`. It checks known repository,
owner and Verify workflow identity, trusted completion and attempt, live PR
attributes, exact main/head/merge and independently read git parents, the binding
receipt and exactly one success for each of the two required jobs.

A future adapter must itself run **only from current trusted main**, with read-only
permissions. Fetch directly from the fixed GitHub repository and exact workflow,
all relevant unambiguous pages, and read the receipt from the fixed binding job
and attempt, not PR text or arbitrary artifacts. Parse as bounded strict data.
The adapter must independently compare the exact Verify definition from trusted
base and tested merge, and separately check protected verification helpers (the
workflow, policy, verification scripts and other inputs identified by the trusted
adapter). A PR that changes those inputs needs explicit independent review; it
cannot authorize itself from a green check. The adapter must also confirm no
newer attempt/run/walkback exists and re-read main/PR; partial snapshots are HOLD.
The initial allowlist is only modifications to the two existing ordinary Markdown
files listed in the module. All other files, mode changes, renames, incomplete
changed-file lists and code/infrastructure/auth/CI changes HOLD. Inspect the
exact base/head tree modes without executing anything from the PR. This
candidate itself changes policy code and therefore is never eligible under itself.
No adapter, event registration, credential, permissions or execution is supplied.

Even an eligible dry-run is not a write grant. Future expected-HEAD squash and
after-merge Verify must be reviewed and implemented separately; do not assume
that a write using the built-in token triggers downstream CI.
