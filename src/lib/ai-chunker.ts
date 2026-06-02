import { getFirebaseServices } from "./firebase";

export type AiChunkDraft = {
  title: string;
  category: string;
  tags: string[];
  priority: number;       // 1-5
  confidence: number;     // 1-5
  summary: string;
  body: string;           // 想定質問付き本文
};

const SYSTEM = `あなたはRAG向けナレッジベース整理の専門家です。
入力された生のテキストを、検索しやすく・LLMが読みやすい意味単位に分割し、
各チャンクに「想定質問」「タイトル」「カテゴリ」「タグ」を付与します。`;

function buildPrompt(rawText: string, existingCategories: string[]): string {
  const catHint = existingCategories.length > 0
    ? `既存カテゴリ（優先して使用、合わなければ新規作成OK）: ${existingCategories.join(", ")}`
    : "既存カテゴリなし（自由に新規作成）";

  return `${SYSTEM}

# 入力テキスト
"""
${rawText.slice(0, 20000)}
"""

# ${catHint}

# ルール
- 意味のまとまりごとに分割（1チャンク 400〜1500字目安）
- 雑談・挨拶・重複・無意味な部分は除外
- 各チャンク本文の冒頭に【想定質問】を3つ埋め込む（ユーザーが検索しそうな問い）
- タイトルは検索される具体的フレーズ（NG例: "メモ1"、OK例: "リモートワーク交通費精算ルール"）
- タグは3〜5個、固有名詞・専門用語を含める
- 優先度・信頼度: 1〜5（曖昧情報は3、明確な公式情報は5）

# 出力（JSON配列のみ。前後に説明文を絶対付けない）
[
  {
    "title": "...",
    "category": "...",
    "tags": ["...", "...", "..."],
    "priority": 4,
    "confidence": 4,
    "summary": "3行要約",
    "body": "【想定質問】\\n- Q1\\n- Q2\\n- Q3\\n\\n【本文】\\n..."
  }
]`;
}

function tryParseChunks(text: string): AiChunkDraft[] {
  // モデルが ```json コードフェンスを付けてくる場合に剥がす
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  // 配列の開始位置を見つけて切り出す
  const startIdx = cleaned.indexOf("[");
  const endIdx = cleaned.lastIndexOf("]");
  if (startIdx === -1 || endIdx === -1) throw new Error("JSON配列が見つかりませんでした");
  const jsonStr = cleaned.slice(startIdx, endIdx + 1);
  const parsed = JSON.parse(jsonStr);
  if (!Array.isArray(parsed)) throw new Error("結果が配列ではありません");
  return parsed.map((item: Record<string, unknown>): AiChunkDraft => ({
    title: String(item.title || "無題ナレッジ").slice(0, 120),
    category: String(item.category || "未分類").slice(0, 40),
    tags: Array.isArray(item.tags) ? (item.tags as unknown[]).map((t) => String(t).slice(0, 30)).slice(0, 8) : [],
    priority: clamp(Number(item.priority) || 3, 1, 5),
    confidence: clamp(Number(item.confidence) || 3, 1, 5),
    summary: String(item.summary || "").slice(0, 400),
    body: String(item.body || "").slice(0, 8000),
  })).filter((c) => c.body.trim().length > 0);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export async function generateAiChunks(rawText: string, existingCategories: string[]): Promise<AiChunkDraft[]> {
  const { geminiModel } = getFirebaseServices();
  const prompt = buildPrompt(rawText, existingCategories);
  const result = await geminiModel.generateContent(prompt);
  const text = result.response.text();
  return tryParseChunks(text);
}
