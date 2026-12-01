import { test } from "node:test";
import assert from "node:assert/strict";
import { scanAndMask, luhnValid } from "./detectors.js";

test("emails and phone numbers are masked as PII, not rejected", () => {
  const r = scanAndMask("I am rahul@example.com, call +91 98765 43210. What is the TDZ?");
  assert.equal(r.text, "I am [EMAIL_1], call [PHONE_1]. What is the TDZ?");
  assert.equal(r.hasSecret, false);
});

test("the same value gets the same placeholder", () => {
  const r = scanAndMask("a@b.com and again a@b.com and c@d.com");
  assert.equal(r.text, "[EMAIL_1] and again [EMAIL_1] and [EMAIL_2]");
});

test("API keys and AWS keys are secrets", () => {
  const r = scanAndMask("my key is sk-proj-abcdefghijklmnopqrstuvwxyz123456 and AKIAABCDEFGHIJKLMNOP");
  assert.equal(r.hasSecret, true);
  assert.deepEqual(r.findings.map((f) => f.label), ["AWS_KEY", "API_KEY"]);
  assert.ok(!r.text.includes("sk-proj"));
});

test("only Luhn-valid numbers count as cards", () => {
  assert.equal(luhnValid("4111 1111 1111 1111"), true);
  assert.equal(luhnValid("4111 1111 1111 1112"), false);
  assert.equal(scanAndMask("card 4111-1111-1111-1111").hasSecret, true);
});

test("normal technical questions are untouched", () => {
  const q = "Why does let throw a ReferenceError before line 42 in Node 20.11.1?";
  const r = scanAndMask(q);
  assert.equal(r.text, q);
  assert.equal(r.findings.length, 0);
});

test("US-style phone numbers are masked too", () => {
  assert.equal(scanAndMask("call (555) 123-4567 now").text, "call [PHONE_1] now");
});
