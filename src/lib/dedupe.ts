import type { KnowledgeItem } from "./types";

const STOP_WORDS = new Set([
  "これ","それ","あれ","です","ます","する","した","して","ある","いる",
  "こと","ため","よう","について","から","まで","ですが","ですか","ください",
  "います","のため","ような","this","that","with","from","into","the","and",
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
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

export type SimilarityResult = {
  item: KnowledgeItem;
  similarity: number;            // 0-1
  titleSimilarity: number;
  bodySimilarity: number;
};

export function findSimilarKnowledge(
  candidate: { title: string; body: string },
  existing: KnowledgeItem[],
  threshold = 0.5,
): SimilarityResult[] {
  const candTitleTokens = tokenSet(candidate.title);
  const candBodyTokens = tokenSet(candidate.body);

  return existing
    .map((item): SimilarityResult => {
      const titleSim = jaccard(candTitleTokens, tokenSet(item.title));
      const bodySim = jaccard(candBodyTokens, tokenSet(item.body));
      // タイトル重視（0.6 * title + 0.4 * body）
      const similarity = titleSim * 0.6 + bodySim * 0.4;
      return { item, similarity, titleSimilarity: titleSim, bodySimilarity: bodySim };
    })
    .filter((r) => r.similarity >= threshold)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5);
}

export type DuplicateCluster = {
  representative: KnowledgeItem;
  duplicates: SimilarityResult[];
};

/**
 * 既存ナレッジ全体から重複クラスタを検出（クリーンアップ用）
 * O(n²) なので n < 500 を想定
 */
export function detectDuplicateClusters(
  items: KnowledgeItem[],
  threshold = 0.7,
): DuplicateCluster[] {
  const clusters: DuplicateCluster[] = [];
  const used = new Set<string>();

  for (const rep of items) {
    if (used.has(rep.id)) continue;
    const dups = findSimilarKnowledge(rep, items.filter((i) => i.id !== rep.id && !used.has(i.id)), threshold);
    if (dups.length > 0) {
      clusters.push({ representative: rep, duplicates: dups });
      used.add(rep.id);
      for (const d of dups) used.add(d.item.id);
    }
  }
  return clusters;
}
