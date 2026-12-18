# カセまる対戦 音源候補

- BGM: TinyWorlds「Happy Adventure (Loop)」作者投稿・2014-02-04、CC0 1.0。原ファイル `happy_adveture.mp3`（作者の綴り）、46.785秒。https://lpc.opengameart.org/content/happy-adventure-loop
- 返球: Kenney「Interface Sounds」1.0の `bong_001.ogg`、CC0 1.0。 https://kenney.nl/assets/interface-sounds / 作者投稿ZIP https://lpc.opengameart.org/sites/default/files/kenney_interfaceSounds.zip
- 得点: 同パックの `confirmation_001.ogg`。
- 決着: Kenney「Music Jingles」1.0（作者投稿名「85 Short music jingles」）の `jingles_NES05.ogg`、CC0 1.0。 https://kenney.nl/assets/music-jingles / 作者投稿ZIP https://lpc.opengameart.org/sites/default/files/jingleSounds_Kenney.zip
- [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) の範囲内で再配布・加工・商用同梱可。クレジット任意。推奨表示：BGM “Happy Adventure (Loop)” by TinyWorlds; SFX by Kenney (CC0 1.0). 変換SEは24 kHz・mono・40 kbps MP3。Kenneyロゴは使用しない。
- 原配布に境界ギャップの留意点あり。BGMは原本のループであり完全シームレスとは言わない。ブラウザでデコード/発音処理は確認可能だが、作者配布タグの音色印象を超える主観試聴と iPad 実機確認は別。
- 実装側はBGMとSEを独立ゲイン。合成音で置き換えない。決着時にBGM停止、返球音を決着音に重ねない。iPadの実際のタップ時のみ開始し、裏画面から戻っただけでは自動再生しない。

## 原本照合（SHA-256）

| 原本 | SHA-256 |
|---|---|
| happy_adveture.mp3 | 50aa6a32625fe8565403a0c8ceb772d7fb500b9267d0019eacfe0fc742b6c73d |
| Audio/bong_001.ogg | d21d0f0b782445db579d11e2506b24cd1ac9d664ee33aeaf807761aa7b6fd710 |
| Audio/confirmation_001.ogg | 063564703b6094d70718a3e787a55cc9141611e4ecd6b6637f8828f79b4a8c3a |
| OGG/jingles_NES/jingles_NES05.ogg | f488e856ca7e01df286c7e3edc853bfa7bfde91e1d39754f611bda2e844ef37d |

変換コマンド：`ffmpeg -i ORIGINAL.ogg -ac 1 -ar 24000 -b:a 40k OUTPUT.mp3`。BGMは変換なし。Kenneyの両原ZIPに同梱のライセンスファイルも保管。

## 配布候補計測

FFmpeg `volumedetect` のデジタルレベル。実際の耳元の音量や端末ごとの音圧ではない。

| 素材 | 時間 | 平均 dBFS | ピーク dBFS |
|---|---:|---:|---:|
| BGM | 46.785s | −16.1 | −0.9 |
| 返球 | 0.168s | −16.7 | −1.3 |
| 得点 | 0.360s | −11.8 | −1.4 |
| 決着 | 0.960s | −12.2 | −1.6 |

初期ゲイン案：BGM 0.095、SE 0.36、頻繁な返球だけ0.8倍。原本平均では得点と決着が返球より約5 dB上。ループ終点や耳元でのバランスは iPad を使って判断する。
