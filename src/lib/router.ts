/**
 * 5層スマートルーター: 質問内容から最適な情報源を判定。
 * Quri PJ「LLM Route」+ Grounding思想を簡易実装。
 * モデル呼び出しゼロでクライアント完結（コスト$0）。
 */

const WEB_TRIGGERS = [
  // 時間軸
  "今日", "本日", "昨日", "明日", "今", "現在", "最新", "最近", "速報",
  "今週", "先週", "来週", "今月", "先月", "今年", "去年", "昨年",
  // 価格・市況
  "株価", "為替", "レート", "価格", "値段", "相場",
  // ニュース・天気・スポーツ
  "ニュース", "天気", "気温", "予報", "試合", "結果",
  // 検索意図キーワード
  "調べて", "検索", "ググって", "サイト", "url", "リンク",
  // 英語
  "today", "now", "latest", "current", "news", "weather", "price", "stock", "score",
];

export type RouteDecision = "knowledge_first" | "web_first" | "general";

export function decideRoute(query: string, hasKnowledgeHit: boolean): RouteDecision {
  const lower = query.toLowerCase();
  const isWebish = WEB_TRIGGERS.some((trigger) => lower.includes(trigger.toLowerCase()));

  if (isWebish && !hasKnowledgeHit) return "web_first";
  if (hasKnowledgeHit) return "knowledge_first";
  if (isWebish) return "web_first";
  return "general";
}

export function shouldUseWebSearch(
  query: string,
  hasKnowledgeHit: boolean,
  userPreference: "auto" | "always" | "never" | "manual_on" = "auto",
): boolean {
  if (userPreference === "never") return false;
  if (userPreference === "always") return true;
  if (userPreference === "manual_on") return true;
  // auto判定
  const route = decideRoute(query, hasKnowledgeHit);
  return route === "web_first";
}
