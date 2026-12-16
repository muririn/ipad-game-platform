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
