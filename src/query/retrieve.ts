/**
 * STEP 3 — RETRIEVAL + RANKING
 *
 *   search texts (from Step 2) ──embed (1 call)──► N vectors ──Qdrant queryBatch (1 call)──► N ranked lists
 *                                                                                                   │
 *                                                              top 5  ◄── Reciprocal Rank Fusion ◄──┘
 *
 * Example: 8 search texts × top 15 each = up to 120 candidates (the "120 documents" in the diagram),
 * many of them duplicates. RRF merges and re-ranks them, and we keep the best 5 for the LLM.
 */
import { config } from "../config.js";
import { embed } from "../lib/openai.js";
import { qdrant, tenantFilter, type ChunkPayload } from "../lib/qdrant.js";
import { reciprocalRankFusion, type FusedItem } from "./rrf.js";
import type { SearchText } from "./translate.js";

export interface RetrieveOptions {
  perQueryLimit?: number; // how many chunks to fetch per search text
  topK?: number; // how many fused chunks to keep
}

export interface RetrievalResult {
  candidates: number; // total hits before fusion (with duplicates)
  unique: number; // distinct chunks after fusion
  top: FusedItem<ChunkPayload>[];
}

export async function retrieve(
  searchTexts: SearchText[],
  tenant: string, // only this tenant's chunks are searched
  { perQueryLimit = 15, topK = 5 }: RetrieveOptions = {},
): Promise<RetrievalResult> {
  // 1. Embed every search text in ONE API call
  const vectors = await embed(searchTexts.map((s) => s.text));

  // 2. Run all vector searches in ONE Qdrant request
  const responses = await qdrant.queryBatch(config.collection, {
    searches: vectors.map((vector) => ({ query: vector, filter: tenantFilter(tenant), limit: perQueryLimit, with_payload: true })),
  });

  // 3. Turn each response into a named ranked list
  const lists = responses.map((res, i) => ({
    name: `${searchTexts[i].kind}#${i}`,
    results: res.points.map((p) => ({ id: String(p.id), item: p.payload as unknown as ChunkPayload })),
  }));

  // 4. Fuse with RRF and keep the top K
  const fused = reciprocalRankFusion(lists);
  return {
    candidates: lists.reduce((n, l) => n + l.results.length, 0),
    unique: fused.length,
    top: fused.slice(0, topK),
  };
}

/**
 * Similarity (cosine, 0–1) of the single closest chunk in this tenant's documents, or null if there are none.
 * Used by the input guard as a cheap "do the documents cover this at all?" check: 1 embedding + 1 search.
 */
export async function bestMatchScore(text: string, tenant: string): Promise<number | null> {
  const { exists } = await qdrant.collectionExists(config.collection);
  if (!exists) return null;
  const [vector] = await embed([text]);
  const res = await qdrant.query(config.collection, { query: vector, filter: tenantFilter(tenant), limit: 1 });
  return res.points[0]?.score ?? null;
}
