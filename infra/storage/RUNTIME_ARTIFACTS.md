# 東京: Lambda ZIP バケットを既存のストレージスタックに追加

`npm run synth -- --runtime-artifacts-candidate`（このディレクトリ、Node 24）はローカルで合成する。AWS API は呼ばない。出力は `cdk.runtime-artifacts-candidate.out/IpadGameStorage.template.json`。最初のストレージ作成とは別の更新にする。

実際の変更セットは、名前付きスタック `ipad-game-app-storage` に Bucket とその BucketPolicy だけが **Add** で並ぶ場合に限る。既存の認証 Edge 等があれば上の CLI テンプレートをそのまま使わず、同じ現状オプションに `includeRuntimeArtifacts:true` だけを足す。バケット管理後は以後のあらゆる合成でも同オプションを維持する。認証、既存ポリシーや公開設定を同時に変えない。既に同名の管理外資源がある場合は作成せず確認する。

- 固定名: `ipad-game-lambda-artifacts-<account>-ap-northeast-1`
- TLS必須、全公開ブロック、SSE-S3、バージョン管理、所有者強制。バケットとポリシーは保持。データやログを入れない。古い版は自動削除しない。
- この変更は書込権限を発行しない。ZIPは現物SHA-256とバージョンIDを固定し、配布前に双方を照合する。長期キー、公開アクセス、上書きへの暗黙依存は禁止。
- 本番の更新は #35 の予算と正確な変更セットの確認後のみ。本ファイルは変更の承認でも、AWS上に成果物がある証明でもない。

### 配信を止めたストレージへの追加（#570）

停止構成への追加は、このディレクトリで `npm run synth -- --held-runtime-artifacts-candidate`。
出力は `cdk.held-runtime-artifacts-candidate.out/IpadGameStorage.template.json`。ローカル合成のみ。
従来の `--runtime-artifacts-candidate` は CloudFront を有効にする構成なので、停止状態への追加には使用しない。
停止時の現行テンプレートを読み戻して比較し、既存のリソースと出力が不変で、
ZIP専用バケットとTLSポリシーの追加2件だけの場合に限って次段階へ進む。AWSでの適用は別工程。

停止状態の回帰は `node --test held-runtime-artifacts.node-spec.mjs`（このディレクトリ）で確認する。
バケット所有者の強制、古い版を落とすライフサイクル設定がないこと、TLS拒否が
バケットとその全オブジェクトに限定されることを合成結果で検査する。現物の読戻しは
#566 の適用後に #570 で行う。この検査ではAWS APIを呼ばず、変更を適用しない。

### 配備済みの停止スタックを読む事前検査（#690）

GitHub Actions の **Observe held storage before ZIP bucket (read only)** は、
東京で既存スタック1件の原本・リソース一覧・配信停止・公開拒否・データ保護を
読み取り、合成した候補と比較する。原本は前後で読み直し、変更があれば停止する。
`HELD_ZIP_READ_ONLY_VERIFIED_TWO_ADD_NO_APPLY` は2追加の候補が準備できた
という判断材料で、AWS上の変更セット作成や適用を意味しない。
このワークフローに AWS の変更権限、公開成果物、ZIP投入処理はない。
対象スタック・ロール・操作を選び直す、権限を広げる、または変更を適用する場合は別作業。
