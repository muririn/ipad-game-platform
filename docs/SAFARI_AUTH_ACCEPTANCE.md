# #35 iPad Safari：Cognitoのログイン公開判定

この手順は [iPad受け入れ](./IPAD_ACCEPTANCE.md) と
[CloudFront第2段階](../infra/storage/EDGE_PHASE2.md) の補足。対象はコールバックと
Cognito署名鍵の互換性。構成の合成、Nodeの署名テスト、Safari相当のエミュレーションだけでは実機を合格にしない。

## 実機投入前の条件（1つでも未確認なら HOLD）

- 承認済みの配信版で、ブラウザのHTTPS Origin・Cognito公開クライアント・東京の発行者／Hosted UIが一致。
  登録URLはそのOriginの `/auth/callback` と `/`、認可コード + S256、
  `openid` とゲームAPIのread/writeスコープ。OAuthリソース指定は付けない。
  本番用の公開識別子を確認するのは非公開の作業環境のみ。
- CloudFrontの配信反映済み。正確な `/auth/callback` がクエリをS3に送らず
  アプリHTMLを返す。Callback/APIはキャッシュなし。Callbackはno-referrer。
  配信・オリジン・API・エラー監視のいずれにも認可クエリやAuthorizationの記録を追加しない。
  CSPを配信する場合は、承認済みHosted UIのトークン交換先と固定発行者の
  鍵取得先への接続を妨げないこと。余分な外部オリジンは許可しない。
- 利用者へURLを告知する前に、承認済みの招待専用テストアカウントと
  iPad（Safari、ホーム画面版の両方。合意済み最小OSがあれば追加）で検証する。
  通常のSafariの設定を起点とし、端末時刻は自動・正確、アプリ／Cognitoの
  Cookieを全面拒否していないこと。既存のプライバシー保護を弱めて合格扱いにしない。
  初回パスワード変更付きの招待を用い、実利用者の資格情報を流用しない。

## 実機チェック

| ID | 操作 | 合格条件 |
|---|---|---|
| A1 | 対象URLをSafariで開いて招待ユーザーでログイン。ホーム画面版でも、その起動経路から新しいログインを始める。 | 同じ開始コンテキストに帰り、コールバックがHTMLを返し、ユーザー操作なしに秘密クエリを消してルート `/` へ。認証済みアプリ棚が表示される。Safari→ホーム画面版でのタブ共有を合格条件にしない。 |
| A2 | A1の成功に必要なネットワーク挙動を、必要な場合だけ承認済み実機の非公開調査で確認。 | トークン交換は承認済みHosted UIの `/oauth2/token`、鍵は構成中の東京発行者の `/.well-known/jwks.json` へのCORS GET。鍵取得はリダイレクトなし、200のJSON、Bearer/Cookie/Refererなし。現在のWeb Cryptoが両方の署名を実際に検証し、認証済みアプリ棚に進む。結果には成否、ステータス、測定時間のみを記録。 |
| A3 | フロー未開始の別タブに **架空の** code/stateだけ付けた正確なcallbackを開く。ログイン直後の画面も更新する。 | 架空クエリが消え、失敗表示またはログイン案内。架空コードはトークン交換に使われない。再読込ではメモリセッションが復元されず、再ログインする。実コードを履歴からコピーして確認しない。 |
| A4 | ログアウト、Safari履歴で戻る、別ページから戻る（可能ならBFCache）、既知の短いトークン期限を超えて復帰。 | アプリの認証済み画面や新たな保護API操作を再開せず、必要なら再ログイン。ログアウトはHosted UIを経由する。ブラウザから消えたことだけを、既発行JWTの即時失効の証拠にしない。 |
| A5 | A1直後に認証付き保存の読取・順位表示を行う。次に新しいセッションでCookie／保存済みのWebサイトデータを消し、同じテストアカウントで再ログイン。 | アプリ内にトークンが再出現するのではなく、新しい認証を経てサーバーデータを読める。詳細は IP-06/07。アプリ棚やゲームが見えるだけでは合格にしない。承認済みのゲームと認証付きAPIのどちらかが接続されていなければ A5 は HOLD と記録し、A1〜A4 の結果とは分ける。 |

## 切り分けと証跡

- CallbackがS3エラー／別ページ／リダイレクト：Origin一致、2段階目の配信反映と完全一致パスを確認。
  SPA全体のエラー書き換えで回避しない。Cookieの公開ドメイン間共有を前提にしない。
- Callbackは届くが失敗：同じ起動コンテキスト、タブ内ストレージ、時計、未完了フローの5分制限と
  交換＋検証の合計8秒を順に確認。次は新しくログインし、古いコードを再送しない。
- トークン交換はできるがJWKSがブラウザーで取得不能：CORS、CSP、本文形式とリダイレクトを区別する。
  PCやCLIからJSONを読めるだけではSafari CORSの証拠にならない。AWSの明示的なトークン交換CORS記載を
  異なるホストの鍵取得へ流用しない。CORSが実際に遮断するなら **HOLD**。固定の上流URLだけを参照し
  Cookie/Authorizationを一切転送しない、同一オリジンの公開鍵専用経路を別差分でレビューする。
  署名、発行者、クライアント、nonce、時刻とscopeの検証は外さない。JWT本文やissuer入力から鍵URLを選ばない。
- A1/A2通過後にAPIだけ失敗：既存のAPI／CloudFront切り分けへ。ブラウザーが検証成功したことを
  API認可の代わりにしない。異常時はログインを告知せず、復旧手順のcallback保護を維持する。

非公開記録の最小項目：JST日時、配信コミット、iPad機種・OS、起動経路、A1–A5の
PASS/FAIL/HOLD、失敗した段階・非機密のステータスだけ。公開Issueには集計
（例：「A2 HOLD: Safari実機の鍵取得を再確認」）のみ。HARやブラウザダンプ、画面録画、
認可URL、ヘッダー、JWT／クレーム、Cookie、クエリ、メール、利用者・AWSアカウント・
テナントの識別子は添付・公開しない。

参考: [AWS: Hosted UI/CORS](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html)、
[AWS: Cognito JWTの検証](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html)。
