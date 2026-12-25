# 初回ストレージ変更候補の監査診断

正規リポジトリの main から、所有者が **Diagnose first held storage audit (read only)** を起動する。対象はワークフローに固定した最初のプレビューのみ。有効期限付きの既存ロールで、CloudTrail と対象変更セットだけを読む。

- `HISTORICAL_GITHUB_READ_FAILED`：プレビュー実行情報を取得できなかった。
- `HISTORICAL_PROVENANCE`：取得したプレビュー実行情報が期待値と一致しなかった。
- `HISTORICAL_CLOUDTRAIL_READ_FAILED`／`HISTORICAL_CLOUDFORMATION_READ_FAILED`：記載されたサービスの読み取りが不成立。権限拒否とは断定しない。
- `HISTORICAL_AUDIT_RECORD_INVALID`／`HISTORICAL_CHANGESET_INVALID`：それぞれの応答を検証できなかった。
- `HISTORICAL_AUDIT_ONE_VERIFIED`：固定した候補の証跡を照合できた。AWS への適用や本番配信を意味しない。

未検出・複数件・ページ分割や応答不完全の場合も適用には進まない。この診断は適用や再試行を許可しない。ログに例外本文、認証情報、識別子を出さない。

ローカル確認：`python3 -B infra/preflight/test_historical_held_storage_audit.py`
