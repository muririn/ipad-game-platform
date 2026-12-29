# Offline billing coverage prototype

Two redacted, independently sourced reports must have identical explicit UTC dates
(end exclusive), billing view, USD UnblendedCost, usage-only basis excluding
tax/credits/refunds, and coverage of all regions plus global services. One is
account-wide (unfiltered); the other uses the active dedicated tag
`IpadGameBudgetScope=production`. The generic `Project` tag and other environments
are not accepted. The offline tag-binding test cross-checks the committed budget
IaC filter against the evidence input contract. Calendar dates
are distinct from the observation timestamps, which must meet both age and skew
thresholds. This is an input contract, not evidence these sources exist in production.

Each report must report its own retrieval status, completeness and estimated flag.
Keep one explicitly observed decimal amount per service. Do not replace missing,
unavailable, discounted/net negative, or estimated values with zero. Do not derive
an explicit zero from an omitted grouped result. The classifier emits fixed codes only;
do not include billing view identifiers or account-wide amounts in shared reports.
An unmatched residual may be unrelated account usage; it does not prove untagged
project usage. No outcome verifies alerts, a budget stop, or authorizes changes.

The summary is always labelled unverified-offline-input, even when all seven
services have equal amounts. Input assertions are not authentication. Only
independently authorized acquisition and coverage checks can establish live
evidence; never wire this summary directly to deployment, rollback or spending
control. The summary includes fixed codes and counts, not source amounts,
identifiers, raw records or arbitrary input text.

From the repository root:

```sh
python3 -B -m unittest discover -s infra/budget/billing-evidence -p 'test_*.py'
python3 -B infra/budget/test_baseline.py
```

The first command runs synthetic fixtures only. The second also runs the
existing budget baseline suite and is the suite already run in Verify.
