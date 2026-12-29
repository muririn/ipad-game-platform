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
