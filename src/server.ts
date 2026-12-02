/**
 * STEP 7 — API SERVER (Express)
 *
 *   POST /ask                 { question }  → 202 { jobId }     enqueue only, returns immediately
 *   GET  /ask/:jobId/stream   Server-Sent Events: live progress, then the final result
 *   GET  /ask/:jobId          JSON status/result (for clients that prefer polling)
 *   POST /index               multipart field "file" (.pdf/.md/.txt, ≤25 MB) → 202 { jobId }   queue it for indexing
 *   GET  /index/:jobId        JSON status/result of an indexing job
 *   GET  /health              (no auth)
 *
 * Every other route needs `Authorization: Bearer <api key>` (see src/api/auth.ts and API_KEYS in .env).
 * A key belongs to one tenant: it only searches/uploads that tenant's documents, and can only read the jobs it
 * created. Job ids are random UUIDs, and someone else's job id returns 404, same as a missing one.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import type { Job, Queue } from "bullmq";
import { caller, parseApiKeys, rateLimit, requireApiKey, requireRole, type Caller } from "./api/auth.js";
import { createRedis } from "./queue/connection.js";
import {
  createAskQueue, createAskQueueEvents, parseMaybeJson, type AskResult, type ProgressPayload,
} from "./queue/ask-queue.js";
import { createIndexQueue, UPLOAD_DIR } from "./queue/index-queue.js";
import { SUPPORTED_EXTENSIONS } from "./indexing/indexer.js";

const PORT = Number(process.env.PORT ?? 3000);
const API_KEYS = parseApiKeys(process.env.API_KEYS);
if (API_KEYS.size === 0) throw new Error("No API keys configured. Set API_KEYS in .env (see .env.example)");
const ASK_PER_MINUTE = Number(process.env.RATE_LIMIT_ASK_PER_MINUTE ?? 10);
const UPLOADS_PER_HOUR = Number(process.env.RATE_LIMIT_UPLOADS_PER_HOUR ?? 20);

const redis = createRedis(); // rate-limit counters
const queue = createAskQueue();
const queueEvents = createAskQueueEvents(); // ONE shared listener for all SSE clients
queueEvents.setMaxListeners(1000);

const app = express();
app.use(express.json({ limit: "20kb" }));

app.get("/health", async (_req, res) => {
  try {
    await redis.ping();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, error: "Redis unreachable" });
  }
});

const auth = requireApiKey(API_KEYS);

/** The job, if it exists AND was created by this caller's key. Anything else looks like "not found". */
async function getOwnedJob<T extends { ownerKeyId: string }>(q: Queue<T>, jobId: string, who: Caller) {
  const job = (await q.getJob(jobId)) as Job<T> | undefined;
  return job && job.data.ownerKeyId === who.keyId ? job : undefined;
}

app.post("/ask", auth, rateLimit(redis, "ask", ASK_PER_MINUTE, 60), async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) {
    res.status(400).json({ error: "Send JSON like {\"question\": \"...\"}" });
    return;
  }
  const { tenant, keyId } = caller(res);
  const job = await queue.add("ask", { question, tenant, ownerKeyId: keyId }, { jobId: randomUUID() });
  res.status(202).json({ jobId: job.id, stream: `/ask/${job.id}/stream`, status: `/ask/${job.id}` });
});

app.get("/ask/:jobId", auth, async (req, res) => {
  const job = await getOwnedJob(queue, String(req.params.jobId), caller(res));
  if (!job) {
    res.status(404).json({ error: "Job not found (unknown id, or result expired after 1h)" });
    return;
  }
  res.json({ jobId: job.id, state: await job.getState(), progress: job.progress, result: job.returnvalue ?? null });
});

function sse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

app.get("/ask/:jobId/stream", auth, async (req, res) => {
  const jobId = String(req.params.jobId);
  const job = await getOwnedJob(queue, jobId, caller(res));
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

// ---------- Indexing: upload a file, a worker indexes it in the background ----------

const indexQueue = createIndexQueue();
mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    // Random name on disk (never trust the client's name for paths); the real name travels in the job.
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (SUPPORTED_EXTENSIONS.includes(path.extname(file.originalname).toLowerCase())) return cb(null, true);
    cb(new UploadError(`Only ${SUPPORTED_EXTENSIONS.join(", ")} files are allowed`));
  },
});

class UploadError extends Error {}

// Auth, role and rate limit run BEFORE multer, so rejected callers never get a file written to disk.
app.post("/index", auth, requireRole("admin"), rateLimit(redis, "upload", UPLOADS_PER_HOUR, 3600), upload.single("file"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Send a multipart/form-data request with the file in the field "file"' });
    return;
  }
  // multer decodes the multipart filename as latin1; re-decode so non-ASCII names survive.
  const originalName = path.basename(Buffer.from(req.file.originalname, "latin1").toString("utf8"));
  const { tenant, keyId } = caller(res);
  const job = await indexQueue.add(
    "index",
    { filePath: req.file.path, originalName, tenant, ownerKeyId: keyId },
    { jobId: randomUUID() },
  );
  res.status(202).json({ jobId: job.id, file: originalName, size: req.file.size, status: `/index/${job.id}` });
});

app.get("/index/:jobId", auth, async (req, res) => {
  const job = await getOwnedJob(indexQueue, String(req.params.jobId), caller(res));
  if (!job) {
    res.status(404).json({ error: "Job not found (unknown id, or expired)" });
    return;
  }
  const state = await job.getState();
  res.json({
    jobId: job.id,
    file: job.data.originalName,
    state,
    attemptsMade: job.attemptsMade,
    result: job.returnvalue ?? null,
    error: state === "failed" ? job.failedReason : null,
  });
});

// Upload errors (too big, wrong type) are the client's fault → 400. Anything else → 500.
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof UploadError || err instanceof multer.MulterError) {
    res.status(400).json({ error: err.message });
    return;
  }
  console.error(err);
  res.status(500).json({ error: "Internal error" });
});

app.listen(PORT, () => console.log(`🌐 API on http://localhost:${PORT}  (start workers with: npm run worker)`));
