/**
 * CLI: index every supported file in docs/.
 *   npm run index             → add/replace these files' chunks
 *   npm run index -- --fresh  → wipe the whole collection first (ALL tenants)
 * Chunks are stored for the tenant in DEFAULT_TENANT (default "default").
 * To index one file through the API instead, use `npm run upload -- path/to/file.pdf`.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { qdrant } from "../lib/qdrant.js";
import { invalidateTenant } from "../query/answer-cache.js";
import { Redis } from "ioredis";
import { SUPPORTED_EXTENSIONS, chunkPages, loadFile, storeChunks, type LoadedPage } from "./indexer.js";

const DOCS_DIR = path.resolve("docs");

async function main() {
  const fresh = process.argv.includes("--fresh");
  const tenant = config.defaultTenant;

  console.log(`1. Loading documents from ${DOCS_DIR}`);
  const pages: LoadedPage[] = [];
  const sources: string[] = [];
  for (const file of await readdir(DOCS_DIR)) {
    if (!SUPPORTED_EXTENSIONS.includes(path.extname(file).toLowerCase())) {
      console.log(`  skipping ${file} (unsupported type)`);
      continue;
    }
    const filePages = await loadFile(path.join(DOCS_DIR, file), file);
    if (filePages.length === 0) {
      console.log(`  ⚠️  skipping ${file}: no readable text (a scanned PDF needs OCR, which isn't supported yet)`);
      continue;
    }
    pages.push(...filePages);
    sources.push(file);
  }
  console.log(`   → ${pages.length} pages/files`);
  if (pages.length === 0) return console.log("Nothing to index. Put .pdf/.md/.txt files in docs/");

  console.log("2. Chunking");
  const chunks = await chunkPages(pages, tenant);
  console.log(`   → ${chunks.length} chunks`);

  console.log(`3. Embedding with ${config.models.embedding} and storing in "${config.collection}" for tenant "${tenant}"`);
  await storeChunks(chunks, { fresh, replaceSources: fresh ? [] : sources });

  const { count } = await qdrant.count(config.collection);
  console.log(`✅ Done. Collection now holds ${count} chunks.`);

  // Cached answers were based on the old documents. Best effort: indexing still succeeded if Redis is down.
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3000 }); // fail fast, never hang
  await invalidateTenant(redis, tenant).catch(() => console.log("   (answer cache not cleared: Redis unreachable)"));
  redis.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
