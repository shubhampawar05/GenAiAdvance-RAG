/**
 * Answer cache for repeated questions (e.g. the demo's sample questions, asked by every visitor).
 *
 * A hit costs 0 OpenAI calls. We store the answer AND the pipeline events that produced it, and replay the events
 * with short delays, so the UI's live trace still plays out, marked as replayed from cache.
 *
 * Invalidation: each tenant has a version number that goes up whenever one of its documents is indexed. The
 * version is part of the cache key, so new documents make all older answers unreachable (they expire after 24h).
 */
import { createHash } from "node:crypto";
import type { Redis } from "ioredis";
import type { AskEvent, AskResult } from "./ask-guarded.js";

const TTL_SECONDS = 24 * 3600;

export interface CachedAnswer {
  events: AskEvent[];
  result: AskResult;
}

/** Same question modulo case, whitespace and trailing punctuation → same key. */
export function normalizeQuestion(q: string): string {
  return q.toLowerCase().replace(/\s+/g, " ").replace(/[\s?.!]+$/, "").trim();
}

const versionKey = (tenant: string) => `answer-cache:version:${tenant}`;

async function cacheKey(redis: Redis, tenant: string, question: string) {
  const version = (await redis.get(versionKey(tenant))) ?? "0";
  const hash = createHash("sha256").update(normalizeQuestion(question)).digest("hex");
  return `answer-cache:${tenant}:${version}:${hash}`;
}

export async function getCachedAnswer(redis: Redis, tenant: string, question: string): Promise<CachedAnswer | null> {
  const raw = await redis.get(await cacheKey(redis, tenant, question));
  return raw ? (JSON.parse(raw) as CachedAnswer) : null;
}

/** Only answers worth repeating are cached: answered, passed the judge, and nothing masked or redacted. */
export async function cacheAnswer(redis: Redis, tenant: string, question: string, entry: CachedAnswer) {
  const r = entry.result;
  if (r.status !== "answered" || !r.passed || r.piiMasked.length || r.redacted.length) return;
  await redis.set(await cacheKey(redis, tenant, question), JSON.stringify(entry), "EX", TTL_SECONDS);
}

/** Call after a tenant's documents change. */
export async function invalidateTenant(redis: Redis, tenant: string) {
  await redis.incr(versionKey(tenant));
}
