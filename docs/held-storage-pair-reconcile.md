# Held storage: compare two fixed historical candidates

Tracking: #644. Live observation is tracked separately in #638.
- Same repository, owner manual dispatch only on main. No caller inputs.
- Use the existing short session plus the existing Tokyo audit scope, not a new IAM role.
- No permissions on PR runs, no AWS call during test, no write permission anywhere.
- Restrict to LookupEvents in Tokyo for the two fixed windows and the known stack's
  DescribeChangeSet, GetTemplate (Original only), DescribeStacks, ListStackResources,
  and ListChangeSets. App adapter constrains every operation and parameter independently
  of the session policy. If existing IAM scope cannot make a read, stop; don't widen it.
- Regenerate original with the locked offline storage build and exact known digest before
  assuming the session. Independently bind both original previews. Observe complete
  inventories before and after original/empty-stack checks. No guess based on names.
- Exit and log one fixed outcome. No identifiers, raw exception, artifact upload, or
  downstream workflow. An observed pair is not approval to apply or delete either one.
- Missing and unknown do not imply disposable. Requires hosted checks and separately
  authorized single manual run before recording an AWS observation.

## How to verify
Run the paired and inventory tests from the repository root:
```
python3 -B -m unittest discover -s infra/preflight -p 'test_paired_*.py'
python3 -B infra/preflight/test_inventory_model.py
```
Run normal Verify for the same change. No test needs credentials. With explicit
approval for a separate live read, use only the owner-only main-branch manual
diagnostic. Record its run link and one result string in #638. A HOLD requires
review; do not retry automatically or infer that either candidate is safe to remove.
