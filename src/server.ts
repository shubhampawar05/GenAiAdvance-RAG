/**
 * STEP 7 — API SERVER (Express)
 *
 *   POST /ask                 { question }  → 202 { jobId }     enqueue only, returns immediately
 *   GET  /ask/:jobId/stream   Server-Sent Events: live progress, then the final result
 *   GET  /ask/:jobId          JSON status/result (for clients that prefer polling)
 *   GET  /health
 */
import express, { type Response } from "express";
import {
  createAskQueue, createAskQueueEvents, parseMaybeJson, type AskResult, type ProgressPayload,
} from "./queue/ask-queue.js";

const PORT = Number(process.env.PORT ?? 3000);
const queue = createAskQueue();
const queueEvents = createAskQueueEvents(); // ONE shared listener for all SSE clients
queueEvents.setMaxListeners(1000);

const app = express();
app.use(express.json({ limit: "20kb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/ask", async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) {
    res.status(400).json({ error: "Send JSON like {\"question\": \"...\"}" });
    return;
  }
  const job = await queue.add("ask", { question });
  res.status(202).json({ jobId: job.id, stream: `/ask/${job.id}/stream`, status: `/ask/${job.id}` });
});

app.get("/ask/:jobId", async (req, res) => {
  const job = await queue.getJob(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: "Job not found (unknown id, or result expired after 1h)" });
    return;
  }
  res.json({ jobId: job.id, state: await job.getState(), progress: job.progress, result: job.returnvalue ?? null });
});

function sse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

app.get("/ask/:jobId/stream", async (req, res) => {
  const { jobId } = req.params;
  const job = await queue.getJob(jobId);
  if (!job) {
    res.status(404).json({ error: "Job not found" });
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  // Subscribe FIRST, then check the state. Otherwise a job finishing in between would be missed.
  const onProgress = ({ jobId: id, data }: { jobId: string; data: unknown }) => {
    if (id === jobId) sse(res, "progress", parseMaybeJson<ProgressPayload>(data));
  };
  const onCompleted = ({ jobId: id, returnvalue }: { jobId: string; returnvalue: unknown }) => {
    if (id === jobId) finish("result", parseMaybeJson<AskResult>(returnvalue));
  };
  const onFailed = ({ jobId: id, failedReason }: { jobId: string; failedReason: string }) => {
    // Only treat it as final once no BullMQ retries are left (or the error was unrecoverable).
    if (id !== jobId) return;
    queue.getJob(jobId).then(async (j) => {
      if (!j || (await j.getState()) === "failed") finish("error", { message: failedReason });
      else sse(res, "retrying", { message: failedReason });
    });
  };

  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000); // keeps proxies from closing idle streams
  let done = false;
  function finish(event: string, data: unknown) {
    if (done) return;
    done = true;
    sse(res, event, data);
    cleanup();
    res.end();
  }
  function cleanup() {
    clearInterval(heartbeat);
    queueEvents.off("progress", onProgress);
    queueEvents.off("completed", onCompleted);
    queueEvents.off("failed", onFailed);
  }

  queueEvents.on("progress", onProgress);
  queueEvents.on("completed", onCompleted);
  queueEvents.on("failed", onFailed);
  req.on("close", cleanup); // client disconnected

  // Already finished before the client connected? Send the stored result right away.
  const state = await job.getState();
  sse(res, "state", { state });
  if (state === "completed") finish("result", (await queue.getJob(jobId))?.returnvalue);
  else if (state === "failed") finish("error", { message: job.failedReason });
});

app.listen(PORT, () => console.log(`🌐 API on http://localhost:${PORT}  (start workers with: npm run worker)`));
