# 空席の券：3D駅の任意入口 (#192)

This directory is **portable source for a quarantined preview**, not a deployment artifact. The repository's older sibling story RPG HTML is not the authorized 2D Sites v46 source. This package does not replace that file, start the server, or publish a Site. An authorized holder must separately supply the exact v46 HTML whose SHA-256 is pinned in compose.py. Never check that input or generated HTML into Git: they contain the existing embedded character artwork.

## Reproduction

From this directory, with Python 3.10+:

    python -m unittest discover -p 'test_*.py'
    python compose.py --v46 /authorized/export-v46.html --out /scratch/station-preview-local.html

The composer verifies the input, intermediate standalone and recovery content and final byte SHA-256. It refuses modified input and pre-existing output. The output is the exact tested candidate identified by the `OVERLAY` digest in `compose.py`, or no file is written. It is not an AWS build input. To see legitimate output only use managed authorized preview/testing hand-off. The source includes only the three generated, pinned Yui portrait assets listed below; no save tokens, environment secrets, original 2D artwork, or networking dependencies.

Optional exact browser check, with local Playwright and Chromium already installed:

    python smoke.py --v46 /authorized/export-v46.html --variant all

Use --chromium to point to an existing local Chromium executable. The smoke never loads a published site. It serves pinned in-memory bytes beneath a private test origin, authors a synthetic non-personal new save on the actual old code, then tests normal rendering and missing renderer / dialog capability (includes throw after partially opening). Chrome emulated dimensions are not iPad Safari or ChatGPT WebView qualification. If the old artifact is unavailable, package tests check source boundaries only; do not substitute the older tracked HTML.

## Recovery and isolation contract

The old 2D script and its start/continue/save routes are untouched. The new optional 3D entry starts lazily in a ShadowRoot; no iframe/srcdoc, CDN, WebGL requirement, credentials, Storage API, or cross-origin requests. ShadowRoot keeps presentation separate, not origin/security context. The three newly generated shoulder-up portraits are verified before the optional station output is assembled. No original 2D portrait is included in the station source. Existing CSP non-inline directives are unchanged and each fixed inline asset is newly hashed. Controls include a left-hand joystick, selectable interaction on the right, dialogue and a preview-only inventory.

The host keeps its own return control, aborts after a four-second missing readiness, and permits only a human-triggered retry. The second nonempty image-frame ack ends loading. Missing, throwing, or partial-opening dialog activation instead returns keyboard focus to a live status in the existing 2D title without initializing 3D. Generation tokens invalidate stale acknowledgements. Existing 2D save bytes remain unchanged while opening/returning. A loaded JavaScript parent is required; the timeout cannot repair a page that never loads or a blocked browser main thread.

No automatic publication. Physical handheld verification and production access are separate from this patch.

### ユイの表情素材

`assets/` に生成済み肩上WebP（通常、喜び、困り）のみを置く。ビルダーが画像ごとのSHA-256を固定し、欠落・差し替えで成果物作成を停止する。素材の埋め込みは組み立て時のみ。現行の組み立て済みHTML、ユーザーのセーブ情報、元の画像シートはコミットしない。表情は台詞に対応し、Playwrightのタッチ試験と物理iPad受入は別として記録する。

At rest within conversation range, a side-on framing keeps both characters visible. Walking resumes the default camera without changing positions, collision, dialogue or saves. The cut still needs human handheld comfort testing.
