# AWS operator と GitHub Actions の役割分離

運用ルール：Admin付き開発者ロールは AWS 側の初期設定（用途別ロールの作成・検証）にだけ使う。
GitHub Actions では開発者ロールを使わない。読み取りや障害復旧も例外にしない。
以前の手動実行履歴を証拠として残すが、停止したワークフローは再実行せず、権限を付け直さない。

1. AWS の正規サインインで、GitHub と独立した短期の Admin CLI セッションを用意する。
   [AWS CLI のサインイン](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html)
   または設定済み IAM Identity Center を使う。チャット、リポジトリ、GitHub Secret に
   長期アクセスキーやセッションの値を置かない。
2. AWS 側で対象アカウント、Adminセッションと現在の信頼ポリシーを読む。
   リポジトリ内の旧開発者ロールの信頼は GitHub OIDC `main` であり、これを AWS CLI の
   ログイン先とみなさない。実環境に GitHub 以外の許可済みの信頼経路があるかは別途確認する。
3. 固定の専用ロール差分だけを適用し、実際の信頼と権限を読み戻す。
   予算プレビュー用 `ipad-game-budget-preview` は既存の `production` にだけ結び、
   変更セット作成と読戻しに限定する。ZIP保存、静的配布、予算適用は別の権限で扱う。
4. 専用ロールの正常系（保護されたmain）と拒否側（別ブランチ、無関係資源、禁止API）を
   確認後、旧Adminロールに残るGitHub信頼をAWS側で整理する。正規の人用Admin経路を
   実証する前に、既存の信頼関係や配信停止設定を削除しない。

## リポジトリ側の停止

旧WFは全ジョブを常にスキップし、`id-token: none` にする。
名前が固定されていない旧Smokeの秘密経由の引受も停止する。
通常CI、カンバン、固定の専用プレビューは維持する。
この変更はAWS側のIAM信頼を編集しない。過去実行や既存セッションの権限を失効させる機能ではない。

### 専用ロールを作成する前の読み戻し

直接のオペレーター端末で `aws login --profile <profile>` または
`aws sso login --profile <profile>` で認証後、対象アカウントと承認されたロール名を指定する。

```sh
python3 -B infra/budget/direct_operator_readback.py <profile> <account-id> <operator-role>
```

このコマンドはAWSへの書き込みを行わない。既存ロールが一致しなければ上書きしない。
`STACK_ABSENT_ROLE_ABSENT` は、両方の不存在を独立して読み取ったことだけを示す。
実行者に初期設定権限があること、差分の適用、予算通知や本番配信は別の確認。
