/**
 * API-key auth + per-key rate limits for the HTTP API.
 *
 * Keys come from the API_KEYS env var: comma-separated `key:tenant:role` entries, e.g.
 *   API_KEYS=k_9f3…:acme:admin,k_77a…:acme:reader,k_c01…:globex:admin
 *
 *   key    — the secret the client sends as `Authorization: Bearer <key>` (min 24 chars)
 *   tenant — whose documents this key can search/upload (letters, digits, - and _)
 *   role   — "admin" can ask + upload, "reader" can only ask
 *
 * Only a SHA-256 hash of each key is kept in memory. Lookups go by hash, so the raw key is never compared
 * character by character (no timing leak) and never logged — logs use `keyId`, a short prefix of the hash.
 */
import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { Redis } from "ioredis";

export type Role = "admin" | "reader";

export interface Caller {
  keyId: string; // safe-to-log id of the API key ("public" for anonymous demo visitors)
  tenant: string;
  role: Role;
  isPublic: boolean; // anonymous demo visitor (no key)
}

/** Owner id shared by all anonymous demo visitors. Their jobs stay private only through unguessable UUIDs. */
export const PUBLIC_KEY_ID = "public";

const MIN_KEY_LENGTH = 24;
const TENANT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Parse API_KEYS. Throws on any malformed entry, so a typo fails at startup instead of locking users out silently. */
export function parseApiKeys(raw: string | undefined): Map<string, Caller> {
  const keys = new Map<string, Caller>();
  for (const entry of (raw ?? "").split(",").map((e) => e.trim()).filter(Boolean)) {
    const [key, tenant, role, ...rest] = entry.split(":");
    const where = `API_KEYS entry #${keys.size + 1}`;
    if (rest.length || !key || !tenant || !role) throw new Error(`${where}: expected key:tenant:role`);
    if (key.length < MIN_KEY_LENGTH) throw new Error(`${where}: key must be at least ${MIN_KEY_LENGTH} characters`);
    if (!TENANT_PATTERN.test(tenant)) throw new Error(`${where}: tenant may only contain letters, digits, - and _`);
    if (role !== "admin" && role !== "reader") throw new Error(`${where}: role must be "admin" or "reader"`);
    const hash = hashKey(key);
    if (keys.has(hash)) throw new Error(`${where}: duplicate key`);
    keys.set(hash, { keyId: hash.slice(0, 12), tenant, role, isPublic: false });
  }
  return keys;
}

/** Read the key from `Authorization: Bearer <key>` (or `X-API-Key: <key>`). */
export function extractKey(req: Request): string | undefined {
  const auth = req.header("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return req.header("x-api-key")?.trim() || undefined;
}

export function caller(res: Response): Caller {
  return res.locals.caller as Caller;
}

export function requireApiKey(keys: Map<string, Caller>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = extractKey(req);
    const found = key ? keys.get(hashKey(key)) : undefined;
    if (!found) {
      res.status(401).set("WWW-Authenticate", "Bearer").json({ error: "Missing or invalid API key" });
      return;
    }
    res.locals.caller = found;
    next();
  };
}

/**
 * Like requireApiKey, but a request WITHOUT a key is let in as an anonymous reader of `publicTenant` (the demo).
 * A request with a WRONG key is still rejected, so typos don't silently downgrade an admin to a visitor.
 * With no publicTenant configured this behaves exactly like requireApiKey.
 */
export function identify(keys: Map<string, Caller>, publicTenant: string | undefined) {
  const strict = requireApiKey(keys);
  return (req: Request, res: Response, next: NextFunction) => {
    if (publicTenant && !extractKey(req)) {
      res.locals.caller = { keyId: PUBLIC_KEY_ID, tenant: publicTenant, role: "reader", isPublic: true } satisfies Caller;
      return next();
    }
    strict(req, res, next);
  };
}

export function requireRole(role: Role) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (caller(res).role !== role) {
      res.status(403).json({ error: `This API key can't do that (needs role "${role}")` });
      return;
    }
    next();
  };
}

/**
 * Fixed-window rate limit per API key, stored in Redis so it holds across several API servers.
 * `name` separates budgets (asking and uploading are limited independently).
 */
export function rateLimit(
  redis: Redis,
  name: string,
  max: number,
  windowSeconds: number,
  bucket: (req: Request, res: Response) => string = (_req, res) => caller(res).keyId,
  message?: string, // shown instead of the default "try again in Ns"
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const window = Math.floor(Date.now() / 1000 / windowSeconds);
    const key = `ratelimit:${name}:${bucket(req, res)}:${window}`;
    const [[, count]] = (await redis.multi().incr(key).expire(key, windowSeconds).exec()) as [[unknown, number]];
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(Math.max(0, max - count)));
    if (count > max) {
      const retryAfter = (window + 1) * windowSeconds - Math.floor(Date.now() / 1000);
      res.status(429).set("Retry-After", String(retryAfter)).json({ error: message ?? `Rate limit reached, try again in ${retryAfter}s` });
      return;
    }
    next();
  };
}
