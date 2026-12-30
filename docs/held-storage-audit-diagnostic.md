# 初回ストレージ変更候補の監査診断

正規リポジトリの main から、所有者が **Diagnose first held storage audit (read only)** を起動する。対象はワークフローに固定した最初のプレビューのみ。有効期限付きの既存ロールで、CloudTrail と対象変更セットだけを読む。

- `HISTORICAL_GITHUB_READ_FAILED`：プレビュー実行情報を取得できなかった。
- `HISTORICAL_PROVENANCE`：取得したプレビュー実行情報が期待値と一致しなかった。
- `HISTORICAL_CLOUDTRAIL_READ_FAILED`／`HISTORICAL_CLOUDFORMATION_READ_FAILED`：記載されたサービスの読み取りが不成立。権限拒否とは断定しない。
- `HISTORICAL_AUDIT_RECORD_MALFORMED`：記録のJSON、項目の形式または時刻の形式を検証できなかった。
- `HISTORICAL_AUDIT_EVENT_MISMATCH`／`HISTORICAL_AUDIT_RESPONSE_MISMATCH`：それぞれイベントの出所・実行者・時刻、応答の条件に不一致。具体値は非出力。適用側の停止コードは従来どおり。
- `HISTORICAL_AUDIT_REQUEST_<項目>_MISMATCH`：最初に不一致となった項目だけを固定ラベルで表示。項目は `STACK`（対象）、`NAME`（変更セット名）、`FAILURE_MODE`（失敗時の動作）、`FLAGS`（ネスト・取り込み）、`EXTRA_OPTIONS`（追加指定）のいずれか。未確認の項目は合格とみなさない。旧診断コードの `HISTORICAL_AUDIT_REQUEST_MISMATCH` だけでは具体項目を特定できない。
- `HISTORICAL_AUDIT_TYPE_NON_CREATE`／`HISTORICAL_AUDIT_TYPE_CONFLICT`／`HISTORICAL_AUDIT_TYPE_INVALID`：種別が明示の非CREATE、表記間で矛盾、形式不正のいずれか。
- `HISTORICAL_CHANGESET_INVALID`：変更セットの照会結果が検証できなかった。
- `HISTORICAL_AUDIT_ONE_VERIFIED`：固定した候補の証跡を照合できた。AWS への適用や本番配信を意味しない。

未検出・複数件・ページ分割や応答不完全の場合も適用には進まない。この診断は適用や再試行を許可しない。ログに例外本文、認証情報、識別子を出さない。

ローカル確認：`python3 -B infra/preflight/test_historical_held_storage_audit.py`

## 再調査で確認できる範囲

- 種別が欠落、または別表記にのみ CREATE があれば、同じ監査参照が完全かつ一意の場合だけ、紐づいた候補の変更一覧を読み取る。5件の追加のみ・未実行・安全な失敗時設定がそろっても、`HISTORICAL_TYPE_MISSING_HELD_REPORT_ONLY` または `HISTORICAL_TYPE_ALTERNATE_HELD_REPORT_ONLY` を返して終了コード2。種別を補完したり適用を許可したりしない。
- 明示の CREATE 以外、矛盾または形式不正は変更セット照会前に停止。読み取った候補の状態や差分を確認できなければ `HISTORICAL_HELD_REPORT_UNCONFIRMED`。どの場合も記録本文は出力しない。
- 既存の読み取り権限では、スタックの空状態、全変更候補の一覧、原本テンプレートの一致は証明できない。実環境でそれらを別途確認し、古い候補が残る場合は一件ずつ独立に照合するまで適用しない。診断は対象を作成・再適用・削除しない。

### 原本・未実行スタック・変更候補一覧の照合（オフライン）

`historical_held_storage_reconcile.reconcile` は固定の過去実行を再照合し、
同一の完全IDに限って、原本テンプレート、空のスタック、変更候補一覧を照合する。
入力の原本とダイジェストは、正規の当時のコミットから再生成して固定する。
一覧が一部だけ、未知の別候補がある、または候補が既に実行中なら停止する。
別候補を名前だけで無視したり削除したりしない。

この検査はテストからのみ呼び出す。現行のActions/IAMは変更せず、
実運用へ接続する前に対象スタックへの限定的な読取経路を別途確認する。
結果は実行許可でも既存候補の再利用許可でもない。

`python3 -B infra/preflight/test_historical_held_storage_reconcile.py`

### Historical reconciliation run

After the separate read-only approval, dispatch **Reconcile historical held storage (read only)** once from the approved repository owner on main. It rebuilds the fixed historical source and checks the recorded template digest before assuming the existing role. A 15-minute session is limited to Tokyo CloudTrail lookup and CloudFormation reads on the held-storage stack; it has no create, execute, update, or delete permission. No candidate parameters are accepted.

Check the Actions run for the emitted status only. A matching original, empty stack and complete inventory produce `HISTORICAL_ORIGINAL_AND_EMPTY_STACK_VERIFIED_NO_APPLY`. Access failure, partial lists, unexpected candidates or differences mean HOLD; do not delete or apply anything based on this workflow. This is not fresh apply evidence.

Inventory reconciliation distinguishes incomplete pagination, invalid response, duplicate, missing target, additional candidate and state mismatch with fixed status labels only. The older aggregate `APPLY_OTHER_PREVIEWS` cannot distinguish these cases retrospectively. Do not infer that another candidate is present from the old label. The separate apply checker is unchanged and no extra API calls are made.

### 新旧候補の種別エラーの切り分け

対象を固定した読み取り診断は、初回・保留候補の種別エラーを「未記録」「別表記のみ」「非CREATE」「矛盾」「不正」の固定コードで返す。実値や追加候補の識別子は出力しない。いずれも適用を許可する証拠にはならず、適用側の条件を変更しない。対象外の候補が一覧にある場合も、引き続き別の阻止条件とする。

### 現在の変更候補一覧を4件で照合する

所有者が main の **Diagnose pinned held storage scope (read only)** を起動する場合、
読み取り対象は過去の3件と、以前に照合した固定名の1件に限る。別名を見つけても追跡しない。
固定名は過去実行と一意の監査応答から照会先を決め、一覧上の名前だけでは同一とみなさない。

- `TYPE_MISSING_OBSERVED_ONLY` / `TYPE_ALTERNATE_OBSERVED_ONLY` は、種別を補完せず、原本・追加5件・空のスタックだけを観察できた状態。
- `LEGACY_OBSERVED_ONLY` は固定名候補の照合成功。別名、ID不一致、未照合、利用不可、ページ欠落は一覧の成功とみなさない。
- `INVENTORY_OBSERVED_ONLY` は、対象4件すべてが同一の空のスタックにあり、一覧のID・名前と利用可能状態を照合できたことだけを示す。適用・削除・公開は行わない。

ローカル確認: `python3 -B -m unittest discover -s infra/preflight -p 'test_held_storage_scope*.py'`。
