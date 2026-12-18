# カセット棚の発見図鑑
既に所有している、ハッシュ固定済みの旧試遊 HTML（dist/index.html）を入力に取るオフライン再現。試遊のHTML・画像・利用者データはGitに含めない。図鑑のロジックと描画だけを差し替え、既存13ゲームと埋め込み画像をそのまま保持する。ネットワーク接続や配備は行わない。

```sh
node --test prototypes/cassette-collection/catalog.node-spec.mjs
python3 prototypes/cassette-collection/rebuild.py /private/dist/index.html /private/new-shelf.html
```

受入した出力 SHA-256: `42a88c5c7a3cb4993ab56f1bb7f032b8b81442c791fe65e26de34bffe7138207`。既存の出力ファイルは上書きしない。未知の入力は拒否する。

同一ブラウザの複数タブが順に発見した記録を上書きしないよう、既存の記録を結合します。完全に同時の書込みの原子性は保証しません。上記SHAはローカル再現結果であり、試遊の再配信を示しません。
