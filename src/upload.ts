/**
 * Upload a file to the API for indexing and wait until a worker has indexed it.
 *   npm run upload -- path/to/file.pdf
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";

const BASE = process.env.API_URL ?? "http://localhost:3000";
const API_KEY = process.env.API_KEY;
if (!API_KEY) {
  console.error("Set API_KEY (one of the keys in API_KEYS) in .env or the environment");
  process.exit(1);
}
const AUTH = { authorization: `Bearer ${API_KEY}` };
const filePath = process.argv[2];
if (!filePath) {
  console.error("Usage: npm run upload -- path/to/file.pdf");
  process.exit(1);
}

const form = new FormData();
form.append("file", new Blob([await readFile(filePath)]), path.basename(filePath));
const res = await fetch(`${BASE}/index`, { method: "POST", body: form, headers: AUTH });
const body = (await res.json()) as { jobId?: string; error?: string };
if (!res.ok || !body.jobId) {
  console.error(`❌ upload rejected (${res.status}): ${body.error}`);
  process.exit(1);
}
console.log(`📤 uploaded ${path.basename(filePath)} → index job ${body.jobId}`);

// Indexing has no live progress events, so poll every second.
while (true) {
  await new Promise((r) => setTimeout(r, 1000));
  const job = (await (await fetch(`${BASE}/index/${body.jobId}`, { headers: AUTH })).json()) as {
    state: string; attemptsMade: number; result: { chunks: number; pages: number } | null; error: string | null;
  };
  if (job.state === "completed") {
    console.log(`✅ indexed: ${job.result!.chunks} chunks from ${job.result!.pages} pages`);
    break;
  }
  if (job.state === "failed") {
    console.error(`❌ indexing failed: ${job.error}`);
    process.exit(1);
  }
  console.log(`   ${job.state}${job.attemptsMade ? ` (retry ${job.attemptsMade})` : ""}…`);
}
