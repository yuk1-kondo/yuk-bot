import type { KnowledgeItem, RagasScore } from "./types";

const STOP_WORDS = new Set([
  "これ","それ","あれ","です","ます","する","した","して","ある","いる",
  "こと","ため","よう","について","から","まで","です","ですが","ですか",
  "ください","います","のため","ような","this","that","with","from","into",
]);

function normalize(input: string): string {
  return input.toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, " ").trim();
}

function tokenSet(input: string): Set<string> {
  const normalized = normalize(input);
  const latin = normalized.match(/[a-z0-9]{2,}/g) || [];
  const japanese = normalized.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]{2,}/gu) || [];
  return new Set([...latin, ...japanese].filter((token) => !STOP_WORDS.has(token)));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection++;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : intersection / union;
}

function recall(needle: Set<string>, haystack: Set<string>): number {
  if (needle.size === 0) return 0;
  let hit = 0;
  for (const token of needle) if (haystack.has(token)) hit++;
  return hit / needle.size;
}

/**
 * 軽量Ragas風スコアをクライアント完結で計算（コスト$0）。
 * 完全版Ragas（LLM-as-a-judge）は将来Cloud Functions化時に切り替え可能。
 */
export function computeLightweightRagas(
  query: string,
  answer: string,
  contexts: KnowledgeItem[],
): RagasScore {
  if (contexts.length === 0) {
    return {}; // ナレッジ非使用時は評価しない
  }
  const queryTokens = tokenSet(query);
  const answerTokens = tokenSet(answer);
  const contextTokens = contexts
    .map((c) => tokenSet(`${c.title} ${c.body}`))
    .reduce((acc, set) => {
      for (const t of set) acc.add(t);
      return acc;
    }, new Set<string>());

  // Faithfulness: 回答のトークンがどれだけ文脈に含まれているか
  const faithfulness = recall(answerTokens, contextTokens);

  // AnswerRelevancy: 質問と回答のトークン重複（Jaccard）
  const answerRelevancy = jaccard(queryTokens, answerTokens);

  // ContextPrecision: 取った文脈のうち、回答で使われた割合
  const usedContextTokens = new Set<string>();
  for (const token of contextTokens) {
    if (answerTokens.has(token)) usedContextTokens.add(token);
  }
  const contextPrecision = contextTokens.size === 0 ? 0 : usedContextTokens.size / contextTokens.size;

  // ContextRecall: 質問トークンがどれだけ文脈に含まれているか（検索網羅性の代理）
  const contextRecall = recall(queryTokens, contextTokens);

  return {
    faithfulness: round(faithfulness),
    answerRelevancy: round(answerRelevancy),
    contextPrecision: round(contextPrecision),
    contextRecall: round(contextRecall),
  };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function summarizeScore(score: RagasScore | undefined): string {
  if (!score || Object.keys(score).length === 0) return "";
  const parts: string[] = [];
  if (score.faithfulness !== undefined) parts.push(`忠実性 ${(score.faithfulness * 100).toFixed(0)}%`);
  if (score.answerRelevancy !== undefined) parts.push(`関連性 ${(score.answerRelevancy * 100).toFixed(0)}%`);
  if (score.contextPrecision !== undefined) parts.push(`文脈精度 ${(score.contextPrecision * 100).toFixed(0)}%`);
  if (score.contextRecall !== undefined) parts.push(`文脈網羅 ${(score.contextRecall * 100).toFixed(0)}%`);
  return parts.join(" / ");
}

export function averageScore(score: RagasScore | undefined): number | null {
  if (!score) return null;
  const values = Object.values(score).filter((v): v is number => typeof v === "number");
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}
