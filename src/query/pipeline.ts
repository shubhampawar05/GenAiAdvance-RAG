/**
 * The query pipeline so far, as one function: Step 2 → Step 3 → Step 4.
 * Step 5 will wrap this in the judge-and-retry loop.
 */
import type { ChunkPayload } from "../lib/qdrant.js";
import { translateQuery, toSearchTexts, type TranslatedQuery } from "./translate.js";
import { retrieve, type RetrievalResult } from "./retrieve.js";
import { generateAnswer } from "./generate.js";

export interface PipelineResult {
  answer: string;
  sources: ChunkPayload[]; // sources[n-1] is what [n] in the answer refers to
  translated: TranslatedQuery;
  retrieval: RetrievalResult;
  timings: { translateMs: number; retrieveMs: number; generateMs: number };
}

export async function runPipeline(question: string, tenant: string): Promise<PipelineResult> {
  let t = Date.now();
  const translated = await translateQuery(question);
  const translateMs = Date.now() - t;

  t = Date.now();
  const retrieval = await retrieve(toSearchTexts(translated), tenant);
  const retrieveMs = Date.now() - t;
  const sources = retrieval.top.map((r) => r.item);

  t = Date.now();
  const answer = await generateAnswer(question, sources);
  const generateMs = Date.now() - t;

  return { answer, sources, translated, retrieval, timings: { translateMs, retrieveMs, generateMs } };
}
