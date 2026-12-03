/**
 * STEP 7 — WORKER: the process that does the heavy work.
 *
 * Run as many of these as you like (`npm run worker` in several terminals, or on several machines). BullMQ
 * hands each job to exactly one worker. The API stays fast because it only enqueues work.
 *
 * One process runs two workers:
 *   - ask worker:   questions → guarded CRAG pipeline
 *   - index worker: uploaded files → load → chunk → embed → store (needs the API's uploads/ folder)
 */
import { rm } from "node:fs/promises";
import { UnrecoverableError, Worker } from "bullmq";
import { createRedis } from "./queue/connection.js";
import { ASK_QUEUE, type AskJobData, type AskResult, type ProgressPayload } from "./queue/ask-queue.js";
import { INDEX_QUEUE, type IndexJobData, type IndexFileResult } from "./queue/index-queue.js";
import { askGuarded, type AskEvent } from "./query/ask-guarded.js";
import { cacheAnswer, getCachedAnswer, invalidateTenant } from "./query/answer-cache.js";
import { NoTextError, indexFile } from "./indexing/indexer.js";

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 5);
const INDEX_CONCURRENCY = Number(process.env.INDEX_WORKER_CONCURRENCY ?? 2);
const REPLAY_DELAY_MS = 250; // pacing of cached events, so the UI trace still animates

const cacheRedis = createRedis();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 429 (rate limit) and 5xx are temporary, so let BullMQ retry them. Other 4xx (bad key, bad request) will
 * never succeed, so fail immediately instead of wasting retries.
 */
function classifyError(err: unknown): Error {
  const status = (err as { status?: number }).status;
  if (status && status >= 400 && status < 500 && status !== 429) return new UnrecoverableError((err as Error).message);
  return err as Error;
}

const worker = new Worker<AskJobData, AskResult>(
  ASK_QUEUE,
  async (job) => {
    let seq = 0;
    // Every pipeline event becomes a BullMQ progress update, and the API forwards it to the client as SSE.
    // Fire-and-forget: progress updates must not slow the pipeline down.
    const publish = (event: ProgressPayload["event"]) => {
      job.updateProgress({ seq: seq++, event } satisfies ProgressPayload).catch(() => {});
    };
    const { question, tenant } = job.data;

    // Repeated question with unchanged documents → replay the stored run, 0 OpenAI calls.
    const cached = await getCachedAnswer(cacheRedis, tenant, question).catch(() => null);
    if (cached && cached.result.status === "answered") {
      publish({ type: "cache_hit" });
      for (const event of cached.events) {
        await sleep(REPLAY_DELAY_MS);
        publish(event);
      }
      return { ...cached.result, cached: true };
    }

    const events: AskEvent[] = [];
    try {
      const result = await askGuarded(question, tenant, (e) => {
        events.push(e);
        publish(e);
      });
      await cacheAnswer(cacheRedis, tenant, question, { events, result }).catch(() => {});
      return result;
    } catch (err) {
      throw classifyError(err);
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

const indexWorker = new Worker<IndexJobData, IndexFileResult>(
  INDEX_QUEUE,
  async (job) => {
    const { filePath, originalName, tenant } = job.data;
    try {
      const result = await indexFile(filePath, tenant, originalName);
      await rm(filePath, { force: true }); // indexed; the upload is no longer needed
      await invalidateTenant(cacheRedis, tenant); // cached answers may be outdated now
      return result;
    } catch (rawErr) {
      const missing = (rawErr as NodeJS.ErrnoException).code === "ENOENT";
      const err = missing
        ? new UnrecoverableError(`Upload not found at ${filePath}`)
        : rawErr instanceof NoTextError
          ? new UnrecoverableError(rawErr.message) // a scanned PDF stays scanned: don't retry
          : classifyError(rawErr);
      // Clean up the upload once no retry is coming, so uploads/ doesn't fill up with failed files.
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (err instanceof UnrecoverableError || lastAttempt) await rm(filePath, { force: true });
      throw err;
    }
  },
  { connection: createRedis(), concurrency: INDEX_CONCURRENCY },
);

indexWorker.on("ready", () => console.log(`👷 Index worker ready (concurrency ${INDEX_CONCURRENCY}) on queue "${INDEX_QUEUE}"`));
indexWorker.on("active", (job) => console.log(`📥 index job ${job.id}: ${job.data.originalName} (tenant ${job.data.tenant})`));
indexWorker.on("completed", (job, r) => console.log(`✅ index job ${job.id}: ${r.source} → ${r.chunks} chunks (${r.pages} pages)`));
indexWorker.on("failed", (job, err) => console.error(`❌ index job ${job?.id} (attempt ${job?.attemptsMade}): ${err.message}`));

// Graceful shutdown: finish running jobs before exiting, so no question or file is lost mid-way.
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    console.log("Shutting down workers…");
    await Promise.all([worker.close(), indexWorker.close()]);
    process.exit(0);
  });
}
