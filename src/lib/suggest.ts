import type { KnowledgeItem } from "./types";

/**
 * ナレッジ本文に埋め込まれた【想定質問】を抽出
 * AI Semantic Chunking で生成した質問をそのまま再利用
 */
function extractSuggestedQuestions(item: KnowledgeItem): string[] {
  const body = item.body || "";
  const match = body.match(/【想定質問】([\s\S]*?)(?:【本文】|$)/);
  if (!match) return [];
  return match[1]
    .split(/\n/)
    .map((line) => line.replace(/^[\s\-・●*]+/, "").trim())
    .filter((q) => q.length >= 5 && q.length <= 60)
    .slice(0, 3);
}

/**
 * カテゴリやタイトルから推測質問を生成（想定質問がない場合のフォールバック）
 */
function fallbackQuestion(item: KnowledgeItem): string {
  const title = item.title.replace(/\s*#\d+$/, "").trim();
  if (item.category && item.category !== "未分類") {
    return `${title}について教えて`;
  }
  return `${title}とは？`;
}

export type Suggestion = {
  question: string;
  sourceTitle: string;
  sourceCategory: string;
  priority: number;
};

/**
 * 全ナレッジからユーザー向けの質問候補を最大N件返す
 * 優先度・信頼度の高いナレッジを優先、各ナレッジ最大2件まで
 */
export function buildSuggestions(items: KnowledgeItem[], limit = 6): Suggestion[] {
  const activeItems = items
    .filter((item) => item.enabled !== false)
    .sort((a, b) => {
      const aScore = (a.priority ?? 3) + (a.confidence ?? 3) + Math.min(a.referenceCount ?? 0, 10) * 0.3;
      const bScore = (b.priority ?? 3) + (b.confidence ?? 3) + Math.min(b.referenceCount ?? 0, 10) * 0.3;
      return bScore - aScore;
    });

  const suggestions: Suggestion[] = [];
  const seen = new Set<string>();

  for (const item of activeItems) {
    if (suggestions.length >= limit) break;
    const extracted = extractSuggestedQuestions(item);
    const questions = extracted.length > 0 ? extracted.slice(0, 2) : [fallbackQuestion(item)];
    for (const q of questions) {
      if (suggestions.length >= limit) break;
      const key = q.toLowerCase().slice(0, 40);
      if (seen.has(key)) continue;
      seen.add(key);
      suggestions.push({
        question: q,
        sourceTitle: item.title,
        sourceCategory: item.category || "未分類",
        priority: item.priority ?? 3,
      });
    }
  }
  return suggestions;
}
