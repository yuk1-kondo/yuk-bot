# 🛠 YUK-bot 開発・運用ルール

個人〜少人数（3名）チームでの運用を想定したガイドラインです。

---

## 🌳 ブランチ戦略

```
main          ← 本番ブランチ（直push禁止・常にデプロイ可能状態）
  └─ feat/xxx ← 機能追加
  └─ fix/xxx  ← バグ修正
  └─ chore/xxx← 雑務（依存更新・リファクタ等）
  └─ docs/xxx ← ドキュメント
```

### 個人開発モード
- 1人で開発中・小さい修正なら **`main` 直push もOK**
- 1日に1〜2回はpushして本番反映状況を確認

### チームモード（2人以上）
- 必ず feature ブランチを切る
- PR作成 → セルフレビュー or 相互レビュー → main マージ
- main マージで自動デプロイ

---

## 📝 コミットメッセージ規約（Conventional Commits）

```
<type>: <subject>

[optional body]
```

| type | 用途 | 例 |
|---|---|---|
| `feat` | 新機能 | `feat: AI Semantic Chunking追加` |
| `fix` | バグ修正 | `fix: Goodボタン押下時のFirestoreエラー解消` |
| `chore` | 雑務 | `chore: package.json依存更新` |
| `docs` | ドキュメント | `docs: README にロードマップ追記` |
| `refactor` | リファクタ | `refactor: rag.tsを4層構造に整理` |
| `style` | スタイル調整 | `style: ダークモードのコントラスト改善` |
| `perf` | パフォーマンス | `perf: pickRelevantKnowledgeのO(n²)を解消` |

---

## 🚀 デプロイフロー

### 自動（GitHub Actions経由）
```
main にpush → GitHub Actions が自動で:
  1. npm ci
  2. npm run lint
  3. npm run build
  4. firebase deploy --only hosting (本番チャネル)
```

### 手動（緊急時）
```bash
npm run lint && npm run build
firebase deploy --only hosting --project yuk-bot-76ccf
```

### Firestore Rules / Indexes（コード変更時）
```bash
firebase deploy --only firestore:rules,firestore:indexes --project yuk-bot-76ccf
```

---

## 🔐 GitHub Secrets 設定（CI用）

リポジトリの **Settings → Secrets and variables → Actions** で以下を登録：

| 名前 | 値 |
|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Firebase Web設定のapiKey |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | `yuk-bot-76ccf.firebaseapp.com` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | `yuk-bot-76ccf` |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | `yuk-bot-76ccf.firebasestorage.app` |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | `835280978262` |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | `1:835280978262:web:...` |
| `NEXT_PUBLIC_ALLOWED_EMAILS` | `your@email.com,another@email.com` |
| `FIREBASE_SERVICE_ACCOUNT_YUK_BOT_76CCF` | Firebase Hostingサービスアカウント JSON全文 |

### サービスアカウントの取得方法
```bash
firebase init hosting:github
# → 対話的に GitHub リポジトリと連携、自動でSecret登録される
```

または手動：
1. GCPコンソール → IAM → サービスアカウント
2. `firebase-adminsdk-***` の鍵を作成（JSON）
3. JSON全文を `FIREBASE_SERVICE_ACCOUNT_YUK_BOT_76CCF` として登録

---

## 🧪 ローカル検証チェックリスト

PR出す前 / main push前に必ず実行：

```bash
npm run lint        # ESLintエラー0件
npm run build       # ビルド成功
```

UIの目視確認（ブラウザで）：
- [ ] ログイン → チャット → ストリーミング応答
- [ ] ナレッジ管理が開く・登録できる
- [ ] 👍/👎 が押せる
- [ ] ダークモード切替が効く
- [ ] PDF/txt アップロードが成功する

---

## 🚨 危険操作・要承認リスト

以下は事前確認なしに実行しない：

- 🚫 `firestore.rules` の `allow read, write: if true;` 化
- 🚫 `firebase deploy --only firestore` で既存ルールを上書き
- 🚫 Firestoreコレクションの一括削除
- 🚫 `git push --force` to main
- 🚫 課金プラン変更（Blaze ↔ Spark）
- 🚫 `.env.local` のapiKey・許可メールリスト変更後の即デプロイ

---

## 📊 評価データの活用フロー

YUK-botは👍/👎評価とRagasスコアを自動蓄積しています。
週次/月次で以下を確認：

1. **改善キュー（サイドバー）** → 未対応の👎を確認
2. 平均Faithfulness が**70%を下回ったら**、ナレッジを見直すサイン
3. 👎評価を**ナレッジ昇格**で潰す
4. 100件超えたら、**プロンプトA/Bテスト** を検討

---

## 🆘 トラブルシューティング

| 症状 | 確認ポイント |
|---|---|
| デプロイ失敗 | `firebase login --reauth` で再ログイン |
| ストリーミングが止まる | ブラウザコンソールでネットワークエラー確認 |
| ナレッジが検索されない | 「RAGで有効」がONか / カテゴリ・タグが質問と一致するか |
| 👍/👎 が押せない | ブラウザコンソール / firestore.rulesが最新か |
| 料金が想定外に高い | Firebase Console → 使用量と請求で内訳確認 |

---

## 🎯 質問・相談

Issues または GitHub Discussions で連絡してください。
