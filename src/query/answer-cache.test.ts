import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeQuestion } from "./answer-cache.js";

test("questions differing only in case, spacing or trailing punctuation share a cache entry", () => {
  const a = normalizeQuestion("What is a connectionless service?");
  assert.equal(normalizeQuestion("  what is a   connectionless service "), a);
  assert.equal(normalizeQuestion("WHAT IS A CONNECTIONLESS SERVICE?!"), a);
  assert.notEqual(normalizeQuestion("What is a connection-oriented service?"), a);
});
