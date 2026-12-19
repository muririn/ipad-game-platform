# GitHub Projects の開発ボード

[開発カンバン](https://github.com/users/muririn/projects/1/views/1)で、このリポジトリのIssueを追跡する。同期の本体は [.github/workflows/project-board.yml](../.github/workflows/project-board.yml)。既存のブランチは改名せず、ブランチ作成時の着手検知は `issue-<番号>` と `issue-<番号>-作業名`（英小文字で始まる英数字・ハイフン）を対象にする。PRからレビュー・完了への自動追跡は従来どおり正規名 `issue-<番号>` に限る。

| 操作 | 同じIssueカードの状態 |
| --- | --- |
| 新規Issueを起票 | Todo |
| 対応ブランチを作成（Issueとブランチが有効、カードは未設定またはTodo、同じ作業ブランチにopen PRなし） | In Progress |
| 同じリポジトリのそのブランチからmainへPR | In Review |
| 対応のPRをmainにマージ | Done |

PRは既存のVerify CI開始・完了を合図に照合し、マージはmainへのpushとGitHubのPR関連付けを照合する。未マージのcloseはDoneにしない。到着順に上書きせず、同じIssueの処理を直列化し、実際のブランチとPRの状態から判定する。ブランチ作成ではレビュー中・完了済み・ブロック中のカードを戻さず、書込み後は同じカードの状態を再取得して検査する。GitHub Issueそのものは閉じない。fork、別base、命名違いのブランチは対象外。CIが発行するリポジトリ用トークンで起票するなど、GitHubがイベント連鎖を抑止する経路は `workflow_dispatch` で照合する。

## 初回の接続確認

個人所有のProjectsには、Actions標準の `GITHUB_TOKEN` で書き込めない。所有者が許可した短期限のclassic PATを、必要最小限の `project` スコープで、まず公開リポジトリに対して検証する。不要な `repo` 権限は追加しない。トークンはリポジトリのActions Secretsに `PROJECT_BOARD_TOKEN` としてのみ設定し、値をチャットやログに貼らない。トークン自体はボード1件に絞れないため、コード側でも所有者・リポジトリ・ボード・対象カードを照合する。

mainのActionsで `Sync iPad project board` を選び、既存Issue番号・`dry_run: true`（既定）で対象と列を照合する。続いて合成のテストIssueで起票→ブランチ→PR→マージを確認する。Secretがなければ書き込まず、ボードはそのまま手動で使える。ワークフローを書いただけでは、実際のProjectsへの書き込みを確認したことにならない。

参照: [GitHubのProjects Actions連携](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/automating-projects-using-actions)
