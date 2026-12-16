# AWS初回設定：GitHubとの疎通確認だけ（F07）

この手順ではゲーム、予算、配信、CDKのフル権限は設定しません。既存AWS資産には変更を加えません。
常時稼働のECS、常駐BFF、NAT Gateway、Lambdaのプロビジョンド同時実行は導入しません。

## 1. 本人が確認するだけ（いま実施可）
1. 自分のAWSコンソールにMFA付きの開発用ユーザーでログインする。ルートアクセスキーや長期キーは不要。
2. 「IAM」→「IDプロバイダー」で、`token.actions.githubusercontent.com` が**ある／ない／閲覧不可**のどれか確認する。ある場合は Audience に `sts.amazonaws.com` があるか確認する。編集はしない。
3. 「CloudFormation」→リージョンを「東京」→「スタック」で、`CDKToolkit` が**ある／ない／閲覧不可**のどれか確認する。変更はしない。
4. 結果だけ知らせる。アカウント番号、IAM ARN、アクセスキー、MFAコード、アカウント情報を含むスクリーンショットは不要。

## 2. 差分レビュー（こちらが結果を受けて案内するまで実施しない）
- プロバイダーあり・対象Audienceあり：`oidc-smoke-role.json` のみ。東京のCloudFormationで新規スタックの変更セットを作ると、`Add AWS::IAM::Role` の1件になる想定。CAPABILITY_IAMを確認する。**変更セットを作るだけで、実行しない**。作成だけでもレビュー状態のスタックが表示され得る。
- プロバイダーなし：`oidc-provider-if-absent.json` は別スタックのレビュー候補。変更セットは `Add AWS::IAM::OIDCProvider` の1件を期待。既存プロバイダーを見つけた場合はこのテンプレートを使わない。Audienceが不一致なら既存設定を上書きせず中断。
- スモークロールに権限ポリシーは一切付けない。承認後の検証は、対象リポジトリの `main` から60分以下の短期セッションを取得し、`sts:GetCallerIdentity` が成功することだけ。同じリポジトリのPR・タグ・別ブランチには発行しない。
- 次の段階のCDKデプロイロール、予算停止・復旧、本番公開はこの承認に含まない。別途レビューする。

参考: [GitHub OIDC](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) / [CloudFormation変更セット](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-changesets.html)
