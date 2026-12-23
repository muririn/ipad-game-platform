# カンバン自動更新の恒久運用設計

対象: [#530](https://github.com/muririn/ipad-game-platform/issues/530) ／ストーリー #117 ／ EPIC #528。設計のみ。組織・App・シークレット・既存ボード・AWSは変更しない。

## 決定

現行の個人Projects #1を運用の正本として残す。別の非公開の組織Projectsを検証用に用意し、組織所有の専用GitHub Appで更新する方針。本番のリポジトリは移管しない。別所有者の公開Issueを同じカードの参照先にできるかは実機能で確認し、未確認のまま切り替えない。新しいProjectのURLは従来のURLとは分ける。

| 選択肢 | 判断 |
| --- | --- |
| 個人Projects＋従来型PAT | `feature/521` の作成でTodo→In Progressは実証済み。個人のトークンに依存し、ボード1枚だけに許可を絞れないため、常設には採用しない。 |
| 組織Projects＋専用App | 推奨。組織のProjects書き込み権限と、検証に必要な最小の読取権限だけ。リポジトリの書き込み、管理者、AWS権限は与えない。公式のユーザー所有Projects REST更新はAppトークンとfine-grained PATに非対応。 |
| GitHub標準のボード自動化だけ | PRに連動する状態は現行で実測済み。ブランチ作成時の反映を代替できる証拠はないため、組織ボードでの動作を別に確認する。 |

GitHub Freeを候補とし、有償プラン・有償runner・上限変更なしで試せることを作成前に確認する。組織の管理者は所有者が決め、管理者と保守担当を記録。検証用組織やAppの登録、インストール、書き込み認可は別途承認を要する。

## 認証と書き込みの境界

- GitHubリポジトリの事実読み取りは既存の標準トークンで継続。Appのインストールトークンは組織Projectsの照会・カード更新だけに使用。実行ごとに発行し、公式仕様の有効期限は1時間。通常ログには許可の判定と対象Issue番号のみ。
- App秘密鍵は一時トークンとは別に保護する。公開リポジトリに直接置かず、信頼された配備環境のシークレットに保管。GitHubの保護設定が実際に使えることを確認し、処理は既定ブランチの信頼済みコードだけ。依存アクションをコミット固定し、秘密付きのステップではPRのコード・成果物・キャッシュを実行しない。
- 鍵を替えるときは新鍵を登録→新鍵で読み取りと1件の更新を確認→旧鍵を削除。漏えい時は先に鍵を失効し、必要ならAppのインストールを停止。個人PATへ自動フォールバックしない。
- 組織のProjects権限はボード単位と同一ではない。専用組織で対象ボードを孤立させ、許可する組織・Project ID・Statusフィールドと選択肢を固定。コードでも対象外や403・不明時は停止し、別の認証で再試行しない。

## 並走検証と切り替え

1. 現行ボードの所有者・見える範囲、表示列、フィールド、ビュー、Issue番号→Status対応を読み取りで記録。元ボードは削除・アーカイブ・公開変更しない。新しいProjectの既定は非公開。アクセスできる人を先に照合する。
2. 承認後、組織側の検証Projectに現行リポジトリの公開Issueを1件だけ既存ノードIDのまま紐付ける。Issueの作り直しやリポジトリ移管はしない。GitHubのリポジトリ側Projectsタブに表示できるのは同じ所有者のProjectのみ。別所有者で進める場合は新しいProjectの直接リンクを使う。カードの追加・既存リンク・前後の公開範囲を実測し、クロス所有者で追加できない場合は停止して移管を行わず再評価する。
3. 既存の自動同期はそのまま。検証側だけを対象に（読み取り→1件書き込み）で、`feature/<番号>` 作成 → In Progress、同じリポジトリのmain向けPR → In Review、必須CI後の実マージ → Done を同じカードで確認。ジョブの成功表示だけでは合格にしない。未マージ終了、重複、遅着、別リポジトリ、アーカイブ、認証拒否は誤更新しない。
4. 既存Issueの参照先、Status・ビュー・表示、閲覧権限を照合し、当事者の承認後にだけ正本リンクを切り替える。旧ボードのカード履歴はそのまま残し、移植できない更新履歴を「移行済み」と報告しない。切り戻しは新しい同期を止め、旧ボードのリンクに戻す。既存データは削除しない。

## 公式資料

- [GitHub ActionsでProjectsを自動化](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/automating-projects-using-actions)
- [組織／ユーザーProjectsのアイテムと書き込み権限](https://docs.github.com/en/rest/projects/items)
- [GitHub Appのインストール認証](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
- [リポジトリからProjectを表示できる所有者条件](https://docs.github.com/en/issues/planning-and-tracking-with-projects/managing-your-project/adding-your-project-to-a-repository)
- [GitHubのプラン](https://docs.github.com/en/get-started/learning-about-github/githubs-plans)
