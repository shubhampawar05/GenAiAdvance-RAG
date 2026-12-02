/**
 * STEP 5 — CORRECTIVE RAG (the judge-and-retry loop)
 *
 *   translate (once) ──► retrieve ──► generate ──► judge (small model) ──► score >= 6 ? ──yes──► return answer
 *                          ▲                                                   │ no (and retries left)
 *                          └──── add judge's keywords to the search texts ◄────┘
 *
 * - Max 3 retries after the first attempt (so at most 4 answers), as in the diagram.
 * - Every attempt is recorded: score, what went wrong, the keywords it suggested, the score change.
 * - If no attempt passes, we return the BEST attempt with passed = false, so the caller can warn the user.
 */
import type { ChunkPayload } from "../lib/qdrant.js";
import { translateQuery, toSearchTexts, type SearchText, type TranslatedQuery } from "./translate.js";
import { retrieve } from "./retrieve.js";
import { generateAnswer } from "./generate.js";
import { judgeAnswer } from "./judge.js";
import {
  DEFAULT_LOOP, nextSearchTexts, pickBest, shouldRetry, type Attempt, type LoopSettings,
} from "./crag-logic.js";

/** Progress events, so a CLI (now) or an HTTP stream (Step 7) can show what's happening. */
export type CragEvent =
  | { type: "translated"; translated: TranslatedQuery }
  | {
      type: "retrieved";
      attempt: number;
      searchTexts: number;
      candidates: number;
      unique: number;
      // what the trace UI shows: the chunks that made the cut and how many searches agreed on each
      top: { source: string; page?: number; rrfScore: number; foundBy: number }[];
    }
  | { type: "answered"; attempt: number }
  | { type: "judged"; attempt: Attempt }
  | { type: "retrying"; attempt: number; newKeywords: string[] };

export interface CragResult {
  answer: string;
  sources: ChunkPayload[];
  passed: boolean; // did the final answer reach passScore?
  attempts: Attempt[];
  best: Attempt;
}

export async function correctiveRag(
  question: string,
  tenant: string,
  settings: LoopSettings = DEFAULT_LOOP,
  onEvent: (e: CragEvent) => void = () => {},
): Promise<CragResult> {
  const translated = await translateQuery(question);
  onEvent({ type: "translated", translated });

  let searchTexts: SearchText[] = toSearchTexts(translated);
  const attempts: Attempt[] = [];
  const sourcesByAttempt: ChunkPayload[][] = [];

  while (true) {
    const n = attempts.length + 1;

    const retrieval = await retrieve(searchTexts, tenant);
    const sources = retrieval.top.map((r) => r.item);
    onEvent({
      type: "retrieved",
      attempt: n,
      searchTexts: searchTexts.length,
      candidates: retrieval.candidates,
      unique: retrieval.unique,
      top: retrieval.top.map((r) => ({
        source: r.item.source,
        page: r.item.page,
        rrfScore: r.rrfScore,
        foundBy: r.foundBy.length,
      })),
    });

    const answer = await generateAnswer(question, sources);
    onEvent({ type: "answered", attempt: n });

    const verdict = await judgeAnswer(question, sources, answer);
    const prev = attempts[attempts.length - 1];
    const attempt: Attempt = {
      attempt: n,
      answer,
      verdict,
      searchTextCount: searchTexts.length,
      scoreChange: prev ? verdict.score - prev.verdict.score : null,
    };
    attempts.push(attempt);
    sourcesByAttempt.push(sources);
    onEvent({ type: "judged", attempt });

    if (!shouldRetry(attempts, settings)) break;

    const before = searchTexts.length;
    searchTexts = nextSearchTexts(searchTexts, verdict);
    onEvent({ type: "retrying", attempt: n + 1, newKeywords: searchTexts.slice(before).map((s) => s.text) });
  }

  const best = pickBest(attempts);
  return {
    answer: best.answer,
    sources: sourcesByAttempt[best.attempt - 1],
    passed: best.verdict.score >= settings.passScore,
    attempts,
    best,
  };
}
