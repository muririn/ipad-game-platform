# カセット棚の発見図鑑
既に所有している、ハッシュ固定済みの旧試遊 HTML（dist/index.html）を入力に取るオフライン再現。試遊のHTML・画像・利用者データはGitに含めない。図鑑のロジックと描画だけを差し替え、既存13ゲームと埋め込み画像をそのまま保持する。ネットワーク接続や配備は行わない。

```sh
node --test prototypes/cassette-collection/catalog.node-spec.mjs
python3 prototypes/cassette-collection/rebuild.py /private/dist/index.html /private/new-shelf.html
```

受入した出力 SHA-256: `b271edd5e694de25f235f222882dcfb212f29adc260d0e299a209e8d320460ab`。既存の出力ファイルは上書きしない。未知の入力は拒否する。
