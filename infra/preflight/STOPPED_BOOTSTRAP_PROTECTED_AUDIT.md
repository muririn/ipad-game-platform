# 失敗したAWS初期設定の監査手順（読み取りのみ）

対象は #535 / #491。前段の [失敗監査](STOPPED_BOOTSTRAP_FAILURE_AUDIT.md) と異なり、ここでは保護された監査記録の照合手順を定義する。実行記録の追加取得は未実施。再適用は保留。

## 既存経路で読めるもの

- `aws-apply-reviewed-stopped-bootstrap.yml` の診断は、`audit_binding` が CloudTrail の変更セット作成記録と承認済み候補を結び付ける。IAMの拒否イベントを確認する手順ではない。
- 同ワークフローの読み戻しは CloudFormation の対象スタック、対象ロールとポリシーについて固定分類を返す。作成時とロールバック時の拒否を区別できるが、拒否を決めた権限の層までは立証しない。
- 既存の開発ロール照会や東京アプリ一覧も代用不可。今回はこれらのワークフローを起動せず、現行ソースの確認だけを行った。

## 承認済みの読み取り経路が確認できた場合

1. 既存の監査閲覧セッションを保護された場所で使う。対象アカウントと許可されたリージョンを先に照合し、失敗した適用と独立読み戻し記録から、作成とロールバックの短いUTC時間帯を別々に取る。対象外のアカウントを検索しない。IAMなどグローバルサービスのイベントの表示先は [CloudTrailのリージョン説明](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html) に従い、CloudFormationスタックのリージョンだけで不在と断定しない。
2. [CloudTrail LookupEvents](https://docs.aws.amazon.com/awscloudtrail/latest/APIReference/API_LookupEvents.html) を使い、対象時間帯で `GetRole` と `DeleteRolePolicy` を操作ごとに分ける。保護された記録内で IAM のイベントであること、拒否結果、対象ロール・対象インラインポリシー（該当時）、アカウント、主体と前後のCloudFormation記録を照合する。時刻や操作名だけで採用しない。別主体・別対象を除外し、既知のロールごとの結果を独立に扱う。
3. [AWSのアクセス拒否メッセージの説明](https://docs.aws.amazon.com/IAM/latest/UserGuide/troubleshoot_access-denied.html) に照らし、原因の層が明示され、対象・主体と照合できたものだけを記録。同じAPIで複数の拒否条件が成立している可能性は残る。公開先には段階、操作、固定分類のみを記載し、イベント原文、識別子、認証情報、内部の監査先は残さない。
4. 結果を `NO_RECORD`（対象窓の照合完了だが不在）、`AMBIGUOUS`（複数一致・証拠不足）、`READ_DENIED`（読取拒否）、`DENIAL_LAYER_UNPROVEN`（操作の拒否のみ確認）、`DENIAL_LAYER_EVIDENCED`（対象・主体と拒否の層を裏付け）に区別する。照会が途中で止まれば `NO_RECORD` にせず未確認とする。

## 判定

未確認・拒否・曖昧は再適用せず保留。層が判明しても自動適用しない。権限拡張なしの修正候補と停止・読み戻しの独立検証、新候補の承認が別途必要。旧実行、片付け、公開、AWS権限、費用設定は変更しない。
