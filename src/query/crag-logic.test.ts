import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldRetry, pickBest, nextSearchTexts, clampScore, DEFAULT_LOOP, type Attempt } from "./crag-logic.js";

const attempt = (n: number, score: number): Attempt => ({
  attempt: n,
  answer: `answer ${n}`,
  verdict: { score, whatWentWrong: "", missingInfo: "", keywords: [] },
  searchTextCount: 8,
  scoreChange: null,
});

test("passing score stops the loop", () => {
  assert.equal(shouldRetry([attempt(1, 6)], DEFAULT_LOOP), false);
});

test("failing score retries until maxRetries (3) is used up", () => {
  assert.equal(shouldRetry([attempt(1, 3)], DEFAULT_LOOP), true);
  assert.equal(shouldRetry([attempt(1, 3), attempt(2, 4), attempt(3, 4)], DEFAULT_LOOP), true);
  assert.equal(shouldRetry([attempt(1, 3), attempt(2, 4), attempt(3, 4), attempt(4, 5)], DEFAULT_LOOP), false);
});

test("best attempt is the highest score, earliest on ties", () => {
  assert.equal(pickBest([attempt(1, 4), attempt(2, 7), attempt(3, 7)]).attempt, 2);
});

test("keywords are added once, without duplicating existing search texts", () => {
  const next = nextSearchTexts([{ kind: "original", text: "What is TDZ?" }], {
    score: 3,
    whatWentWrong: "",
    missingInfo: "",
    keywords: ["temporal dead zone", "What is TDZ?", "Temporal Dead Zone ", "let hoisting"],
  });
  assert.deepEqual(next.map((s) => s.text), ["What is TDZ?", "temporal dead zone", "let hoisting"]);
});

test("scores are clamped to 1..10 integers", () => {
  assert.deepEqual([clampScore(0), clampScore(6.4), clampScore(12)], [1, 6, 10]);
});
