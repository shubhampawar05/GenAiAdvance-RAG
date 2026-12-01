/**
 * STEP 1 — INDEXING PIPELINE (same idea as the simple RAG)
 *
 *   docs/*.pdf|.md|.txt  →  load text  →  split into chunks  →  embed  →  store in Qdrant
 *
 * Run:  npm run index            (adds to the collection)
 *       npm run index -- --fresh (wipes the collection first)
 */
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { PDFParse } from "pdf-parse";
import { config } from "../config.js";
import { embed } from "../lib/openai.js";
import { qdrant, ensureCollection, type ChunkPayload } from "../lib/qdrant.js";

const DOCS_DIR = path.resolve("docs");

interface LoadedPage {
  text: string;
  source: string;
  page?: number;
}

// 1. LOAD — read every supported file into plain text (PDFs page by page, so we can cite pages)
async function loadDocuments(): Promise<LoadedPage[]> {
  const files = await readdir(DOCS_DIR);
  const pages: LoadedPage[] = [];

  for (const file of files) {
    const fullPath = path.join(DOCS_DIR, file);
    const ext = path.extname(file).toLowerCase();

    if (ext === ".pdf") {
      const parser = new PDFParse({ data: await readFile(fullPath) });
      const result = await parser.getText();
      await parser.destroy();
      for (const p of result.pages) {
        if (p.text.trim()) pages.push({ text: p.text, source: file, page: p.num });
      }
    } else if (ext === ".md" || ext === ".txt") {
      pages.push({ text: await readFile(fullPath, "utf8"), source: file });
    } else {
      console.log(`  skipping ${file} (unsupported type)`);
    }
  }
  return pages;
}

// 2. CHUNK — small overlapping pieces so each vector is about one idea
async function chunkDocuments(pages: LoadedPage[]): Promise<ChunkPayload[]> {
  const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000, chunkOverlap: 200 });
  const chunks: ChunkPayload[] = [];

  for (const page of pages) {
    const pieces = await splitter.splitText(page.text);
    pieces.forEach((text, i) =>
      chunks.push({ text, source: page.source, page: page.page, chunkIndex: i }),
    );
  }
  return chunks;
}

async function main() {
  const fresh = process.argv.includes("--fresh");

  console.log(`1. Loading documents from ${DOCS_DIR}`);
  const pages = await loadDocuments();
  console.log(`   → ${pages.length} pages/files`);
  if (pages.length === 0) return console.log("Nothing to index. Put .pdf/.md/.txt files in docs/");

  console.log("2. Chunking");
  const chunks = await chunkDocuments(pages);
  console.log(`   → ${chunks.length} chunks`);

  // 3. EMBED — every chunk becomes a vector of numbers
  console.log(`3. Embedding with ${config.models.embedding}`);
  const vectors = await embed(chunks.map((c) => c.text));

  // 4. STORE — vector + payload (original text and source) go into Qdrant
  console.log(`4. Storing in Qdrant collection "${config.collection}"`);
  await ensureCollection(vectors[0].length, fresh);
  await qdrant.upsert(config.collection, {
    wait: true,
    points: chunks.map((payload, i) => ({
      id: randomUUID(),
      vector: vectors[i],
      payload: { ...payload },
    })),
  });

  const { count } = await qdrant.count(config.collection);
  console.log(`✅ Done. Collection now holds ${count} chunks.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
