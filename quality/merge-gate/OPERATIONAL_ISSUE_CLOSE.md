# Closing references for operational issues

When a code PR supports #567 or #605, write `Refs #567` or `Refs #605`.
Use normal `Closes` syntax for the implementation issue itself. For example,
a code change may say `Closes #612. Refs #567.`

Main-targeted PRs run the guard in the existing Verify check, including on
description edits. It checks the description from GitHub's event file as data;
it never runs or prints the input. It conservatively checks keyword/reference
pairs, including in quoted examples. Full GitHub URLs and repository-qualified
references to the same two issues are also checked.

[GitHub's documented closing keywords](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)
also describe other closing paths. This guard does not cover manual closure,
sidebar links or commit messages. Only record operational completion after
separate live verification. No AWS operation occurs in this check.

Before merging, read the latest PR description and check it again, or require
a successful edited run tied to the latest edit. A description edit does not
change the head SHA, so an older green check on the same SHA is not sufficient.
