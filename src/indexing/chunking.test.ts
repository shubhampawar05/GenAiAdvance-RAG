import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHUNK_TOKENS, chunkDocument, countTokens, documentTitle, embeddingText, joinPages, pageAt, splitMarkdownSections,
} from "./chunking.js";

test("markdown is split at headings, and each section keeps its full heading path", () => {
  const md = "# Notes\nintro\n## Event Loop\nloop text\n### Microtasks\nmicro text\n## Streams\nstream text\n";
  const sections = splitMarkdownSections(md);
  assert.deepEqual(
    sections.map((s) => [s.path.join(" > "), s.body.trim()]),
    [
      ["Notes", "intro"],
      ["Notes > Event Loop", "loop text"],
      ["Notes > Event Loop > Microtasks", "micro text"],
      ["Notes > Streams", "stream text"], // the deeper "Microtasks" heading is closed by the next "##"
    ],
  );
  for (const s of sections) assert.equal(md.slice(s.offset, s.offset + s.body.length), s.body);
});

test("# lines inside code blocks are not headings; headings with no text under them make no section", () => {
  const md = "# A\n## B\n```bash\n# install\nnpm i\n```\n";
  const sections = splitMarkdownSections(md);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].path.join(" > "), "A > B");
  assert.match(sections[0].body, /# install/);
});

test("text before the first heading gets an empty path", () => {
  assert.deepEqual(splitMarkdownSections("preface\n# A\nbody").map((s) => s.path), [[], ["A"]]);
});

test("pages are joined into one text, and offsets map back to pages", () => {
  const doc = joinPages([
    { text: "first page ends mid-", source: "b.pdf", page: 1 },
    { text: "sentence on page two", source: "b.pdf", page: 2 },
  ]);
  assert.equal(doc.text, "first page ends mid-\nsentence on page two");
  assert.equal(pageAt(doc.pageStarts, 0), 1);
  assert.equal(pageAt(doc.pageStarts, doc.text.indexOf("sentence")), 2);
  assert.equal(pageAt([], 5), undefined);
});

test("a short paragraph over a page break becomes ONE chunk with a page range", async () => {
  const chunks = await chunkDocument(
    [
      { text: "The timeout is set", source: "b.pdf", page: 4 },
      { text: "to 30 seconds by default.", source: "b.pdf", page: 5 },
    ],
    "t1",
  );
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].text, "The timeout is set\nto 30 seconds by default.");
  assert.equal(chunks[0].page, 4);
  assert.equal(chunks[0].pageEnd, 5);
  assert.equal(chunks[0].section, undefined);
});

test("long sections are split by tokens, chunks stay in reading order with the right pages", async () => {
  const para = (n: number) => `Paragraph ${n}. ` + "Some words about the topic. ".repeat(40);
  const pages = [1, 2, 3, 4].map((page) => ({ text: para(page), source: "big.pdf", page }));
  const chunks = await chunkDocument(pages, "t1");
  assert.ok(chunks.length >= 4, `expected several chunks, got ${chunks.length}`);
  for (const c of chunks) assert.ok(countTokens(c.text) <= CHUNK_TOKENS);
  assert.deepEqual(chunks.map((c) => c.chunkIndex), chunks.map((_, i) => i));
  const startPages = chunks.map((c) => c.page!);
  assert.deepEqual(startPages, [...startPages].sort((a, b) => a - b));
  assert.equal(chunks.find((c) => c.text.startsWith("Paragraph 3"))?.page, 3);
});

test("markdown chunks carry their section; a whitespace-only file gives no chunks", async () => {
  const chunks = await chunkDocument([{ text: "# Guide\n## Setup\nRun npm install.", source: "guide.md" }], "t1");
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].section, "Guide > Setup");
  assert.equal(chunks[0].text, "Run npm install.");
  assert.equal(chunks[0].page, undefined);
  assert.deepEqual(await chunkDocument([{ text: "  \n ", source: "empty.md" }], "t1"), []);
});

test("the embedded text puts the document and section above the chunk", () => {
  assert.equal(documentTitle("employee_handbook-2024.pdf"), "employee handbook 2024");
  assert.equal(
    embeddingText({ text: "Defaults to 10 days.", source: "hr-policy.md", section: "Leave > Sick Leave" }),
    "Document: hr policy\nSection: Leave > Sick Leave\n\nDefaults to 10 days.",
  );
  assert.equal(embeddingText({ text: "x", source: "a.pdf" }), "Document: a\n\nx");
});
