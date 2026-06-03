# 🎙️ Omi → YUK-bot ナレッジ自動同期セットアップ（完全無料）

GitHub Actions が日次でOmiAIリポジトリをチェックアウトし、Firebase Admin SDK で
Firestore `knowledge/` に直接書き込みます。**Cloud Functions / Cloud Run 不要・完全0円**。

---

## 💰 コスト

| サービス | 使用量見込み | 課金 |
|---|---|---|
| GitHub Actions | 日1回・3分以内 / 月90分 | **無料**（Public 2,000分/月、Private 同等） |
| Firestore 書込 | 数件〜数百件/日 | **無料**（Spark枠 20,000/日） |
| サーバー | なし | **¥0** |

---

## 🔑 セットアップ（5分）

### 1. Firebase サービスアカウントを作成

1. https://console.firebase.google.com/project/yuk-bot-76ccf/settings/serviceaccounts/adminsdk
2. 「**新しい秘密鍵を生成**」→ JSONファイルがダウンロードされる
3. ファイルの**中身全文**をクリップボードへコピー

### 2. あなたの Owner UID を控える

1. https://console.firebase.google.com/project/yuk-bot-76ccf/authentication/users
2. オーナーとして登録したメールアドレスの行の **User UID** をコピー

### 3. GitHub Secrets を登録

リポジトリ: https://github.com/yuk1-kondo/yuk-bot/settings/secrets/actions

| Secret 名 | 値 |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | 手順1のJSON全文 |
| `YUK_BOT_OWNER_EMAIL` | `owner@example.com` （オーナーのメールアドレスに置き換え） |
| `YUK_BOT_OWNER_UID` | 手順2のUID |
| `OMI_REPO` | Omiデータのリポジトリ `owner/repo` 形式（例 `yuk1-kondo/omi-data`） |
| `OMI_REPO_TOKEN` | Private repoならPAT（`repo` scope）。Publicなら `${{ github.token }}` を入れるか、ymlを編集してこのstepを無視 |
| `OMI_REPO_REF` | （任意）ブランチ名。未指定なら `main` |

### 4. （任意）取り込み対象を絞る

リポジトリ Variables（Secretsの隣のタブ）に登録：

| Variable | 例 | 効果 |
|---|---|---|
| `OMI_INCLUDE_EXTS` | `.md,.json` | 拡張子フィルタ |
| `OMI_INCLUDE_DIRS` | `transcripts,memories` | サブディレクトリ限定 |

---

## ▶️ 動作確認

### DRY RUN（書き込まずに対象だけ確認）

1. https://github.com/yuk1-kondo/yuk-bot/actions/workflows/omi-sync.yml
2. 「Run workflow」→ `dry_run: true` で実行
3. ログに `🧪 [dry] タイトル ...` と出るか確認

### 本番実行

DRY RUN OK なら → 「Run workflow」を `dry_run: false` で再実行。
YUK-bot の **ナレッジ** タブに `カテゴリ: omi` のアイテムが追加されます。

### 日次自動

毎日 **JST 04:00** に自動実行されます（`.github/workflows/omi-sync.yml` の cron）。

---

## 🛡️ 安全機構

- **PIIマスク**: メールアドレス / 電話番号 / カード番号 / APIキー風文字列を `[EMAIL]` 等で自動マスク
- **重複検出**: `ownerId + sourceMetadata.sourceKey` (ファイルパス+内容ハッシュ) で同一ファイル/同一内容はスキップ
- **本文上限**: 1ファイル最大 8,000文字（環境変数で変更可）
- **件数上限**: 1実行最大 500ファイル
- **ログ記録**: 取り込みごとに `userActions/{id}` に `type:"auto_ingest"` を記録 → ダッシュボードで追跡可能

---

## 🧹 取り込み済みナレッジの一括削除

何かおかしくなったら、YUK-bot のナレッジ画面で「omi」タグで絞り込んで削除、
または `scripts/omi-ingest/index.mjs` を改造して `auto-ingest` タグ付きを一括削除するスクリプトを書けばOKです。

---

## ❓ よくある質問

**Q. OmiAIリポジトリが手元にまだない**
A. 1) 適当な private repo を作る → 2) Omi のエクスポートデータをそこに push する運用にする
   → 3) `OMI_REPO` にそのリポジトリを指定。Omi本体に export 機能がなければ、別途
   transcript を `.md` で push するだけでもOK。

**Q. 取り込み内容を編集したい**
A. Firestore に保存後はYUK-botのナレッジ画面から普通に編集できます。
   再同期時は `sourceKey` が一致すれば重複扱いでスキップ（再追加されません）。

**Q. Gmail同期も後で追加できる？**
A. はい。同じ仕組み（GAS → Firestore Admin REST）で追加可能。ただしGmailは
   プライバシー観点で承認フローを噛ませる予定なので、Omiが安定運用に乗ってから着手推奨。
