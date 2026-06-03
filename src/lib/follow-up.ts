import { getFirebaseServices } from "./firebase";

/**
 * Quri PJ「問い設計の自動化」を参考に、回答末尾に出すフォローアップ質問を生成。
 * Gemini Flash-Liteで2〜3問、コスト極小。
 */
export async function generateFollowUpQuestions(
  userQuery: string,
  assistantAnswer: string,
): Promise<string[]> {
  if (!userQuery.trim() || !assistantAnswer.trim()) return [];
  const { geminiModel } = getFirebaseServices();
  const prompt = `あなたは学習支援アシスタントです。次のQ&Aの直後に、ユーザーがさらに理解を深めるために聞きたくなりそうな質問を3つ、日本語で生成してください。

# 元の質問
${userQuery.slice(0, 300)}

# 回答
${assistantAnswer.slice(0, 800)}

# ルール
- 1問あたり10〜30文字、自然な口語
- 重複・抽象的すぎる質問は避ける
- 元の質問の言い換えではなく、一歩深掘りする問い
- 「？」で終わる

# 出力（JSON配列のみ、前後に説明文を絶対付けない）
["...", "...", "..."]`;

  try {
    const result = await geminiModel.generateContent(prompt);
    const text = result.response.text().trim();
    let cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
    const startIdx = cleaned.indexOf("[");
    const endIdx = cleaned.lastIndexOf("]");
    if (startIdx === -1 || endIdx === -1) return [];
    cleaned = cleaned.slice(startIdx, endIdx + 1);
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((q: unknown) => String(q || "").trim())
      .filter((q) => q.length >= 5 && q.length <= 80)
      .slice(0, 3);
  } catch (error) {
    console.warn("generateFollowUpQuestions failed", error);
    return [];
  }
}
