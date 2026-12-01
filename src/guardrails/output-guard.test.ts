import { test } from "node:test";
import assert from "node:assert/strict";
import { outputGuard } from "./output-guard.js";

test("secrets and PII quoted from documents are redacted, the rest is kept", () => {
  const r = outputGuard("Set OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz0123 and email ops@corp.com [1].");
  assert.equal(r.answer, "Set OPENAI_API_KEY=[API_KEY_1] and email [EMAIL_1] [1].");
  assert.equal(r.redacted.length, 2);
});

test("citations and normal text pass through unchanged", () => {
  const a = "let is hoisted but not initialized, so it throws a ReferenceError [1][2].";
  assert.equal(outputGuard(a).answer, a);
});
