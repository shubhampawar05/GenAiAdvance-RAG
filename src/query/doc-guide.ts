/**
 * Document guide: a short summary, the main topics and a few sample questions for each indexed file, so a
 * visitor knows what the documents cover and what to ask.
 *
 * Built lazily the first time someone asks for it: we sample a handful of the file's chunks from Qdrant and send
 * them to the small model once. The result is cached in Redis under the file's indexRun, so re-indexing the file
 * produces a fresh guide automatically and the old one simply expires.
 *
 * Cost: one small-model call per file per index run, shared by every visitor.
 */
import { z } from "zod";
import type { Redis } from "ioredis";
import { askStructured } from "../lib/llm.js";
import { qdrant, type ChunkPayload } from "../lib/qdrant.js";
import { config } from "../config.js";

const TTL_SECONDS = 30 * 24 * 3600;
const SAMPLE_POOL = 40; // chunks fetched (point ids are random UUIDs, so this is a spread-out sample)
const SAMPLE_USED = 10; // chunks sent to the model
const EXCERPT_CHARS = 700;

export interface DocGuide {
  name: string;
  summary: string;
  topics: string[];
  questions: string[];
}

const GuideSchema = z.object({
  summary: z.string().describe("1 or 2 plain sentences: what this document is and what it covers"),
  topics: z.array(z.string()).describe("4 to 6 short topic names, 1 to 4 words each"),
  questions: z.array(z.string()).describe("3 short questions a reader could ask, each answerable from the excerpts"),
});

const GUIDE_PROMPT = `You write a short guide to a document for people about to ask questions about it.
You get the file name and excerpts from across the document.
- summary: 1 or 2 plain sentences saying what the document is and what it covers. No marketing language.
- topics: 4 to 6 short topic names that appear in the excerpts.
- questions: 3 short, specific questions (under 12 words) that the excerpts clearly answer. Vary them across topics.
Only use what is in the excerpts. Do not invent topics.`;

function fileFilter(tenant: string, source: string) {
  return {
    must: [
      { key: "tenant", match: { value: tenant } },
      { key: "source", match: { value: source } },
    ],
  };
}

async function buildGuide(tenant: string, source: string, chunks: ChunkPayload[]): Promise<DocGuide> {
  const sample = chunks
    .slice(0, SAMPLE_USED)
    .sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.chunkIndex - b.chunkIndex)
    .map((c, i) => `[${i + 1}]${c.page ? ` (page ${c.page})` : ""} ${c.text.slice(0, EXCERPT_CHARS)}`)
    .join("\n\n");
  const g = await askStructured(GUIDE_PROMPT, `File: ${source}\n\nExcerpts:\n${sample}`, GuideSchema, "doc_guide");
  return { name: source, summary: g.summary.trim(), topics: g.topics.slice(0, 6), questions: g.questions.slice(0, 3) };
}

// One process serves every visitor: share an in-flight build instead of paying for it twice.
const building = new Map<string, Promise<DocGuide | null>>();

export async function getDocGuide(redis: Redis, tenant: string, source: string): Promise<DocGuide | null> {
  const { points } = await qdrant.scroll(config.collection, {
    filter: fileFilter(tenant, source),
    limit: SAMPLE_POOL,
    with_payload: true,
    with_vector: false,
  });
  const chunks = points.map((p) => p.payload as unknown as ChunkPayload).filter((c) => c?.text);
  if (chunks.length === 0) return null;

  const run = chunks[0].indexRun ?? "none";
  const key = `doc-guide:${tenant}:${run}:${source}`;
  const cached = await redis.get(key).catch(() => null);
  if (cached) return JSON.parse(cached) as DocGuide;

  let pending = building.get(key);
  if (!pending) {
    pending = buildGuide(tenant, source, chunks)
      .then(async (guide) => {
        await redis.set(key, JSON.stringify(guide), "EX", TTL_SECONDS).catch(() => {});
        return guide;
      })
      .catch(() => null)
      .finally(() => building.delete(key));
    building.set(key, pending);
  }
  return pending;
}
