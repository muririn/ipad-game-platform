# Offline Lambda package

Use Node.js 24 with dependencies installed from the root lockfile. The packager itself does not install anything, invoke the Lambda, or contact a service. Prepare dependency caches beforehand if the build machine must be entirely offline.

```sh
# new output directory; choose a location outside the checkout
npm run package:lambda -- /tmp/ipad-lambda-build
unzip -t /tmp/ipad-lambda-build/lambda.zip
```

The Lambda ZIP has exactly two members at its root: `index.mjs` and `THIRD-PARTY-NOTICES.txt`. Configure the handler as `index.handler`; the intended runtime is `nodejs24.x`. The AWS SDK is bundled from the lockfile (it does not rely on the SDK supplied by Lambda). There are no runtime npm installs, code downloads, build-time secret substitutions, source maps, dev servers, fixtures or tests. The separate `manifest.json` is not uploaded as executable code: it records the output checksums, source graph, pinned dependency versions and lockfile hash. Do not use a ZIP without its verified manifest. Keep exact Node/toolchain versions to reproduce the bytes.

The build fails closed on unpinned SDK components, unsupported source dependencies, missing legal text, unexpected assets, imports other than Node built-ins, an invalid bundle import, oversize artifacts, or an existing/path-inside-checkout output directory. Revisit the explicit source allowlist when adding a production module. Treeshaking is checked for known in-memory adapters. The bundle retains the official SDK's runtime identity behavior, not developer credentials.

To independently verify the actual archive's entrypoint in a clean temporary directory with no environment variables, extract only `index.mjs` and import it without calling `handler`:

```sh
smoke="$(mktemp -d)"
unzip -p /tmp/ipad-lambda-build/lambda.zip index.mjs > "$smoke/index.mjs"
env -i "$(command -v node)" --permission --allow-fs-read="$smoke/index.mjs" \
  --input-type=module -e 'const {handler} = await import(process.argv[1]); if (typeof handler !== "function") process.exit(1)' \
  "$smoke/index.mjs"
```

An import confirms JavaScript startup and the entrypoint shape on Node 24, not AWS service connectivity, IAM, runtime OS/architecture parity, a successful deployment, or playable iPad behavior. The separate SDK wire tests cover API success and failure branches offline. Provide the environment in the approved deployment mechanism only (see [runtime contract](README.md)); do not insert environment files or the score owner key into the ZIP.
