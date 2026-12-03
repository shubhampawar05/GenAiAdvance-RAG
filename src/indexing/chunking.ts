/**
 * STRUCTURE-AWARE CHUNKING (pure functions, no API calls, unit-tested in chunking.test.ts)
 *
 *   pages of one file ──join──► one text + page map ──split on headings──► sections ──split by tokens──► chunks
 *
 * Why not just "cut every 1000 characters"?
 * - A chunk like "this defaults to true" means nothing without its heading. Each chunk keeps its section path
 *   ("Event Loop > Microtasks"), and that path is embedded together with the text (see embeddingText).
 * - PDF pages are joined BEFORE splitting, so a paragraph that runs over a page break stays in one chunk.
 *   Each chunk records the page it starts on and the page it ends on, so citations still point to the right page.
 * - Sizes are measured in tokens (what the models actually see), not characters.
 *
 * Headings come from Markdown (`#`…`######`). pdf-parse gives no headings, so PDF and text files get no section
 * path yet; a layout-aware PDF parser is the next step for those.
 */
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { getEncoding } from "js-tiktoken";
import type { ChunkPayload } from "../lib/qdrant.js";

export const CHUNK_TOKENS = 400; // max tokens per chunk
export const CHUNK_OVERLAP_TOKENS = 60; // tokens repeated between neighbouring chunks of one section
export const SECTION_SEPARATOR = " > ";

// cl100k_base is the tokenizer of OpenAI's text-embedding-3 models.
const encoder = getEncoding("cl100k_base");
export const countTokens = (text: string) => encoder.encode(text).length;

export interface LoadedPage {
  text: string;
  source: string;
  page?: number;
}

/** One file as a single text, with the offset where each page starts (empty for files without pages). */
export interface JoinedDocument {
  source: string;
  text: string;
  pageStarts: { page: number; offset: number }[];
}

export function joinPages(pages: LoadedPage[]): JoinedDocument {
  let text = "";
  const pageStarts: JoinedDocument["pageStarts"] = [];
  for (const p of pages) {
    if (text) text += "\n"; // a page break is not necessarily a paragraph break
    if (p.page !== undefined) pageStarts.push({ page: p.page, offset: text.length });
    text += p.text;
  }
  return { source: pages[0]?.source ?? "", text, pageStarts };
}

/** Page that contains character `offset`, or undefined for files without pages. */
export function pageAt(pageStarts: JoinedDocument["pageStarts"], offset: number): number | undefined {
  let page: number | undefined;
  for (const p of pageStarts) {
    if (p.offset > offset) break;
    page = p.page;
  }
  return page;
}

export interface Section {
  path: string[]; // headings from the top level down, e.g. ["Node.js Notes", "Event Loop"]
  body: string; // text under the heading, up to the next heading (heading line itself excluded)
  offset: number; // where `body` starts in the document text
}

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const FENCE = /^[ \t]*(```|~~~)/;

/** Split Markdown into sections at its headings. `#` lines inside code blocks are not headings. */
export function splitMarkdownSections(text: string): Section[] {
  const sections: Section[] = [];
  const stack: { level: number; title: string }[] = [];
  let bodyStart = 0;
  let path: string[] = [];
  let inFence = false;

  const close = (end: number) => {
    const body = text.slice(bodyStart, end);
    if (body.trim()) sections.push({ path, body, offset: bodyStart });
  };

  let lineStart = 0;
  while (lineStart <= text.length) {
    const nl = text.indexOf("\n", lineStart);
    const lineEnd = nl === -1 ? text.length : nl;
    const line = text.slice(lineStart, lineEnd);
    if (FENCE.test(line)) inFence = !inFence;
    const m = inFence ? null : HEADING.exec(line);
    if (m) {
      close(lineStart);
      const level = m[1].length;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, title: m[2].trim() });
      path = stack.map((h) => h.title);
      bodyStart = Math.min(lineEnd + 1, text.length);
    }
    if (nl === -1) break;
    lineStart = nl + 1;
  }
  close(text.length);
  return sections;
}

function splitterFor(markdown: boolean) {
  const options = { chunkSize: CHUNK_TOKENS, chunkOverlap: CHUNK_OVERLAP_TOKENS, lengthFunction: countTokens };
  // The Markdown splitter prefers breaking between code blocks, lists and paragraphs over mid-paragraph.
  return markdown
    ? RecursiveCharacterTextSplitter.fromLanguage("markdown", options)
    : new RecursiveCharacterTextSplitter(options);
}

/** Chunk one file. `chunkIndex` counts across the whole file, in reading order. */
export async function chunkDocument(pages: LoadedPage[], tenant: string): Promise<ChunkPayload[]> {
  const doc = joinPages(pages);
  if (!doc.text.trim()) return [];
  const markdown = doc.source.toLowerCase().endsWith(".md");
  const sections = markdown ? splitMarkdownSections(doc.text) : [{ path: [], body: doc.text, offset: 0 }];
  const splitter = splitterFor(markdown);

  const chunks: ChunkPayload[] = [];
  for (const section of sections) {
    const pieces = await splitter.splitText(section.body);
    let cursor = 0;
    for (const piece of pieces) {
      // Find where the piece sits in the section, to map it to pages. The splitter trims pieces, so they are
      // substrings of the body; the fallbacks only guard against that ever changing.
      let at = section.body.indexOf(piece, cursor);
      if (at === -1) at = section.body.indexOf(piece.slice(0, 40), cursor);
      if (at === -1) at = cursor;
      cursor = at + 1; // pieces overlap, so the next one may start before this one ends

      const start = section.offset + at;
      const page = pageAt(doc.pageStarts, start);
      const pageEnd = pageAt(doc.pageStarts, start + piece.length - 1);
      chunks.push({
        text: piece,
        source: doc.source,
        ...(page !== undefined && { page }),
        ...(pageEnd !== undefined && pageEnd !== page && { pageEnd }),
        ...(section.path.length > 0 && { section: section.path.join(SECTION_SEPARATOR) }),
        chunkIndex: chunks.length,
        tenant,
      });
    }
  }
  return chunks;
}

/** "nodejs-notes.md" → "nodejs notes": a file name reads better as a title in the embedded header. */
export function documentTitle(source: string): string {
  return source.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || source;
}

/**
 * The text that gets EMBEDDED for a chunk: its document and section first, then the chunk itself.
 * "Defaults to 10 days" alone matches nothing; under "Leave Policy > Sick Leave" it matches "sick leave days".
 * Only the vector sees this header. The stored `text` stays the plain passage shown to the model and the user.
 */
export function embeddingText(chunk: Pick<ChunkPayload, "text" | "source" | "section">): string {
  const header = [`Document: ${documentTitle(chunk.source)}`];
  if (chunk.section) header.push(`Section: ${chunk.section}`);
  return `${header.join("\n")}\n\n${chunk.text}`;
}
