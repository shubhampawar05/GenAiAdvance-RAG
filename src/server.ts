/**
 * STEP 7 — API SERVER (Express)
 *
 *   POST /ask                 { question }  → 202 { jobId }     enqueue only, returns immediately
 *   GET  /ask/:jobId/stream   Server-Sent Events: live progress, then the final result
 *   GET  /ask/:jobId          JSON status/result (for clients that prefer polling)
 *   POST /index               multipart field "file" (.pdf/.md/.txt, ≤25 MB) → 202 { jobId }   queue it for indexing
 *   GET  /index/:jobId        JSON status/result of an indexing job
 *   GET  /me                  who am I: tenant, public or not, can upload (the UI uses it)
 *   GET  /documents           the tenant's indexed files and their chunk counts
 *   GET  /documents/guide     per file: a short summary, topics and sample questions (built once, then cached)
 *   GET  /                    the web UI (built into web/dist by `npm run build`)
 *   GET  /health              (no auth)
 *
 * Every other route needs `Authorization: Bearer <api key>` (see src/api/auth.ts and API_KEYS in .env).
 * A key belongs to one tenant: it only searches/uploads that tenant's documents, and can only read the jobs it
 * created. Job ids are random UUIDs, and someone else's job id returns 404, same as a missing one.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import type { Job, Queue } from "bullmq";
import { caller, identify, parseApiKeys, rateLimit, requireApiKey, type Caller } from "./api/auth.js";
import { config } from "./config.js";
import { qdrant, tenantFilter } from "./lib/qdrant.js";
import { createRedis } from "./queue/connection.js";
import { getDocGuide } from "./query/doc-guide.js";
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

/**
 * Public demo: when PUBLIC_DEMO_TENANT is set, visitors WITHOUT a key can ask questions about that tenant's
 * documents (read-only). Each question costs ~8–14 model calls, so their cost is capped three ways: per IP per
 * minute (no bursts), per IP per day (one visitor can't drain the budget), and a shared cap per day for everyone
 * (the hard ceiling on daily spend).
 */
const PUBLIC_DEMO_TENANT = process.env.PUBLIC_DEMO_TENANT || undefined;
const PUBLIC_ASK_PER_MINUTE_PER_IP = Number(process.env.PUBLIC_ASK_PER_MINUTE_PER_IP ?? 3);
const PUBLIC_ASK_PER_DAY_PER_IP = Number(process.env.PUBLIC_ASK_PER_DAY_PER_IP ?? 10);
const PUBLIC_ASK_PER_DAY = Number(process.env.PUBLIC_ASK_PER_DAY ?? 50);
/** Longer questions mean more tokens in every one of those calls. Applies to everyone, key holders included. */
const MAX_QUESTION_CHARS = Number(process.env.MAX_QUESTION_CHARS ?? 500);
const WEB_DIST = path.resolve("web/dist");

const redis = createRedis(); // rate-limit counters
const queue = createAskQueue();
const queueEvents = createAskQueueEvents(); // ONE shared listener for all SSE clients
queueEvents.setMaxListeners(1000);

const app = express();
// Behind a proxy (Render, Fly, nginx) req.ip is the proxy's address unless we trust exactly that many hops.
// Needed for the per-IP demo limit; 0 locally so a client can't fake its IP with X-Forwarded-For.
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 0));
app.use(express.json({ limit: "20kb" }));

app.get("/health", async (_req, res) => {
  try {
    await redis.ping();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, error: "Redis unreachable" });
  }
});

const auth = requireApiKey(API_KEYS); // key required (uploads)
const who = identify(API_KEYS, PUBLIC_DEMO_TENANT); // key, or anonymous demo visitor (asking)

const keyAskLimit = rateLimit(redis, "ask", ASK_PER_MINUTE, 60);
const ip = (req: Request) => req.ip ?? "unknown";
const ipAskLimit = rateLimit(redis, "ask-public-ip", PUBLIC_ASK_PER_MINUTE_PER_IP, 60, ip);
const ipDailyAskLimit = rateLimit(
  redis, "ask-public-ip-day", PUBLIC_ASK_PER_DAY_PER_IP, 24 * 3600, ip,
  `The public demo allows ${PUBLIC_ASK_PER_DAY_PER_IP} questions per visitor per day. Please come back tomorrow.`,
);
const dailyAskLimit = rateLimit(
  redis, "ask-public-day", PUBLIC_ASK_PER_DAY, 24 * 3600, () => "all",
  "The public demo has used today's question budget. Please try again tomorrow.",
);

