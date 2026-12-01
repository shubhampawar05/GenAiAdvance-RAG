import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext, buildUserMessage } from "./prompts.js";

const chunks = [
  { text: "TDZ text", source: "notes.md", chunkIndex: 0 },
  { text: "Event loop text", source: "book.pdf", page: 12, chunkIndex: 3 },
];

test("chunks are numbered from 1 with their source (and page for PDFs)", () => {
  const ctx = buildContext(chunks);
  assert.match(ctx, /\[1\] \(source: notes\.md\)\nTDZ text/);
  assert.match(ctx, /\[2\] \(source: book\.pdf, page 12\)\nEvent loop text/);
});

test("question comes after the context", () => {
  const msg = buildUserMessage("What is TDZ?", chunks);
  assert.ok(msg.indexOf("Question: What is TDZ?") > msg.indexOf("[2]"));
});
