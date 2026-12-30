# ポケGO 今日の情報

開くと「今日」の開催中イベント・ボーナス・締切を表示し、「明日以降」タブで今後の予定を日付順に表示する非公式情報ページです。
情報源は[みんポケ](https://minpoke.net/)と[Pokémon GO 公式ニュース](https://pokemongo.com/ja/news)。表示するのは見出し・日付・時刻・元記事リンクのみで、本文や画像は転載していません。

自動更新は日本時間8時から22時まで2時間おき（8,10,12,14,16,18,20,22時）。GitHub Actionsの都合で数分〜数十分遅れることがあります。深夜は更新しません。

## Ito向け：公開手順

### 1. 新しいリポジトリを作る
1. GitHubにログインし、右上の「＋」→「New repository」
2. Repository name に `pogo-today`（好きな名前でOK）
3. 「Public」を選ぶ（Pagesを無料で使うため）
4. 「Create repository」

### 2. ファイルをフォルダごとアップロードする
1. リポジトリの「uploading an existing file」リンク、または「Add file」→「Upload files」
2. このフォルダの中身を全部ドラッグ＆ドロップする
   - `index.html` / `data.json` / `manifest.json` / `sw.js` / `icon-192.png` / `icon-512.png` / `README.md`
   - `scripts` フォルダと `.github` フォルダもフォルダごと
   - ※スマホのブラウザではフォルダごとアップロードできないことがあるので、PCか、スマホなら「デスクトップ用サイト」を表示して行うのが確実
   - ※`.github` は隠しフォルダ扱いのことがある。アップロード後、リポジトリに `.github/workflows/update.yml` が見えるか必ず確認する。見えなければ「Add file」→「Create new file」でファイル名に `.github/workflows/update.yml` と入力し、中身を貼り付ける
3. 「Commit changes」

### 3. GitHub Pagesを有効にする
1. リポジトリの「Settings」→ 左メニュー「Pages」
2. 「Build and deployment」の Source を「Deploy from a branch」
3. Branch を `main` / `/ (root)` にして「Save」
4. 数分待つと `https://（ユーザー名）.github.io/pogo-today/` で開けるようになる

### 4. Actionsの権限を確認する
1. 「Settings」→ 左メニュー「Actions」→「General」
2. 一番下の「Workflow permissions」が「Read and write permissions」になっているか確認（なっていなければ選んで Save）
   - data.json を自動コミットするために必要
3. 「Actions」タブ →「ポケGO情報の自動更新」→「Run workflow」で手動実行して、緑のチェックが付けば成功
   - 以後は日本時間8〜22時の2時間おきに自動で動く

### 5. LINEグループへ共有
- PagesのURLをLINEに貼るだけ。LINE内ブラウザでそのまま開ける
- ホーム画面に追加すればアプリのように使える（Android Chrome / iPhone Safari）

## 仕組み

- `scripts/fetch-data.mjs`：みんポケRSS（全体＋イベント＋レイドカテゴリ）と公式ニュースを取得し、見出し・開催期間・本文中の期限やアワー時刻・リンクだけを `data.json` に書く（Node標準機能のみ、依存なし）。レイドアワー（水曜18〜19時）・スポットライトアワー（木曜18〜19時）・マックスマンデー（月曜6〜21時）は公式「○月の最新情報」の毎週定番枠として表示し、対象ポケモンは公式で確認する形
- `.github/workflows/update.yml`：日本時間8,10,12,14,16,18,20,22時（UTC 23,1,3,5,7,9,11,13時）に取得スクリプトを実行し、data.json をコミット
- `index.html`：data.json を読んで「今日」「明日以降」に分けて表示。最終更新時刻を常時表示
- 取得に失敗したソースは前回データを残し、画面に警告を表示する。全ソース失敗時はdata.jsonを書き換えず、Actionsがエラー（赤）になる

## 注意

- 日付・時刻は見出しと記事本文の期限・アワー表記から自動抽出するため、取れない記事は「新着」「日付未定」に表示される。毎週定番枠は例外週があり得るので対象・開催有無は公式とゲーム内で確認すること
- 正確な内容は元記事とゲーム内のお知らせで確認すること
- 非公式ページ。Pokémon GOはNiantic／Scopely、ポケモンは任天堂・クリーチャーズ・ゲームフリークの商標
