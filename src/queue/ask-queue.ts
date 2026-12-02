/**
 * STEP 7 — the job queue shared by the API (producer) and the worker (consumer).
 *
 *   API: POST /ask ──add job──► Redis (BullMQ "rag-ask" queue) ──► Worker runs askGuarded()
 *                                     ▲                                  │ job.updateProgress(event)
 *   API: GET /ask/:id/stream ◄─SSE── QueueEvents ◄──────────────────────┘ + completed/failed
 */
import { Queue, QueueEvents } from "bullmq";
import { createRedis } from "./connection.js";
import type { AskEvent, AskResult } from "../query/ask-guarded.js";

export const ASK_QUEUE = "rag-ask";

export interface AskJobData {
  question: string;
  tenant: string; // whose documents to search
  ownerKeyId: string; // API key that created the job; only it may read the result
}

/** Each progress update the worker sends is one AskEvent, tagged with a sequence number for ordering. */
export interface ProgressPayload {
  seq: number;
  event: AskEvent;
}

export type { AskResult };

export function createAskQueue() {
  return new Queue<AskJobData, AskResult>(ASK_QUEUE, {
    connection: createRedis(),
    defaultJobOptions: {
      // These are BullMQ retries for CRASHES (OpenAI 429/5xx, network). Separate from the CRAG quality retries in Step 5.
      attempts: 2,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: { age: 3600 }, // keep results 1h so clients can fetch them
      removeOnFail: { age: 24 * 3600 },
    },
  });
}

export function createAskQueueEvents() {
  return new QueueEvents(ASK_QUEUE, { connection: createRedis() });
}

/** QueueEvents may deliver payloads as JSON strings depending on version, so normalize them. */
export function parseMaybeJson<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}
