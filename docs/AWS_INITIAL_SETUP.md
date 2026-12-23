# AWS本番 v1 初期設定と運用

対象は事前に確認した同一AWSアカウントの東京（ap-northeast-1）。初期構築の必要箇所だけ、既存の開発用管理者ロールをGitHub ActionsのOIDCで短時間使用する。管理者権限そのものは広いので、対象・差分・実行経路を限定する。安定後の通常配備は用途別の専用ロールのみを使い、停止を管理者経路などから迂回できないことを確認してから有効にする。長期AWSキー・アカウント番号・実ARN・生ログはGitHubに入れない。v1では有料WAFを追加しない。

| 段階 | 状態とIaC |
| --- | --- |
| 初期ロールと停止 | 実AWSで確認済み。東京の[停止構成IaC](../infra/bootstrap/release-isolation/release-roles.json)を[プレビュー](https://github.com/muririn/ipad-game-platform/actions/runs/51353241737)し、[1回の適用](https://github.com/muririn/ipad-game-platform/actions/runs/51354749014)でロール2件と停止ポリシー1件を作成、両方の付与を読み戻した。これは支出に応じた停止の実動検証ではない。旧単一ロールの手順とは別。 |
| 予算と非公開ストレージ | [読み取り](https://github.com/muririn/ipad-game-platform/actions/runs/51355331984)で専用原価タグは有効、対象の東京テーブルと専用予算は見つからなかった。[予算IaC](../infra/budget/baseline.json)と[初回ストレージ生成](../infra/storage/first-release.mjs)を使用。S3は非公開、CloudFrontは停止して差分を確認する。既存名、削除・置換、対象外の変更、費用範囲が不明なら止める。通知と停止を分け、予算を厳密な請求上限とはみなさない。 |
| ランタイムと配信 | [ランタイム](../infra/storage/runtime/README.md)、[保護された成果物](../infra/storage/RUNTIME_ARTIFACTS.md)、[Edge第2段階](../infra/storage/EDGE_PHASE2.md)の順。正確なHTTPSホスト・検査済みZIPと消化予定の実行枠を照合。Cognitoのログイン、APIの認可、別アカウントの保存データへの拒否、未認証経路、直接APIアクセスとキャッシュの設定を実環境で確認する。 |
| 予算停止・公開・通常更新 | [初回配備の判定票](../infra/preflight/FIRST_RELEASE_EVIDENCE.md)に従い、停止・復旧・既存データ保護を実証してから公開する。CI合格版のみの通常更新、実際のHTTPS URL、[iPad Safari受入](IPAD_ACCEPTANCE.md)はそれぞれ別の検査。認証が通るだけでは遊べるとはみなさない。 |

### 検査を手で再現する

以下はAWSに対して適用を実行しない。Node 24を使用する。

```sh
python3 -B -m unittest discover -s infra/bootstrap/release-isolation
python3 -B infra/preflight/test_stopped_release_preview.py
python3 -B infra/preflight/test_apply_fresh_stopped.py
python3 -B infra/budget/test_baseline.py
python3 -B -m unittest discover -s infra/observability -p test_make.py
(cd infra/storage && npm ci && npm test && npm run synth)
```

AWSの新しい適用は、正しいアカウント、最新main、固定テンプレート、変更セットの対象と予定操作を照合できた場合だけ行う。過去の失敗・成功済み変更セットを再実行しない。実行結果が不明なときは、先に読み戻してから次を判断する。手順書には検証したコミット、実行へのリンク、結果と未確認項目だけを記録する。
