# 初回ストレージ変更候補の監査診断

正規リポジトリの main から、所有者が **Diagnose first held storage audit (read only)** を起動する。対象はワークフローに固定した最初のプレビューのみ。有効期限付きの既存ロールで、CloudTrail と対象変更セットだけを読む。

- `HISTORICAL_GITHUB_READ_FAILED`：プレビュー実行情報を取得できなかった。
- `HISTORICAL_PROVENANCE`：取得したプレビュー実行情報が期待値と一致しなかった。
- `HISTORICAL_CLOUDTRAIL_READ_FAILED`／`HISTORICAL_CLOUDFORMATION_READ_FAILED`：記載されたサービスの読み取りが不成立。権限拒否とは断定しない。
- `HISTORICAL_AUDIT_RECORD_MALFORMED`：記録のJSON、項目の形式または時刻の形式を検証できなかった。
- `HISTORICAL_AUDIT_EVENT_MISMATCH`／`HISTORICAL_AUDIT_RESPONSE_MISMATCH`：それぞれイベントの出所・実行者・時刻、応答の条件に不一致。具体値は非出力。適用側の停止コードは従来どおり。
- `HISTORICAL_AUDIT_REQUEST_<項目>_MISMATCH`：最初に不一致となった項目だけを固定ラベルで表示。項目は `STACK`（対象）、`NAME`（変更セット名）、`TYPE`（種類）、`FAILURE_MODE`（失敗時の動作）、`FLAGS`（ネスト・取り込み）、`EXTRA_OPTIONS`（追加指定）のいずれか。未確認の項目は合格とみなさない。旧診断コードの `HISTORICAL_AUDIT_REQUEST_MISMATCH` だけでは具体項目を特定できない。
- `HISTORICAL_CHANGESET_INVALID`：変更セットの照会結果が検証できなかった。
- `HISTORICAL_AUDIT_ONE_VERIFIED`：固定した候補の証跡を照合できた。AWS への適用や本番配信を意味しない。

未検出・複数件・ページ分割や応答不完全の場合も適用には進まない。この診断は適用や再試行を許可しない。ログに例外本文、認証情報、識別子を出さない。

ローカル確認：`python3 -B infra/preflight/test_historical_held_storage_audit.py`
