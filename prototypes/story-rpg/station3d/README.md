# 空席の券：3D駅の任意入口 (#192)

This directory is **portable source for a quarantined preview**, not a deployment artifact. The repository's older sibling story RPG HTML is not the authorized 2D Sites v46 source. This package does not replace that file, start the server, or publish a Site. An authorized holder must separately supply the exact v46 HTML whose SHA-256 is pinned in compose.py. Never check that input or generated HTML into Git: they contain the existing embedded character artwork.

## Reproduction

**Use the exact historical source for an archived build.** The current branch
is for development, not the producer of the approved historical overlay. For
the #273 overlay, use Git commit
`1ac08ee635ed05592ba2dd7c4d0c85a7ab1c2dde` in a separate detached worktree
outside the current worktree:

```sh
git worktree add --detach /path/to/archived-station 1ac08ee635ed05592ba2dd7c4d0c85a7ab1c2dde
cd /path/to/archived-station/prototypes/story-rpg/station3d
python3 -B - <<'PYTHON'
from hashlib import sha256
from compose import STATION, standalone

actual = sha256(standalone(None).encode("utf-8")).hexdigest()
if actual != STATION:
    raise SystemExit(f"archive source mismatch: {actual}")
print(actual)
PYTHON
```

This check needs only public source and prints a digest, not HTML. The
historical commit matched the pinned digest
`8a65d419dc5e28788bafbf0dc75012caa7b7bf1b8aeccd57d5c306b64f113c23`.
The same check on development commit
`e43448469036a402e7bba98d6f4db9a8eaf8c68b` instead produced
`701ab02e71fe019727455a913be87d0f2b1ea43bc79bc1d207122549ae90ea39`.
Do not change a historical pin to make a development checkout pass. This
check does not verify the authorized v46 input, final overlay or CSP, the
published version, or any device. Work on a separate development profile is
tracked in #283.

With Python 3.10+, run the historical compose command from the archived
worktree only when you already have the authorized v46 input. Keep the
input and output outside all Git worktrees:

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

### 待合室の掲示板の確認（#613）
駅の入口から操作パッドで待合室に入り、奥の右手に立つと「しらべる」が表示される。
ボタンとキーボードの E で同じ掲示板が開き、閉じるボタンと Escape で元の操作に戻る。
入口の外では開かず、ユイの会話・ベンチの進行・保存に影響しない。
回帰は `node --test prototypes/story-rpg/station3d/station-door.node-spec.mjs`。
実機と配信版はこの検査の対象外。

### Station progress record validation (#614)

Run `node --test prototypes/story-rpg/station3d/station-progress-save.node-spec.mjs`
from the repository root. The pure validator accepts a Station v1 record with an
ordered prefix of confirmed events: first Yui conversation, bench inspection,
then report back to Yui. Repeat events do not advance the ordinal; unknown,
skipped, or out-of-order first occurrences discard the record. Missing progress
returns no restoration, not an inferred result from the optional ticket.

No storage is accessed. The validator is not wired into the Station or composer,
does not establish the source or owner of a record, and does not enable save
restoration. The authorized reader and actual resume behavior are separate work.
