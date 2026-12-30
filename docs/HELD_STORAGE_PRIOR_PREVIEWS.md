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
