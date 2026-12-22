# ローカル開発の再開キュー

`npm run --silent dev:queue -- dev/continuity-queue.example.json` でサンプルを判定する。復帰時は自動実行側（または担当者）が GitHub の最新状態・ユーザーの明示的な承認・ローカル成果物を照合し、**手動で非公開の作業用 JSON を生成して** このコマンドに渡す。実データ入り JSON はコミットしない。外部API呼出、GitHubへの書込、AWS作業、承認の保存・発行は行わない。サンプルのSHAと操作名は架空。

各レーンは識別子、状態（`local` / `running` / `ci` / `approval` / `failed` / `done`）、完了必須の依存ID、消費済みリトライ回数（0〜3）を持つ。待機中は `expected.action` と `expected.revision` に対象操作と正確なコミットSHAを指定する。読み戻した根拠のみ `evidence` の同じ二項目と `outcome`（CIは `passed`、承認は `approved`）を埋める。別の対象や古いSHAは別件として扱う。狭い操作名は対象操作ごとに一意にする。

- `ready_local` / `ready_local_retry` は先に進められるローカル作業。再試行したら次回入力の回数を増やす。テスト結果は独立レーンには波及させない。
- `review_handoff` は引き継ぎ候補であり、公開・マージ・デプロイを許可する判定ではない。実行側で最新の承認と対象範囲を再確認する。
- `wait_running` は実行側が既に割り当てた作業。再割当せず、完了・失敗の実績に応じて次回入力を更新する。判定コマンド自体はロックを取らない。
- `wait_*` / `hold_*` は該当レーンだけ止める。失敗したCIを通過扱いにしない。3回で人の判断を待つ。親レーンを `done` にできるのは必要な操作が実際に完了した後だけ。
- 依存グラフが壊れている場合（閉路・未知IDなど）は出力せず異常終了する。時計/APIに依存せず同じ入力に同じ結果を返す。

## 復帰時の診断

`npm run --silent dev:queue -- dev/continuity-diagnostics.example.json` は架空の4レーンの診断例。既存JSONの動作はそのまま。診断を使う実行側は、各復帰時の事実を非公開JSONへ更新し、次を渡す。

- `asOf`: 今回の確認時刻（UTCのRFC 3339、秒またはミリ秒まで）。時計の注入で判定を再現できる。
- 各レーンの `observation`: `waitSince`（待ちに入った時刻。待ち・保留では必須）、`lastProgress`（実証結果の `at` と `kind`: `local-check` / `ci-result` / `artifact` / `merge`、不明は `null`）、`recheckAt`（次に根拠を見直す時刻）。
- 診断結果 `diagnostic` の `category`、`due`、`nextCheck` を根拠照会に使う。CI失敗は完全一致する失敗証拠のみ、承認拒否も同様。失敗・明示拒否・対象不一致・リトライ上限は、予定時刻前でも `due: true` で直ちに原因を照合する。単なる待機は予定時刻に従い、完了済みは常に `due: false`。実行中の `progress_check_due` は未確認を表し、失敗・停止を断定しない。待ちが続く場合でも最後の実証時刻を現在時刻で上書きしない。

このコマンドは診断の計算のみ。GitHub・AWS・ユーザーへ送信せず、実行側が非公開の状態・結果を保存して定期的に確認する。前回と同じ状態のままなら再通知しない。承認が本当に必要で回避できない場合だけ、必要な操作と対象を既存の承認手順に従って絞り込む。

## オフライン稼働集計

既に独立に確認済みの観測・作業記録を非公開ファイルにまとめ、
`node dev/continuity-report.mjs input.json new-report.json` で集計する。
入力は `{at,event,events,previous}`。at は秒単位に丸めた Unix 時刻（ミリ秒）、
event は `{type:"tick"}` / `{type:"fetch_failed"}` /
`{type:"fetched",observation:{at,slots:[...]}}`（6枠分の `{slot,at,state}`、slot は 0–5 各1件、at は観測時刻と一致、state は busy/idle）。
重複・欠損・時刻ずれ・不明ラベル・従来の位置順だけの配列は受理するが現在状態は unknown。枠の出所の認証は入力を作る側の責任。
events は既存の稼働記録形式、previous は初回のみ null、以降は直前の
出力の checkpoint。観測できない時間は unknown とし、現在の状態で過去を補完しない。
各回で新しい出力名が必要。同名ファイルは上書きせず異常終了する。
30分と24時間の集計、現在の鮮度、次回チェックポイントを一つのJSONとして保存する。
このコマンドは認証・記録の取得・本番ストア・通知を行わない。
入力も出力もコミットせず、作業者が証拠の出所を独立照合してから使用する。

### Diagnosing a stopped Verify attempt (offline)

Run `node dev/ci-failure.mjs < verified-attempt.json` with a normalized envelope
containing `expected` and `run` (repositoryId, workflowId, runId, attempt, head,
base; run also has status and conclusion), and `jobPage` (runId, attempt, complete,
jobs). Obtain the entire attempt-specific jobs page from the official attempt
endpoint or independently equivalent evidence; attest the candidate head and base
from a trusted receipt. A latest-only jobs response does not establish which
attempt was inspected. The diagnostic does not authenticate the envelope.
It outputs fixed labels and the public run number only; an empty failed job
cannot identify a billing or runner cause. Unknown or contradictory evidence is
held. PASSED is informational and is never a merge authorization.
