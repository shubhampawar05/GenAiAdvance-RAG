/**
 * Shared indexing steps: load → chunk → embed → store.
 * Used by the CLI (`npm run index`, whole docs/ folder) and by the indexing worker (one uploaded file).
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { PDFParse } from "pdf-parse";
import { config } from "../config.js";
import { embed } from "../lib/openai.js";
import { qdrant, ensureCollection, deleteOldVersions, type ChunkPayload } from "../lib/qdrant.js";

export const SUPPORTED_EXTENSIONS = [".pdf", ".md", ".txt"];
const UPSERT_BATCH_SIZE = 256; // ~8 MB per request with 1536-dim vectors, well under Qdrant's 32 MB limit

export interface LoadedPage {
  text: string;
  source: string;
  page?: number;
}

/** Read one file. `source` is the name stored with each chunk (shown as the citation). */
export async function loadFile(filePath: string, source = path.basename(filePath)): Promise<LoadedPage[]> {
  const ext = path.extname(source).toLowerCase();
  if (ext === ".pdf") {
    const parser = new PDFParse({ data: await readFile(filePath) });
    try {
      const result = await parser.getText();
      return result.pages.filter((p) => p.text.trim()).map((p) => ({ text: p.text, source, page: p.num }));
    } finally {
      await parser.destroy();
    }
  }
  if (ext === ".md" || ext === ".txt") {
    const text = await readFile(filePath, "utf8");
    return text.trim() ? [{ text, source }] : [];
  }
  throw new Error(`Unsupported file type "${ext}" (supported: ${SUPPORTED_EXTENSIONS.join(", ")})`);
}

export async function chunkPages(pages: LoadedPage[], tenant: string): Promise<ChunkPayload[]> {
  const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000, chunkOverlap: 200 });
  const chunks: ChunkPayload[] = [];
  for (const page of pages) {
    const pieces = await splitter.splitText(page.text);
    pieces.forEach((text, i) => chunks.push({ text, source: page.source, page: page.page, chunkIndex: i, tenant }));
  }
  return chunks;
}

export interface StoreOptions {
  /** Drop and recreate the whole collection first (all tenants!). CLI only. */
  fresh?: boolean;
  /** After storing, delete this tenant's older chunks of these files, so re-uploading a file replaces it. */
  replaceSources?: string[];
}

/**
 * Embed chunks and upsert them, then remove older versions of the same files.
 * New chunks are written BEFORE old ones are deleted, so a failure midway never loses a file.
 * All chunks must belong to one tenant. Returns how many chunks were stored.
 */
export async function storeChunks(chunks: ChunkPayload[], { fresh = false, replaceSources = [] }: StoreOptions = {}) {
  if (chunks.length === 0) return 0;
  const tenant = chunks[0].tenant;
  if (chunks.some((c) => c.tenant !== tenant)) throw new Error("storeChunks: all chunks must belong to one tenant");
  const indexRun = randomUUID();
  const vectors = await embed(chunks.map((c) => c.text));
  await ensureCollection(vectors[0].length, fresh);
  const points = chunks.map((payload, i) => ({ id: randomUUID(), vector: vectors[i], payload: { ...payload, indexRun } }));
  // Qdrant rejects request bodies over 32 MB. A 1536-dim vector is ~30 KB as JSON, so send a few hundred at a time.
  for (let i = 0; i < points.length; i += UPSERT_BATCH_SIZE) {
    await qdrant.upsert(config.collection, { wait: true, points: points.slice(i, i + UPSERT_BATCH_SIZE) });
  }
  // If a batch above failed, we never get here: the old version stays, and a retry's deleteOldVersions also
  // removes this run's partial chunks (they have a different indexRun).
  await deleteOldVersions(tenant, replaceSources, indexRun);
  return chunks.length;
}

export interface IndexFileResult {
  source: string;
  pages: number;
  chunks: number;
}

/** Full pipeline for one file. Re-indexing a file with the same name (same tenant) replaces its old chunks. */
export async function indexFile(filePath: string, tenant: string, source = path.basename(filePath)): Promise<IndexFileResult> {
  const pages = await loadFile(filePath, source);
  const chunks = await chunkPages(pages, tenant);
  const stored = await storeChunks(chunks, { replaceSources: [source] });
  return { source, pages: pages.length, chunks: stored };
}
