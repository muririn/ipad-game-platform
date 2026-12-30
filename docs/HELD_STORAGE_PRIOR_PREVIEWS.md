# Held Tokyo storage: previously prepared change sets

The approved read-only run 51994184664 found two known, unexecuted change
sets in an empty stack. It was a point-in-time observation, not an apply
receipt. A new change set would coexist with them.

At apply preflight, prove each known historical candidate that is present
against its fixed GitHub workflow attempt, its bounded CloudTrail history,
the same stack, and the exact original template. A historical observation
does not replace the independent, explicit CREATE evidence for the fresh
target. Only the current candidate can be executed. The final inventory
must contain exactly the independently proven old candidates and the fresh
target. Additional, missing, duplicated, paginated, nested or non-available
candidates stop before execution. The existing approval, cost, authorization,
same-main, template, five-add, stopped-ingress, and readback requirements
remain in force. Do not delete old candidates or relaunch a prior run to
force a match.

Offline verification:
- `python3 -B -m unittest discover -s infra/preflight -p 'test_held_storage*.py'`
- `python3 -B -m unittest discover -s infra/preflight -p 'test_paired*.py'`
- `python3 -B infra/preflight/test_historical_held_storage_audit.py`

The regression uses injected AWS/GitHub data, not AWS credentials. Before
the fix the scenario with both known old candidates fails with
`APPLY_OTHER_PREVIEWS`; after the fix both are checked and an unknown,
missing or differently identified candidate still fails. A production
preview and apply are separate authorized operations. This does not prove
live authorization or production readiness.

### December 30 withheld preview

Run [52680005861, attempt 1](https://github.com/muririn/ipad-game-platform/actions/runs/52680005861)
is expired and cannot be selected for execution. If its exact change set is
still present during a later approved apply, the CLI must bind the fixed
owner/main attempt and commit to a unique strict CREATE audit event, the
same empty stack, DO_NOTHING and the exact five-add original template.
This recognizes one inventory member only. It does not prove the candidate
still exists, grant deployment authority, extend freshness, or delete
anything. Successful execution of a different fresh candidate can
invalidate older previews on that stack; confirm that effect before applying.
Until actual billing is checked, do not apply or create another preview.

### Scope mismatch diagnostic for the December 30 attempt (#672)

Apply run 52702508034 reported `FRESH_AUDIT_SCOPE` before execution; that
message does not distinguish the failing candidate or field. The offline
`held_storage_scope_diagnostic.diagnose` checks only these published run
attempts: 52700654582/1 (FRESH), 52680005861/1 (WITHHELD), and 51757160783/1
(OLDER). It binds the fixed owner, repository, main SHA and original run window
before looking for the corresponding audit record. Missing, duplicate, failed
reads and mismatches are separate fixed codes. An unlisted fourth candidate
(even the previously reviewed original legacy change set) is outside this
diagnostic, not proof that the stack is unsafe or safe to apply.

Run locally with synthetic adapters:
`python3 -B -m unittest discover -s infra/preflight -p 'test_held_storage_scope*.py'`.
The pure function has no transport or write path. After review, the owner-only
`Diagnose pinned held storage scope (read only)` workflow on `main` can call it
with the existing Tokyo developer role restricted to fixed evidence reads. The
workflow accepts no inputs and will not run on retries, non-main branches, or
non-owner triggers. Display only its candidate and fixed code pairs; do not log
input, identifiers, or raw exceptions. Even OBSERVED_ONLY
does not establish current eligibility, authorize execution, or refresh the
existing 30-minute limit. The apply workflow and gate are unchanged.


### Fixed historical inventory of four

The scope run 52723343279 observed exactly four held candidates with the same
empty review stack and original template. This is not apply authorization or
evidence that they are still present.

At apply, the only executable selector is the separately verified new candidate.
The tool re-observes all four fixed historical entries independently, including
the former attempted/withheld previews and the fixed-name legacy entry. An
omitted type only yields a historical observation; it does not authorize
a write. The old run IDs cannot be selected even with a different attempt.
The final exact five-candidate inventory is rechecked after the current main
and freshness check and before any ExecuteChangeSet call. Any missing, extra,
duplicated, nested, stale, differently named, or mismatched candidate causes HOLD.
A pre-write HOLD does not enter uncertain-write readback or retry. When the fresh change set is executed, CloudFormation [deletes the other change
sets on the stack](https://docs.aws.amazon.com/AWSCloudFormation/latest/APIReference/API_ExecuteChangeSet.html).
This requires authorization; don't issue explicit cleanup or apply old candidates.

Test without AWS: python3 -B -m unittest discover -s infra/preflight -p 'test_held_storage*.py'.

### The later fifth historical candidate

[Preview 52758260722/1](https://github.com/muririn/ipad-game-platform/actions/runs/52758260722)
verified only the original five additions and no deployment. The subsequent
[apply run](https://github.com/muririn/ipad-game-platform/actions/runs/52758522614)
stopped on GitHub receipt verification before obtaining AWS credentials.
This preview is expired and cannot be selected for execution under any
attempt. Its run, attempt, commit and bounded time window are pinned for
historical inventory only. The separate earlier read-only diagnostic still
has its original four-candidate scope.

A future apply must independently verify the original four historical
entries, this fifth entry, and the separately bound fresh candidate.
The final inventory is exactly six entries until execution. The approval
must cover the five resource additions with ingress disabled and automatic
removal of all five other unexecuted change sets on the same empty stack.
Unknown/changed/missing inventory is a HOLD. No explicit deletion or old
candidate execution is allowed. The previous authorization must not be reused.

### Waiting for the fresh audit record

[Preview 52768585769/1](https://github.com/muririn/ipad-game-platform/actions/runs/52768585769)
is historical only: [its apply](https://github.com/muririn/ipad-game-platform/actions/runs/52768854983)
passed GitHub receipt and AWS authentication but did not find its audit event
at the initial lookup. It stopped before resource creation. Future approval
must cover the six historical change-set records and one distinct fresh
candidate. The final inventory must be exactly those seven entries; no
separate cleanup or historical execution is permitted.

Only an absent fresh CloudTrail event is polled, with at most five minutes
of pauses. Every attempted lookup first verifies the same run, unchanged
main and original 30-minute window. Contradictory, malformed, denied,
ambiguous or expired evidence stops immediately. The inventory and write
checks remain after polling, and execution is still at most once.
