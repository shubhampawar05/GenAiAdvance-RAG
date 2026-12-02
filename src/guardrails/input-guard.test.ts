import { test } from "node:test";
import assert from "node:assert/strict";
import { isCovered } from "./input-guard.js";

test("relevance gate: covered only at or above the threshold", () => {
  assert.equal(isCovered(0.42, 0.3), true);
  assert.equal(isCovered(0.3, 0.3), true);
  assert.equal(isCovered(0.29, 0.3), false);
});

test("relevance gate: a tenant with no documents is never covered", () => {
  assert.equal(isCovered(null, 0.3), false);
});