type Middleware = (req: Request, res: Response, next: NextFunction) => unknown;

/** Run limiters in order; stop at the first one that rejects (so a rejected visitor never uses up a later budget). */
function chain(...limits: Middleware[]): Middleware {
  return async (req, res, next) => {
    for (const limit of limits) {
      let passed = false;
      await limit(req, res, () => {
        passed = true;
      });
      if (!passed) return;
    }
    next();
  };
}

const publicAskLimits = chain(ipAskLimit, ipDailyAskLimit, dailyAskLimit);

/** Question must be non-empty and short. Runs BEFORE the limits, so a bad request doesn't use up anyone's budget. */
function validateQuestion(req: Request, res: Response, next: NextFunction) {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) {
    res.status(400).json({ error: "Send JSON like {\"question\": \"...\"}" });
    return;
  }
  if (question.length > MAX_QUESTION_CHARS) {
    res.status(400).json({ error: `Questions can be at most ${MAX_QUESTION_CHARS} characters (yours has ${question.length}).` });
    return;
  }
  res.locals.question = question;
  next();
}

/** Key holders get their per-key limit; anonymous visitors get per-IP (minute + day) AND the shared daily cap. */
function askLimits(req: Request, res: Response, next: NextFunction) {
  return caller(res).isPublic ? publicAskLimits(req, res, next) : keyAskLimit(req, res, next);
}

app.get("/me", who, (_req, res) => {
  const { tenant, isPublic } = caller(res);
  res.json({ tenant, isPublic, canUpload: !isPublic });
});

/** The tenant's files and how many chunks each has. */
async function listDocuments(tenant: string) {
  const { exists } = await qdrant.collectionExists(config.collection);
  if (!exists) return [];
  const { hits } = await qdrant.facet(config.collection, { key: "source", filter: tenantFilter(tenant), limit: 100, exact: true });
  return hits.map((h) => ({ name: String(h.value), chunks: h.count }));
}

app.get("/documents", who, async (_req, res) => {
  res.json({ documents: await listDocuments(caller(res).tenant) });
});

/** At most this many files get a guide, so a tenant with many files can't trigger a burst of model calls. */
const MAX_GUIDES = 12;

app.get("/documents/guide", who, async (_req, res) => {
  const { tenant } = caller(res);
  const docs = (await listDocuments(tenant)).slice(0, MAX_GUIDES);
  const guides = await Promise.all(docs.map((d) => getDocGuide(redis, tenant, d.name).catch(() => null)));
  res.json({ guides: guides.filter((g) => g !== null) });
});

/** The job, if it exists AND was created by this caller's key. Anything else looks like "not found". */
async function getOwnedJob<T extends { ownerKeyId: string }>(q: Queue<T>, jobId: string, who: Caller) {
  const job = (await q.getJob(jobId)) as Job<T> | undefined;
  return job && job.data.ownerKeyId === who.keyId ? job : undefined;
}

app.post("/ask", who, validateQuestion, askLimits, async (_req, res) => {
  const question = res.locals.question as string;
  const { tenant, keyId } = caller(res);
  const job = await queue.add("ask", { question, tenant, ownerKeyId: keyId }, { jobId: randomUUID() });
  res.status(202).json({ jobId: job.id, stream: `/ask/${job.id}/stream`, status: `/ask/${job.id}` });
});

app.get("/ask/:jobId", who, async (req, res) => {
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

app.get("/ask/:jobId/stream", who, async (req, res) => {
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

// Auth (a key is required: public visitors can't upload) and rate limit run BEFORE multer, so rejected callers never get a file written to disk.
app.post("/index", auth, rateLimit(redis, "upload", UPLOADS_PER_HOUR, 3600), upload.single("file"), async (req, res) => {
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

// The web UI. Served after the API routes, so it can never shadow one.
if (existsSync(WEB_DIST)) app.use(express.static(WEB_DIST));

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
