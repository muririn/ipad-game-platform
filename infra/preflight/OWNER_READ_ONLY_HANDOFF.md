# #35 所有者による非公開のAWS読取手順（未実行）

HOLD。既に許可された短期の読み取りプロファイルを所有者自身の端末で使う場合だけの手順。GitHubのdeveloper/smoke、root、長期キーは使わない。開発者ロールの権限や存続を変更しない。プロフィール設定とAWS公式通信先を事前確認し、CLI history・debug・録画・セッショントレースを無効にする。GitHubや同期フォルダでは実行しない。

~~~bash
set +x
umask 077
read -r -p '既存AWS読み取りプロファイル名: ' p
[ -n "$p" ] || exit 1
d=$(mktemp -d "${TMPDIR:-/tmp}/ipad-readonly.XXXXXXXX") || exit 1
a() { AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true \
  aws --profile "$p" --region ap-northeast-1 --no-cli-pager --no-cli-auto-prompt --output json "$@"; }
a sts get-caller-identity --query '{Account:Account,Arn:Arn}' >"$d/identity.json" 2>"$d/identity.err" || exit 1
~~~

この出力を所有者が保持するアカウントと読み取りロールに非公開で照合。一致しなければ以下へ進まない。STSは身元のみで、以降の実効権限を示さない。

~~~bash
for s in ipad-game-app-storage ipad-game-app-runtime ipad-game-app-observability IpadGameStorage; do
  if a cloudformation describe-stacks --stack-name "$s" \
      --query 'Stacks[0].{StackName:StackName,StackId:StackId,StackStatus:StackStatus,RoleARN:RoleARN}' \
      >"$d/$s.stack.json" 2>"$d/$s.stack.err"; then
    a cloudformation list-stack-resources --stack-name "$s" \
      --query 'StackResourceSummaries[].{LogicalResourceId:LogicalResourceId,ResourceType:ResourceType,PhysicalResourceId:PhysicalResourceId,ResourceStatus:ResourceStatus}' \
      >"$d/$s.resources.json" 2>"$d/$s.resources.err" || printf '%s\n' HOLD_RESOURCE_INVENTORY
  else
    printf '%s\n' HOLD_STACK_LOOKUP
  fi
done
~~~

標準の自動ページングを維持し、出力は私的な一時ファイルのみ。取得エラーは、正しいアカウント/リージョンでの明確な CloudFormation の「そのスタック名が存在しない」以外はHOLD。旧スタック、保護されていない実行ロール、または不明な REVIEW_IN_PROGRESS は既存資産なしと扱わない。

以降は既存の所有者資料または上の一覧に載る **正確な名前／IDのみ**。事前に権限のある読み取りだけ実施し、サービス全件検索に拡張しない。CLIの --query は受信後の表示制限であって最小権限ではない。

| 確認 | 読み取り | 未確認時の扱い |
| --- | --- | --- |
| データ・静的配信 | DynamoDB DescribeTable（ipad-game-data）/DescribeContinuousBackups。既知バケットについて所有者を指定してS3 HeadBucket/GetPublicAccessBlock/GetBucketVersioning。 | S3 403/404は所有/利用可否の証明にならない。自動採番旧表・管理外資産は所有者台帳で裏付けられなければHOLD。データ項目やオブジェクトを取得しない。 |
| 配信・認証・Lambda | CloudFront GetDistributionConfig/GetOriginAccessControl、API Gateway v2 GetApi/GetRoutes/GetAuthorizers、Cognito DescribeUserPool、Lambda GetAlias/GetFunctionConcurrency。 | ID不明のCloudFront/OAC、APIやCognito等は限定スコープでは網羅できない。Lambda環境変数を返すGetFunctionConfiguration、Cognitoクライアント秘密を返し得るDescribeUserPoolClientは使わない。 |
| IAM | 既知の役割だけ GetRole、ListRolePolicies/GetRolePolicy、ListAttachedRolePolicies、実際に紐づく GetPolicy/GetPolicyVersion。 | 実際の信頼・境界を照合しても、未確認のセッション制約、SCP、資源ポリシー、PassRole、間接実行権限を含めて判定できなければHOLD。権限を与えて試すことはしない。 |
| 予算 | 既存の固定名だけ Budgets DescribeBudget/DescribeBudgetAction/DescribeNotificationsForBudget。 | 現行の開発ロールが取得できない場合は所有者資料のみ。設定が見えても通知到達・本番停止の証明ではない。 |

## 既存の1変更セットだけを読む

対象がまだなければ終了（HOLD）。別工程で明示承認済み、かつ作成済みの1件だけ、固定されたスタックIDとChangeSetIdを使い DescribeChangeSet を全ページ取得。テンプレートの非機密性を作成元で確認後に限り、この同一セットの GetTemplate を採取し、承認済みハッシュと比較する。サービスロールを指定していないことは作成元記録で確認し、DescribeChangeSetの省略だけを証拠にしない。初回は一覧で固定したストレージの Add、既存は同じDataへの既定GSI追加（Replacement=False）のみ。Import・削除・置換・保持短縮・IAM/予算変更・別ID／古い差分はHOLD。読み取り成功は実行承認ではなく、所有者が同一の1件を承認するための証拠に限る。

## 中断後に同じ確認をやり直さない

既存の非公開レビュー資料に、**承認範囲／証跡の採取時刻（UTC）と参照／対象コミットとテンプレートのハッシュ／各項目の判定・未確認理由／次に必要な1確認**を残す。変更セットが既に承認されている場合は同一IDとの対応も記録する。保護資料以外に原本、ID、ARN、資格情報を記録しない。

再開時は範囲・対象・有効性が変わっていない証跡を準備判断にだけ再利用し、変わった項目だけを更新する。既存の有効な読取承認を取り直す必要はないが、新規範囲や別の変更セットの承認には転用できない。実行直前の照合（同一変更セット・対象の現状・予算停止と配信主体の分離）は省略しない。現在の許可範囲で読めない、または証跡の有効性が不明なら、その項目だけを理由付きで HOLD として残す。

共有可: 「身元一致/未確認、固定スタック一致/衝突/未確認、権限根拠あり/未確認、予算停止根拠あり/未確認、変更セット未準備/照合済、判定HOLD/所有者審査待ち」。実ID・ARN・URL・CLIログ・ファイルは公開・共有しない。私的な一時ファイルは端末の運用に従って扱う。
