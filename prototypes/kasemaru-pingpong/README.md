# カセまるピンポン (prototype)
The standalone browser prototype is generated, not kept in source control. Pass a directory containing the seven assets in `assets.sha256` and a fresh output filepath. The build uses no network and fails before writing if an input or output hash differs. Audio authors and original inputs are listed in AUDIO-CREDITS.md. Character portraits are project assets; obtain them from the project owner, not from an unrelated URL.
```sh
python build.py /path/to/approved-assets /path/to/new/index.html
PONG_HTML=/path/to/new/index.html node --test pingpong.local-check.mjs
```
Prototype only. No external requests, account access, server saves or production activation.
