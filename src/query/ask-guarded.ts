/**
 * The whole query side, guarded:
 *
 *   input guard ──rejected──► polite message (no RAG, no cost)
 *        │ allowed (masked question)
 *        ▼
 *   corrective RAG (Steps 2–5) ──► output guard ──► answer + sources
 */
import { inputGuard, type RejectReason } from "../guardrails/input-guard.js";
import { outputGuard } from "../guardrails/output-guard.js";
import type { Finding } from "../guardrails/detectors.js";
import type { ChunkPayload } from "../lib/qdrant.js";
import { correctiveRag, type CragEvent } from "./crag.js";
import type { Attempt } from "./crag-logic.js";

export type AskEvent =
  | { type: "input_guard"; allowed: boolean; piiMasked: number; relevance: number | null }
  | CragEvent
  | { type: "output_guard"; redacted: number };

export type AskResult =
  | { status: "rejected"; reason: RejectReason; message: string }
  | {
      status: "answered";
      answer: string;
      sources: ChunkPayload[];
      passed: boolean;
      attempts: Attempt[];
      piiMasked: Finding[];
      redacted: Finding[];
    };

export async function askGuarded(
  question: string,
  tenant: string,
  onEvent: (e: AskEvent) => void = () => {},
): Promise<AskResult> {
  const input = await inputGuard(question, tenant);
  onEvent({
    type: "input_guard",
    allowed: input.allowed,
    piiMasked: input.allowed ? input.piiMasked.length : 0,
    relevance: input.relevance ?? null,
  });
  if (!input.allowed) return { status: "rejected", reason: input.reason, message: input.message };

  const rag = await correctiveRag(input.question, tenant, undefined, onEvent);

  const output = outputGuard(rag.answer);
  onEvent({ type: "output_guard", redacted: output.redacted.length });

  return {
    status: "answered",
    answer: output.answer,
    sources: rag.sources,
    passed: rag.passed,
    attempts: rag.attempts,
    piiMasked: input.piiMasked,
    redacted: output.redacted,
  };
}
