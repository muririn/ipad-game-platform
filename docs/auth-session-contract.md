# F04 認証コードとPKCEの境界（ローカル検証済み・未デプロイ）

ブラウザのログイン画面、署名検証、認証済みゲームAPI呼び出しの候補。現時点ではローカルの合成テストだけであり、本番の登録・ログイン・再設定・API認可の実証はない。招待制ユーザープールの公開アプリクライアント（クライアントシークレットなし）を想定する。招待、初回パスワード変更、メール確認、パスワード再設定はCognito側の管理画面で検証を別途行う。管理者用の招待権限をブラウザに与えない。

## 接続時の契約

1. 信頼する構成からCognitoドメイン、クライアントID、同一アプリの登録済みコールバック・ログアウトの各HTTPS URLと必要最小限のscopeを渡す。URLパラメータから構成を決めない。認可コード＋S256のみ。登録済みのコールバック経路へPWAのHTMLが届くことを確認する。
2. `createPkceClient` にタブ専用の sessionStorage、URLを同期置換する関数（history.replaceState）、fetch、後述の検証器を渡す。begin() の戻り値へフルページ遷移する。一タブ一保留フローで、有効期間は5分。コールバック画面では通常の初期化・計測より前に一度だけ complete(location.href) を行い、URLからコードとstateを消す。通信は認可コード交換と検証を合わせて最大8秒。同一コードで再試行せず、失敗なら新しいフローを開始する。戻る操作・ページ再表示・フロー消失は再ログインを案内する。
3. `verify` は必須。信頼設定で固定したCognito発行者の署名・鍵・アルゴリズムを、Cognito専用のWeb Crypto RS256検証器で検証する。アクセストークンはtoken_use、client_id、必要なscopeと時刻を、IDトークンはtoken_use、audience、時刻とnonceを確認し、同一の有効なsubであることを検証する。検証したIDトークン由来のnonce、両トークンの早い方の有効期限（Unixミリ秒）を返す。入力nonceのコピー、無検証デコード、JWTの形状、テスト用の検証器だけで認証成功にしない。招待制はCognito側で設定し、ブラウザの署名検証器は招待の可否を決めない。
4. セーブや採点には同一オリジンの認証済みAPIにのみ accessToken() の値をBearerで渡す。期限切れ・明示ログアウト・タブ再作成後は再ログイン。ID、アクセス、更新トークンを永続化しない。API側も署名・発行元・クライアント・用途・権限を検証し、所有者は検証済みsubからだけ決める。401は無限リトライせず、再認証へ。
5. signOut() は進行中の処理・メモリ内トークンを破棄し、登録済みログアウトURLを指すCognitoログアウトURLを返す。呼び出し側で遷移する。発行済みのアクセストークン失効、他端末ログアウト、再ログインの挙動は別に検証する。
6. URL、state、発行されたコード、verifier、トークン、セッション情報、例外本文はログ・監視・公開Issueに送信しない。アプリからは SignInError.code だけで分類する。CloudFront/Service Workerでコールバックと認証応答をキャッシュしない。認証URLのクエリを配信・アクセスログに残さず、Referrer-Policy: no-referrer を設定する。

## 合格の区別

合成fixtureは、ブラウザを模したフロー再作成、リプレイ防止、不正・重複応答、期限・中断、セッション消失を確認する。実Cognitoでの招待・確認・復旧、実署名検証、別ユーザーの拒否、Safariとホーム画面・保存復元、API Gatewayとログの確認は未完了。これらの証拠が揃うまで #4 は閉じない。


## Browser release candidate

This follow-up expects `VITE_GAME_APP_ORIGIN`, `VITE_COGNITO_DOMAIN`,
`VITE_COGNITO_ISSUER`, and `VITE_COGNITO_CLIENT_ID` from the approved IaC's
public outputs (no credentials). In production it will not start the auth
flow unless the HTTPS app origin matches this release exactly and the
provider/issuer have the expected Tokyo Cognito shapes. A build without
these settings renders an unavailable state, never a local/test account.
The callback route `/auth/callback` must return the released app shell and
must not forward, cache or log its OAuth query parameters.

The frontend uses native Web Crypto for RS256 with Cognito's distinct
access/ID signing keys. It only fetches the configured issuer's public
JWKS, never a URL from a token; no bearer, cookie or referrer on that
request. Verify the public JWKS fetch from the deployed origin on Safari
before enabling production login. If the AWS signing-key endpoint's CORS
policy blocks this in browser, provision an exact same-origin JWKS route
that fetches only the configured AWS public signing-key URL and sends no
viewer cookies or Authorization headers; update the client explicitly
after review, rather than weakening validation or serving stale pinned
keys indefinitely. API Gateway and the backend still authorize every
request; the browser proof is not an authority for server-side access or
user invitations.

The access token is memory only, the ID/refresh tokens are not retained,
and the flow record stores only one-shot state/verifier/nonce in the tab
before sign-in. Page exit invalidates the in-memory session, including
BFCache returns. Note the Hosted UI has its own cookie; app logout also
navigates to its top-level logout page. No automatic refresh and no
token revocation call. Gateway JWT expiry is separate from in-browser
logout. Requests carry bearer only on five fixed same-origin API shapes
and never follow a redirect. A 401/403 clears the local session.

Synthetic fixtures exercise real signatures and failure paths without
AWS, test identities, or network. Release gating still needs real
Cognito invitation/verification/password recovery, Safari CORS and
Web Crypto, CloudFront callback/no-store verification, and signed-in
save → clear site data → sign in → restore/ranking using the real API.
