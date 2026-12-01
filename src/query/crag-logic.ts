/**
 * Pure decision logic for the Corrective RAG loop (no API calls, so it is unit-tested in crag-logic.test.ts).
 */
import type { SearchText } from "./translate.js";

export interface Verdict {
  score: number; // 1–10
  whatWentWrong: string;
  missingInfo: string;
  keywords: string[];
}

export interface Attempt {
  attempt: number; // 1 = first try
  answer: string;
  verdict: Verdict;
  searchTextCount: number;
  scoreChange: number | null; // vs previous attempt; null on first
}

export interface LoopSettings {
  passScore: number; // accept when score >= this (diagram: retry "if score < 6")
  maxRetries: number; // retries AFTER the first attempt (diagram: max 3)
}

export const DEFAULT_LOOP: LoopSettings = { passScore: 6, maxRetries: 3 };

export function clampScore(score: number): number {
  return Math.min(10, Math.max(1, Math.round(score)));
}

/** Retry only if the answer failed AND we still have retries left. */
export function shouldRetry(attempts: Attempt[], s: LoopSettings): boolean {
  const last = attempts[attempts.length - 1];
  const retriesUsed = attempts.length - 1;
  return last.verdict.score < s.passScore && retriesUsed < s.maxRetries;
}

/** Highest score wins; on a tie, the earlier attempt (it was cheaper and the later one added nothing). */
export function pickBest(attempts: Attempt[]): Attempt {
  return attempts.reduce((best, a) => (a.verdict.score > best.verdict.score ? a : best));
}

/**
 * Search texts for the next attempt: keep everything we searched before (RRF still rewards chunks that
 * many queries agree on) and add the judge's keywords as new queries aimed at the missing info.
 * Duplicates are removed so a keyword repeated across attempts isn't searched twice.
 */
export function nextSearchTexts(previous: SearchText[], verdict: Verdict): SearchText[] {
  const seen = new Set(previous.map((s) => s.text.trim().toLowerCase()));
  const added: SearchText[] = [];
  for (const kw of verdict.keywords) {
    const key = kw.trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      added.push({ kind: "keyword", text: kw.trim() });
    }
  }
  return [...previous, ...added];
}
