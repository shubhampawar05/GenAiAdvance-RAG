/**
 * RECIPROCAL RANK FUSION (RRF)
 *
 * We have several ranked lists (one per search text). How do we merge them into one?
 * Similarity scores from different queries aren't comparable, so RRF ignores scores and uses only RANK:
 *
 *     rrfScore(doc) = Σ over every list containing doc   1 / (k + rank)        rank starts at 1, k = 60
 *
 * - A doc ranked #1 in one list gets 1/61 ≈ 0.0164.
 * - A doc ranked #3 in four lists gets 4 × 1/63 ≈ 0.0635, so it wins.
 * Being found by MANY query variants matters more than being #1 in one. k = 60 (from the original
 * RRF paper) keeps one top-ranked hit from dominating.
 */
export interface RankedItem<T> {
  id: string;
  item: T;
}

export interface FusedItem<T> {
  id: string;
  item: T;
  rrfScore: number;
  /** For learning/debugging: which lists found it, and at what rank. */
  foundBy: { list: string; rank: number }[];
}

export function reciprocalRankFusion<T>(
  lists: { name: string; results: RankedItem<T>[] }[],
  k = 60,
): FusedItem<T>[] {
  const fused = new Map<string, FusedItem<T>>();

  for (const { name, results } of lists) {
    results.forEach(({ id, item }, index) => {
      const rank = index + 1;
      const entry = fused.get(id) ?? { id, item, rrfScore: 0, foundBy: [] };
      entry.rrfScore += 1 / (k + rank);
      entry.foundBy.push({ list: name, rank });
      fused.set(id, entry);
    });
  }

  return [...fused.values()].sort((a, b) => b.rrfScore - a.rrfScore);
}
