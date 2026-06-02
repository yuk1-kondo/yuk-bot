import type { KnowledgeItem } from "./types";

const JAPANESE_STOP_WORDS = new Set([
  "これ",
  "それ",
  "あれ",
  "です",
  "ます",
  "する",
  "した",
  "して",
  "ある",
  "いる",
  "こと",
  "ため",
  "よう",
  "について",
]);

const CASUAL_REGEX =
  /^(こんにちは|こんばんは|おはよう|やあ|ハロー|はろー|ハーイ|hi|hello|hey|やほー|よっ|ありがとう|ありがと|サンキュー|thanks|thx|thank|お疲れ|おつかれ|おやすみ|good ?night|good ?morning|good ?bye|bye|バイバイ|またね|了解|わかった|ok|オーケー|うん|はい|いいえ|no|yes|テスト|test|ping)[!！。．\.\?？\s]*$/i;

function normalize(input: string): string {
  return input.toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, " ").trim();
}

function tokenize(input: string): string[] {
  const normalized = normalize(input);
  const latin = normalized.match(/[a-z0-9]{2,}/g) || [];
  const japanese = normalized.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]{2,}/gu) || [];
  return [...latin, ...japanese].filter((token) => !JAPANESE_STOP_WORDS.has(token));
}

export function shouldSkipRag(query: string): boolean {
  const trimmed = query.trim();
  if (trimmed.length <= 4) return true;
  if (CASUAL_REGEX.test(trimmed)) return true;
  const tokens = tokenize(trimmed);
  if (tokens.length === 0) return true;
  return false;
}

export type ScoredKnowledge = { item: KnowledgeItem; score: number };

const RAG_SCORE_THRESHOLD = 3;

export function scoreKnowledge(query: string, items: KnowledgeItem[]): ScoredKnowledge[] {
  const activeItems = items.filter((item) => item.enabled !== false);
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  return activeItems
    .map((item) => {
      const tagText = (item.tags || []).join(" ");
      const haystack = normalize(`${item.title}\n${item.category || ""}\n${tagText}\n${item.body}`);
      let score = 0;
      for (const token of queryTokens) {
        if (haystack.includes(token)) score += token.length >= 4 ? 3 : 1;
      }
      if (haystack.includes(normalize(query))) score += 8;
      score += ((item.priority ?? 3) - 3) * 0.8;
      score += ((item.confidence ?? 3) - 3) * 0.6;
      return { item, score };
    })
    .filter(({ score }) => score >= RAG_SCORE_THRESHOLD)
    .sort((a, b) => b.score - a.score);
}

export function pickRelevantKnowledge(query: string, items: KnowledgeItem[], limit = 4): KnowledgeItem[] {
  if (shouldSkipRag(query)) return [];
  return scoreKnowledge(query, items).slice(0, limit).map(({ item }) => item);
}

export function buildRagPrompt(query: string, contexts: KnowledgeItem[]): string {
  if (contexts.length === 0) {
    return query;
  }

  const contextBlock = contexts
    .map((item, index) => {
      const quality = [
        item.category ? `カテゴリ: ${item.category}` : null,
        item.tags?.length ? `タグ: ${item.tags.join(", ")}` : null,
        `優先度: ${item.priority ?? 3}/5`,
        `信頼度: ${item.confidence ?? 3}/5`,
      ]
        .filter(Boolean)
        .join(" / ");
      return `【資料${index + 1}: ${item.title}${item.sourceName ? ` / ${item.sourceName}` : ""}】\n${quality}\n${item.body.slice(0, 3500)}`;
    })
    .join("\n\n---\n\n");

  return `# ナレッジ参照ルール
- 下記【独自ナレッジ】に質問への直接的な答えが含まれている場合は、それを最優先の根拠にして回答してください。
- 含まれていない／無関係な場合は、ナレッジに無理に当てはめず、通常のAIアシスタントとして自然に回答してください（その際「ナレッジには無い」等の前置きは一切しないでください）。
- ナレッジを使った場合も、「ナレッジから」「資料には」等のメタな言及はしないでください（UI側で参照表示するため）。
- 回答は質問への自然な回答だけにしてください。

# 独自ナレッジ
${contextBlock}

# ユーザーの質問
${query}`;
}
