# F10 local static artifact verifier

This offline unit is intended for `quality/release-artifact/`; it is not a publish command, implementation of release authority, or authenticated release approval. The Vite allowlist is deliberately versioned and narrow for the current eight-file layout. A legitimate move to dynamic chunks, different asset hashing, or another HTML scaffold needs a reviewed update and tests, not a broad glob. It reads from a quiescent isolated build directory, not a hostile concurrently modified filesystem.

```sh
npm ci
npm run build
node quality/release-artifact/artifact.mjs create dist . "$(git rev-parse HEAD)" /tmp/static-pwa.manifest.json
npm run build -- --outDir dist-repeat
node quality/release-artifact/artifact.mjs verify dist-repeat . "$(git rev-parse HEAD)" /tmp/static-pwa.manifest.json
node --test quality/release-artifact/artifact.node-spec.mjs
```

Create requires a new detached manifest filename; verify compares the canonical full inventory (paths, byte lengths, SHA-256, revision) against the independent copy. Public bootstrap assets must also equal the trusted checked-out source. HTML must bind exactly the two built entry assets, retain the React mount and install metadata, and have no stale entry. Source-map assets/directives, dotfiles, unexpected names/paths/content, directory or file symlinks, and hardlinked files are rejected. The input commit string is a label, not a cryptographic assertion that the build came from that revision. In a release, an authenticated CI job on a checked-out immutable commit must bind inputs, public configuration, and both output bytes and this manifest to its provenance. Trust must not come from a publisher regenerating an editable manifest after a change. The manifest is outside the publishable inventory.

The local unauthenticated shell and an authenticated app can **both** pass a byte-integrity check. A matching manifest is not proof of authenticated build configuration, Cognito callback registration, protected API access, or server behavior. The example manifest from main is not permission to publish. Real routing must preserve the deliberate `/auth/callback` SPA fallback and authorization query without rewriting API or asset errors. Check content type, measures against auth callback/query logging/caching, service-worker/HTML revalidation, immutable assets, and release+rollback order independently; upload content-hashed assets and their verified bytes before stable entry points. Retain known-good bytes separately and never infer Safari/Home Screen validation from localhost HTTP.

Local reproduction: main `c490583f8491bd0623eae36c0891aa2257540a1c`, Node 24, Vite 8.4.4, two output directories, all eight hashes identical. Vite preview served the root, both Vite assets, SW, PWA manifest and all three icons (byte comparison); `/auth/callback?code=placeholder&state=placeholder` returned identical SPA HTML. That verifies routing shape locally, not authentication or the real CDN. No live config, secrets, AWS, GitHub writes, dependencies, or CI changes.

認証設定を含む候補のビルドは[本番相当ビルド手順](../../docs/frontend-release-like-build.md)を参照。この検証器は認証設定や実機の動作を検証しない。

## 配信物の更新順と切り戻し（オフライン）

`node --test quality/release-artifact/plan.node-spec.mjs` は、その後のリリースの配置順を検証する。ハッシュ付きアセットから置き、アイコン、マニフェスト、Service Worker、HTMLの順に切り替える。未知の結果はやみくもに再送しない。観測済みの連続した成功だけを読戻し照合し、変更された可変ファイルだけを旧バイトで復元する。削除は行わない。

- S3の [PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html) の条件付き書き込みが比較するのは **現在のETag**。Version IDの記録や読み返しを、同じバイトを再配置した場合も区別できる世代CASとして扱わない。複数ファイルは単一の更新ではない。隔離された書き手・中断後も処理が残らない読戻し・旧新ファイルの混在互換性・保持された旧版の完全なバイトを、実行経路で独立に証明できなければ停止する。契約のfixtureはどれも証明しない。このリポジトリには本番を承認する認証器・実行器を追加していない。
- 不変アセットのキャッシュヘッダーはブラウザー向け。現行CloudFrontの静的キャッシュ無効は変更しない。S3で旧バージョンは30日経つと失われうる。切り戻しは独立に保持・照合した配布物が必要。新旧のアセットは消さない。
- 初回は比較・復旧対象がないため、このプランナーでは扱わない。配信URLを知らせないだけではアクセスを閉じた証拠にならない。初回は [#35の判定票](../../infra/preflight/FIRST_RELEASE_EVIDENCE.md) と保護済みの公開前検証・戻し方を別途用意する。

### 初回・静的配信だけの中断候補

`node first-abort.mjs <現スタックのテンプレートJSON> <独立に固定したSHA-256> <証跡JSON> <新規出力ファイル>` は、東京の初回・単一S3 OACオリジンだけの候補で、CloudFrontの `Enabled` だけを `false` にした別ファイルを作る。既存ファイルを上書きせずAWSを呼ばない。証跡JSONの形式は `{"schemaVersion":1,"stack":"ipad-game-app-storage","region":"ap-northeast-1","firstRelease":true,"runtimeIngressHeld":true}`。これは作業者の記録であり、本番測定・認証・承認ではない。生成物の再開用途への流用禁止。

適用の判断は #35 に従う。事前に短期資格情報下で現テンプレートと実環境を照合し、API/Cognitoの案内前、S3への直接公開なし、APIへの直接アクセスも実際に停止中、配布者が作業を中止済みであることを確認する。変更セットは対象Distributionの更新1件（置換なし）に限る。他資源の差分や未確定の書き込みがあれば停止する。反映完了後にCloudFront設定の無効化を読み戻し、利用者側の既存キャッシュとは別に、新しいクライアントで既知の入口・実ファイルが配信されないことを確認する。「反映中」「不明」では閉鎖済みとしない。資源やオブジェクトは消さない。API接続済み・前版ありにはこの手順を適用しない。

[AWSの配信状態の説明](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesGeneral.html)。
