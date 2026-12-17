# F07a 配信・データ保管の構成案

対象はローカル開発／東京の単一AWS本番。別常設環境は作らない。
S3は非公開、CloudFront OAC経由のみ。DynamoDBは上限付きオンデマンド。
容量、PITR、配信などは課金対象で、テーブル上限は請求金額の上限ではない。
AWS変更はまだ行わず、ここでは Node 24 で `npm ci && npm test && npm run synth` まで。
APIや認証、配信物のアップロード、予算停止、本番の権限は別チケット。
初回適用前に対象アカウントと料金見積もり、変更セットの追加・更新範囲を確認する。
バケット/テーブルの削除・置換や、他リソースが差分に出たら適用しない。

このS3は配信物専用。セーブやログは置かない。旧バージョンを30日保持し、
未完了の分割アップロードは7日で中止する。現行オブジェクトは自動期限切れにしない。
ロールバックは旧バージョンまたは承認済みコミットから再発行する。
初回はキャッシュ無効で検証し、版付きの静的アセットのキャッシュは別途検証する。

## #33 ランキング索引（ローカル合成のみ）

- Node 24。リポジトリ直下に #29 の `ipad-f06-dynamo` がある状態で、このディレクトリの `npm test && npm run synth` を実行する。ネットワークやAWS資格情報は不要。SDK側の生の問い合わせ仕様と合成スキーマをインメモリで照合する。デプロイ処理・IAM変更・TTL変更は含まない。
- 既定の `makeStack(app)` は #30 のスタック名、Data 論理ID、物理名の自動採番、PK/SK、Retain・削除保護・PITRを維持する。初回構築で対象スタックと既存テーブルがないことを確認した場合に限り `makeStack(app, {freshProject:true})` を選ぶと、開発ロール対象の `ipad-game-app-storage` / `ipad-game-data` を使う。この指定は全ライフサイクルで固定する。自動採番済みの物理名を変えない。既存スタックでは Data の更新のみ、Replacement=False、GSI追加1件でなければ中止する。権限不足、既存索引の相違、旧形式データは調査してから進める。
- OWNER項目のみRankPK/RankSKを持つ。ScoreRankingV1はキー以外にdisplayName/publicScoreだけを投影する。主キーも自動投影されるため、公開APIでは必ずアダプターを通し、キーを返さない。新記録は当該項目を更新しDeleteItem不要。実行権限は対象の索引Queryと基底表のGetItem/PutItem/UpdateItemを別途照合する。同点・下位スコアは条件付きで自己ベストに同じ値を設定するため、ConditionCheckItemは不要で権限境界でも拒否される。
- 本番適用後も、DescribeTableで索引ACTIVEとバックフィル完了を確認するまで利用開始しない。空の索引の読み取りはデータ反映の証明にならない。合成データで初回・更新・同点・重複再送を確認し、期限付き再取得で変更の反映を調べる。反映遅延中も受領済みスコアを正とする。準備不足では503を返し、Scanしない。以前のアプリへの切り戻しで索引を削除しない。
- 索引上限は読み書き各20リクエスト単位/秒。基底表100とは別枠。索引のスロット・ストレージ・バックフィルも考慮し、索引側のスロットリングが基底表の更新を遅らせる点にも注意。初回は索引への追加、更新は旧索引の除去と新索引の追加が課金対象。上限は請求額の保証ではない。期限判定はアプリ側で行い、purgeAtSecのTTL削除は未設定。保存量は増加しうるため、保持方針と予算停止を確認するまで本番有効化しない。

### Produce the first Tokyo storage candidate offline

Run `node first-release.mjs <new-directory>` after installing this package's dependencies.
The immutable candidate bundle contains only the canonical CloudFormation template and a detached SHA-256 manifest. It synthesizes exactly `ipad-game-app-storage` in Tokyo, without touching credentials, AWS, live data or an existing stack. CloudFront is disabled
(`Enabled: false`), the bucket stays private, and no public release URL or API route is emitted.
The distribution hostname is inventory only, not a playable endpoint. Re-enabling it is a separate,
reviewed change after the real budget stop and release checks pass. It checks the tagged S3/CloudFront/DynamoDB set, private origin, retention and existing throughput limits; it is not a general CloudFormation policy validator.

Before any protected application, independently pin the commit and SHA-256, verify the account/empty namespace or hold, confirm cost scope and stopping conditions, and compare to the exact read-only change-set review in `../preflight/FIRST_RELEASE_EVIDENCE.md`. A matching hash proves file equality, not author approval, provider state or launch readiness. The existing Sydney IAM stack is unrelated to this Tokyo storage candidate.
