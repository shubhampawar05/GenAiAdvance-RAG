/**
 * STEP 7 — WORKER: the process that does the heavy work.
 *
 * Run as many of these as you like (`npm run worker` in several terminals, or on several machines). BullMQ
 * hands each job to exactly one worker. The API stays fast because it only enqueues work.
 */
import { UnrecoverableError, Worker } from "bullmq";
import { createRedis } from "./queue/connection.js";
import { ASK_QUEUE, type AskJobData, type AskResult, type ProgressPayload } from "./queue/ask-queue.js";
import { askGuarded } from "./query/ask-guarded.js";

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 5);

const worker = new Worker<AskJobData, AskResult>(
  ASK_QUEUE,
  async (job) => {
    let seq = 0;
    // Every pipeline event becomes a BullMQ progress update, and the API forwards it to the client as SSE.
    // Fire-and-forget: progress updates must not slow the pipeline down.
    const publish = (event: ProgressPayload["event"]) => {
      job.updateProgress({ seq: seq++, event } satisfies ProgressPayload).catch(() => {});
    };
    try {
      return await askGuarded(job.data.question, publish);
    } catch (err) {
      // 429 (rate limit) and 5xx are temporary, so let BullMQ retry them. Other 4xx (bad key, bad request) will
      // never succeed, so fail immediately instead of wasting retries.
      const status = (err as { status?: number }).status;
      if (status && status >= 400 && status < 500 && status !== 429) {
        throw new UnrecoverableError((err as Error).message);
      }
      throw err;
    }
  },
  {
    connection: createRedis(),
    concurrency: CONCURRENCY,
    // Simple protection for your OpenAI rate limits: at most 20 questions started per 10 seconds across ALL workers.
    limiter: { max: 20, duration: 10_000 },
  },
);

worker.on("ready", () => console.log(`👷 Worker ready (concurrency ${CONCURRENCY}) on queue "${ASK_QUEUE}"`));
worker.on("active", (job) => console.log(`▶️  job ${job.id}: ${job.data.question.slice(0, 60)}`));
worker.on("completed", (job, r) => console.log(`✅ job ${job.id}: ${r.status}${r.status === "answered" ? ` (passed=${r.passed})` : ""}`));
worker.on("failed", (job, err) => console.error(`❌ job ${job?.id} (attempt ${job?.attemptsMade}): ${err.message}`));

// Graceful shutdown: finish running jobs before exiting, so no question is lost mid-way.
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    console.log("Shutting down worker…");
    await worker.close();
    process.exit(0);
  });
}
