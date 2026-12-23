# #560 東京ストレージの停止差分だけを確認する

- IaCの正本: [ストレージの合成](../storage/first-release.mjs)。既存 [配備判定票](FIRST_RELEASE_EVIDENCE.md) と [初期設定全体](../../docs/AWS_INITIAL_SETUP.md) の実適用条件は変更しない。
- 作業手順: Node 24で `cd infra/storage && npm ci && npm test && node first-release.mjs /new/local/directory`。リポジトリ直下から `python3 -B infra/preflight/test_stopped_storage_preview.py`。秘密とAWS権限が必要ない検査。
- 運用: CI合格済みのmainから、所有者が [東京ストレージのプレビュー](../../.github/workflows/aws-stopped-storage-preview.yml) を手動実行。既存の東京スタック・S3名・テーブル名が不明または競合するなら停止する。空きの確認は後の実適用を承認しない。
- 完了条件: 元テンプレートが一致、追加が5リソースのみ、S3非公開・CloudFront停止、`HELD_STORAGE_PREVIEW_VERIFIED_FIVE_ADD_ZERO_DEPLOYED`。実リソース作成/更新/削除・実データ・予算・公開はこの作業の対象外。
- 不合格時: 古いプレビューを実行したり削除したりしない。対象と状態を読み戻し、必要なら別Issueで対処する。予算の通知・停止・復旧と実適用は別の変更と確認。

### #564 AWS CLI不在判定の確認

同じPython検査で従来・新しいエラー形式、操作違い、アクセス拒否、通信エラーをテストする。旧runの結果は未確定のまま記録する。最新mainから一度だけプレビューをやり直し、条件不明なら実行しない。生のAWSエラーは公開ログに残さない。

### Two inconclusive table checks (#583)

Use the owner-only main-branch `Diagnose Tokyo storage table (read only)` workflow
to compare the preview and inventory CLI invocations. Its session allows only
DescribeTable on the named table; STS checks the session's identity. It does not
create a change set, read items or print raw errors. A workflow success just
means the diagnostic ran. `ABSENCE_DIAGNOSTIC` is an observation, not permission
to deploy. Compare both result lines before changing the preview's hold logic.

The first live diagnostic (#583) returned code 254 with an unclassified default
error for both modes. #586 pins [the documented CLI JSON error format](https://docs.aws.amazon.com/cli/latest/userguide/cli-usage-error-format.html)
to classify the service Code without outputting the Message. This is still not
an apply gate or permission to provision.

The live structured diagnostic (#586, run 51364478445) confirmed absence in
both input modes. In #588, the preview checks only the scoped DynamoDB
DescribeTable via that structured classifier. S3 and CloudFormation gates
are unchanged; an ambiguous result anywhere still holds. A preview is not an
execution or permission to enable a distribution.

After #588, #560 passed the table check and stopped at HeadBucket. #590 adds
one metadata-only HeadBucket request with the expected owner to the existing
diagnostic; it does not change the preview gate. A 403, 400, or unclassified
result is not evidence of absence. A HeadBucket result cannot prove global
bucket-name availability. Do not publish the name or AWS CLI error message.

For #592, the observed S3 404 is only a precursor to an account-owned bucket
inventory. The owner/main preview role session temporarily allows the
account-level read `s3:ListAllMyBuckets` through Tokyo; the CLI always sends
the complete project name as the API Prefix and bounds paginated results.
Any returned name, partial page, ambiguity, or denial halts the workflow.
Even both reads do not guarantee global S3 name availability. This does not
add permission to execute a change set or provision a bucket.

### #594: read-only correlation before initial application

Run the owner-only main `Audit held storage preview (read only)` once. It
expects preview GitHub run 51367931592 attempt 1, fixed source ref and
candidate SHA-256. CloudTrail lookup spans 15:24:09–15:24:34 UTC on Dec 23,
2026 (the observed preview step plus a few seconds). It binds the complete
CloudFormation IDs to a single matching successful token, then compares
the deployed service's Original view against local IaC and verifies the
review shell is empty and unapplied. The workflow has no AWS write permission
and emits only a fixed result. Unknown/duplicate evidence must hold; do not
create another preview or reuse the old approved bootstrap for IAM resources.
This audit is not an apply authorization, a cost review, or an approval to
publish. Track those separately in #566 and #529.

### #596: recurring cost-path inventory for the held phase

Owner-only main workflow `Read held storage recording cost scope` reports
fixed classifications for paid Config recorder inventory, account-visible
CloudTrail trails (including shadow trails), existing trail log destinations,
and Event Data Stores in Tokyo and the global control-plane region. It does
not query Cost Explorer, fetch logs, scan events, or change AWS.
A present recorder, trail, or store is only a possible charge path, not proof
it is active or bills these five resources. Missing/denied/partial output
holds. Successful empty inventory covers these types and regions only, and
does not attest costs, unrestricted operation, or a hard monthly ceiling.
Record the held-period estimate and residual cost conditions privately before
#566; keep #565/#567/#568 checks separate for production use.
