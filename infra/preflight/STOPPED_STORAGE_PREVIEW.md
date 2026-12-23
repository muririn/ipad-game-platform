# #560 東京ストレージの停止差分だけを確認する

- IaCの正本: [ストレージの合成](../storage/first-release.mjs)。既存 [配備判定票](FIRST_RELEASE_EVIDENCE.md) と [初期設定全体](../../docs/AWS_INITIAL_SETUP.md) の実適用条件は変更しない。
- 作業手順: Node 24で `cd infra/storage && npm ci && npm test && node first-release.mjs /new/local/directory`。リポジトリ直下から `python3 -B infra/preflight/test_stopped_storage_preview.py`。秘密とAWS権限が必要ない検査。
- 運用: CI合格済みのmainから、所有者が [東京ストレージのプレビュー](../../.github/workflows/aws-stopped-storage-preview.yml) を手動実行。既存の東京スタック・S3名・テーブル名が不明または競合するなら停止する。空きの確認は後の実適用を承認しない。
- 完了条件: 元テンプレートが一致、追加が5リソースのみ、S3非公開・CloudFront停止、`HELD_STORAGE_PREVIEW_VERIFIED_FIVE_ADD_ZERO_DEPLOYED`。実リソース作成/更新/削除・実データ・予算・公開はこの作業の対象外。
- 不合格時: 古いプレビューを実行したり削除したりしない。対象と状態を読み戻し、必要なら別Issueで対処する。予算の通知・停止・復旧と実適用は別の変更と確認。

### #564 AWS CLI不在判定の確認

同じPython検査で従来・新しいエラー形式、操作違い、アクセス拒否、通信エラーをテストする。旧runの結果は未確定のまま記録する。最新mainから一度だけプレビューをやり直し、条件不明なら実行しない。生のAWSエラーは公開ログに残さない。
