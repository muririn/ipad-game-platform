# PWA 3D startup preflight (#11 / #192)
Run on locally supplied, reviewed HTML files with independently pinned SHA-256 and an already installed Chromium/Playwright. No installs, network fetches, service workers, production APIs, publication, or account actions. All navigation is fulfilled from in-memory local HTML in the isolated browser, all other HTTP requests are blocked and recorded, and the approved fixture's existing CSP remains in effect. Each isolated context creates a genuine early 2D save through the baseline UI.

```
python quality/startup-gate/run_preflight.py \
  --baseline /path/to/approved-2d.html --baseline-sha <sha256> \
  --candidate /path/to/approved-candidate.html --candidate-sha <sha256> \
  --chromium /path/to/already-installed-chromium
```

The 21 Chromium checks cover 390 portrait, 820 portrait, 1180 landscape; normal launch/touch/portrait, renderer missing/never-ready/throwing, and dialog missing/throwing/partially opened before throwing. They assert genuine old save bytes and 2D continuation, and relevant local fallback/retry behavior. The evidence contract rejects wrong SHA, failed, incomplete, unexpected, or duplicate results. With a failed runner or input change, the wrapper emits `HOLD` and exits 2. `PASS_LOCAL_PREFLIGHT` is not `publish_authorized`: `physical_safari` is always `pending`. This cannot diagnose a failure before the HTML started, supply iPad Safari or the ChatGPT WKWebView, or replace human/device or AWS acceptance. Do not accept uploaded/fabricated JSONL as evidence; execute the trusted wrapper with read-only fixture inputs.

## Hosted CI boundary
`Verify startup evidence contract` checks the pure evidence parser on relevant changes to pull requests targeting main and main pushes. The same pure tests must also pass unconditionally in the required Verify / Local checks job. Keep the named standalone workflow enabled for now because external consumers and the owner's prior workflow selection cannot be ruled out. Its label deliberately does not claim a browser, actual Safari, or deployment pass. A future hosted browser job must use separately approved, immutable deterministic fixture inputs and a pinned runner/browser; do not fetch live Sites, upload trial saves, or infer physical iPad success. Provider artifact validation and actual device acceptance remain independent gates.
