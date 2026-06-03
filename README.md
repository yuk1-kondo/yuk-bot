# 🤖 YUK-bot

**Firebase + Gemini API で構築する「GPTs超え」を目指す専用特化チャットボット**

[![Live](https://img.shields.io/badge/Live-yuk--bot--76ccf.web.app-0EA5E9?style=flat-square)](https://yuk-bot-76ccf.web.app)
[![Model](https://img.shields.io/badge/Gemini-3.1%20Flash--Lite-4285F4?style=flat-square)](https://ai.google.dev/)
[![Stack](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=next.js)](https://nextjs.org/)
[![Firebase](https://img.shields.io/badge/Firebase-AI%20Logic-FFCA28?style=flat-square&logo=firebase)](https://firebase.google.com/)

---

## ✨ 実装済み機能

### 🎯 コア
- 🔐 Googleログイン（許可メール制 / 個人〜3名想定）
- 💬 ストリーミング応答 + 生成停止
- 🗂 会話履歴 Firestore 保存・タイトル編集・削除
- 🌓 ダークモード（Firestore保存・手動切替）
- 🎙 音声入力（SpeechRecognition） + 読み上げ（SpeechSynthesis）

### 🧠 RAG・ナレッジ
- 📄 PDF / txt / md アップロード → ブラウザ抽出 → チャンク分割保存
- 🔍 軽量キーワードRAG（タイトル / 本文 / カテゴリ / タグ 横断）
- 🛡 4層フォールバック（挨拶スキップ → ヒット件数 → スコア閾値 → プロンプト保険）
- 🏷 品質メタデータ（カテゴリ / タグ / 優先度 / 信頼度 / 参照回数）
- 💎 **「💎 ナレッジ昇格」ボタン** で良い回答を蓄積
- 🔗 **クリッカブル参照リンク**（回答末尾のチップから該当ナレッジを開ける）
- 📚 **「📚 ナレッジから回答」バッジ** で参照有無を可視化

### ✨ AI Semantic Chunking（最新）
- 🪓 Gemini が長文を**意味単位で自動分割**
- 🏷 タイトル / カテゴリ / タグ / 優先度 / 信頼度 / 3行要約を自動生成
- ❓ 本文冒頭に**【想定質問】を3つ自動埋め込み**（Multi-Query風・検索ヒット率UP）
- 🧹 ノイズ（挨拶・雑談・重複）を自動除外
- 👁 **プレビュー編集モーダル**で確認してから一括登録

### 📊 評価・改善ループ
- 👍/👎 **評価ボタン**（各回答下）
- 📋 **改善キュー モーダル**（未対応 / 👎のみ / 昇格済 等でフィルタ）
- 🤖 **軽量Ragas自動評価**（Faithfulness / AnswerRelevancy / ContextPrecision / ContextRecall）
- 📈 評価ダッシュボード（総評価 / 平均Faithfulness）
- 💎 **改善キュー → ナレッジ昇格**（質問+回答+改善メモを統合）

---

## 🏗 技術スタック

```
Next.js 16 (App Router, output:"export", Turbopack)
React 19 + Tailwind CSS v4
TypeScript 5
Firebase 12 (AI Logic + Firestore + Auth + Hosting)
  - getAI + GoogleAIBackend で Gemini 3.1 Flash-Lite
  - generateContentStream + AbortController
pdfjs-dist, lucide-react, sonner, react-markdown
```

---

## 🚀 セットアップ

### 1. 依存インストール

```bash
npm install
```

### 2. `.env.local` を作成

```bash
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=your-project
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
NEXT_PUBLIC_FIREBASE_APP_ID=1:...:web:...
NEXT_PUBLIC_GEMINI_MODEL=gemini-3.1-flash-lite
NEXT_PUBLIC_ALLOWED_EMAILS=your-email@gmail.com,another@gmail.com
```

### 3. Firebase Console でやること
- 🔥 Firestore データベース作成（`asia-northeast1` 推奨）
- 🔐 Authentication → Google 認証有効化
- 🤖 AI Logic 有効化（Gemini Developer API バックエンド）

### 4. Firestore Rules / Indexes デプロイ

```bash
firebase deploy --only firestore:rules,firestore:indexes --project YOUR_PROJECT
```

### 5. ローカル起動

```bash
npm run dev
# → http://localhost:3000
```

### 6. 本番デプロイ

```bash
npm run build
firebase deploy --only hosting --project YOUR_PROJECT
```

---

## 📁 ディレクトリ構成

```
yuk-bot/
├── .env.local                     # Firebase設定値 + 許可メール
├── .firebaserc / firebase.json
├── firestore.rules                # owner制（許可メール + ownerId/userId一致）
├── firestore.indexes.json         # feedback コレクション用
├── next.config.ts                 # output:"export"
└── src/
    ├── app/{layout,page}.tsx, globals.css
    ├── components/
    │   └── GeminiPrototypeApp.tsx # 単一巨大コンポ（〜1100行）
    └── lib/
        ├── firebase.ts            # Firebase services + Gemini model
        ├── auth.ts                # 許可メール判定
        ├── rag.ts                 # 4層フォールバック + プロンプト構築
        ├── ai-chunker.ts          # AI Semantic Chunking
        ├── ragas.ts               # 軽量Ragas風スコア
        ├── types.ts               # ChatMessage / FeedbackDoc / RagasScore 等
        └── utils.ts
```

---

## 💰 コスト

| サービス | プラン | 想定使用 |
|---|---|---|
| Hosting | Spark無料 | 静的Next.js数MB |
| Firestore | Spark無料 | 5万読み/日中 数百読み |
| Auth | Spark無料 | 1〜3人 |
| AI Logic (Gemini Developer API) | **無料枠内** | 1日1,500リクエスト / 100万トークン/分 |

**個人利用なら 実質 $0 / 月** 🎉

---

## 🗺 ロードマップ

### ✅ 完了
- Phase 1: ナレッジ昇格・育てる仕組み
- Phase 2: 品質メタデータ・検索バー・参照回数カウント
- 👍/👎 評価 + Ragas自動評価
- AI Semantic Chunking（Multi-Query風想定質問埋め込み）
- ナレッジクリッカブルリンク

### 🚧 次の候補
- 🥇 ナレッジ重複検出 & マージ提案
- 🥈 質問サジェスト（ナレッジ起点）
- 🥉 プロンプトA/Bテスト（feedback蓄積後）
- 📦 会話自動タイトル生成 + 回答再生成 + コピーボタン
- 🤖 複数ボット切替（GPTs超えの本命）
- 🌟 VLM RAG / Agentic RAG / Graph RAG

---

## 📜 ライセンス

Private. 著者への連絡は GitHub Issues / Discussions からお願いします。
