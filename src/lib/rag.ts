import type { KnowledgeItem } from "./types";

const JAPANESE_STOP_WORDS = new Set([
  "これ","それ","あれ","この","その","あの","どこ","だれ","なに","なん",
  "です","ます","する","した","して","ある","いる","なる","なっ",
  "こと","もの","ため","よう","について","から","まで","への","とは",
  "ですが","ですか","ください","います","のため","ような","たり","たの",
  "もう","まだ","また","とき","とこ","だけ","でも","しか","のに",
  "the","and","with","from","into","that","this","you","your","are","was","were",
]);

const CASUAL_REGEX =
  /^(こんにちは|こんばんは|おはよう|やあ|ハロー|はろー|ハーイ|hi|hello|hey|やほー|よっ|ありがとう|ありがと|サンキュー|thanks|thx|thank|お疲れ|おつかれ|おやすみ|good ?night|good ?morning|good ?bye|bye|バイバイ|またね|了解|わかった|ok|オーケー|うん|はい|いいえ|no|yes|テスト|test|ping)[!！。．\.\?？\s]*$/i;

function normalize(input: string): string {
  return input.toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, " ").trim();
}

/**
 * 日本語形態素分割（Intl.Segmenter）+ 英数字抽出。
 * 「ジョギングしたりしてる？」→ ["ジョギング", "し", "たり", "し", "てる"] のように単語境界で分割。
 * 旧実装は連続したひらがな/カタカナ/漢字を1塊にしていたため、文章で聞くとヒットしなかった。
 */
function tokenize(input: string): string[] {
  const normalized = normalize(input);
  const tokens: string[] = [];

  // 英数字（連続2文字以上）
  const latin = normalized.match(/[a-z0-9]{2,}/g) || [];
  for (const t of latin) tokens.push(t);

  // 日本語: Intl.Segmenterで形態素分割
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    try {
      const seg = new Intl.Segmenter("ja", { granularity: "word" });
      for (const part of seg.segment(normalized)) {
        const w = part.segment.trim();
        if (!w) continue;
        // 1文字は除外（ひらがなノイズが多い）。ただし漢字1文字は意味があるので残す
        if (w.length === 1 && !/\p{Script=Han}/u.test(w)) continue;
        // 純粋な記号・空白を除外
        if (!/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}a-z0-9]/iu.test(w)) continue;
        tokens.push(w);
      }
    } catch {
      // Segmenter失敗時は旧方式
      const japanese = normalized.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]{2,}/gu) || [];
      for (const t of japanese) tokens.push(t);
    }
  } else {
    const japanese = normalized.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]{2,}/gu) || [];
    for (const t of japanese) tokens.push(t);
  }

  // 重複除去 + ストップワード除去
  return Array.from(new Set(tokens)).filter((token) => !JAPANESE_STOP_WORDS.has(token));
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

const RAG_SCORE_THRESHOLD = 2;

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
        if (haystack.includes(token)) {
          // 長いトークンほど重み増（4文字以上は3点、2-3文字は1点）
          score += token.length >= 4 ? 3 : token.length >= 2 ? 1.5 : 1;
        }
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


import type { CustomInstructions } from "./types";

/**
 * 全部入りプロンプト生成: カスタム指示 + ナレッジ + 質問
 * ネット検索結果はGemini側のGrounding機能が自動付与するため、ここでは扱わない。
 */
export function buildFullPrompt(
  query: string,
  contexts: KnowledgeItem[],
  customInstructions?: CustomInstructions,
): { prompt: string; usedCustomInstructions: boolean } {
  const parts: string[] = [];
  let usedCustomInstructions = false;

  // Layer -1: カスタムインストラクション（最優先で適用）
  if (customInstructions) {
    const ci: string[] = [];
    if (customInstructions.aboutYou?.trim()) {
      ci.push(`【ユーザーについて】\n${customInstructions.aboutYou.trim()}`);
    }
    if (customInstructions.preferences?.trim()) {
      ci.push(`【回答の好み】\n${customInstructions.preferences.trim()}`);
    }
    if (customInstructions.ngList?.trim()) {
      ci.push(`【NG事項（絶対に守る）】\n${customInstructions.ngList.trim()}`);
    }
    if (ci.length > 0) {
      parts.push(`# カスタムインストラクション\n${ci.join("\n\n")}`);
      usedCustomInstructions = true;
    }
  }

  // Layer 3: ナレッジRAG
  if (contexts.length > 0) {
    const contextBlock = contexts
      .map((item, index) => {
        const quality = [
          item.category ? `カテゴリ: ${item.category}` : null,
          item.tags?.length ? `タグ: ${item.tags.join(", ")}` : null,
          `優先度: ${item.priority ?? 3}/5`,
          `信頼度: ${item.confidence ?? 3}/5`,
        ].filter(Boolean).join(" / ");
        return `【資料${index + 1}: ${item.title}${item.sourceName ? ` / ${item.sourceName}` : ""}】\n${quality}\n${item.body.slice(0, 3500)}`;
      })
      .join("\n\n---\n\n");
    parts.push(`# ナレッジ参照ルール
- 下記【独自ナレッジ】に質問への直接的な答えが含まれている場合は、それを最優先の根拠にして回答してください。
- 含まれていない／無関係な場合は、ナレッジに無理に当てはめず、自然に回答してください。
- ナレッジを使った場合も、「ナレッジから」「資料には」等のメタな言及はしないでください。

# 独自ナレッジ
${contextBlock}`);
  }

  parts.push(`# ユーザーの質問\n${query}`);

  return { prompt: parts.join("\n\n"), usedCustomInstructions };
}
