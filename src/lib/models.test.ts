import { test } from "node:test";
import assert from "node:assert/strict";
import { isModelGone, pickReplacement, supportedEffortFrom } from "./models.js";

const available = [
  "gpt-4o-mini", "gpt-4.1-mini", "gpt-5.4-nano", "gpt-5.4-nano-2026-03-17", "gpt-5.4-mini",
  "gpt-5.2", "gpt-5.4", "gpt-5.5", "gpt-5.5-pro", "gpt-6.2-sol", "gpt-5.10-nano",
];

test("a retired model is replaced by the newest of the same size", () => {
  assert.equal(pickReplacement("gpt-5-nano", available), "gpt-5.10-nano");
  assert.equal(pickReplacement("gpt-5-mini", available), "gpt-5.4-mini");
  assert.equal(pickReplacement("gpt-5", available), "gpt-5.5");
});

test("never moves up a size, and skips models already found retired", () => {
  assert.equal(pickReplacement("gpt-5-nano", ["gpt-5.4-mini", "gpt-5.5"]), undefined);
  assert.equal(pickReplacement("gpt-5-nano", available, new Set(["gpt-5.10-nano"])), "gpt-5.4-nano");
  assert.equal(pickReplacement("my-fine-tune", available), undefined);
});

test("recognises OpenAI's retired-model and unsupported-effort errors", () => {
  assert.ok(isModelGone({ status: 404, code: "model_not_found", message: "The model `gpt-5-nano` has been deprecated" }));
  assert.ok(!isModelGone({ status: 404, code: "not_found", message: "No such file" }));
  const effortErr = {
    status: 400,
    code: "unsupported_value",
    param: "reasoning.effort",
    message: "Unsupported value: 'minimal' is not supported with the 'gpt-5.4-nano' model. Supported values are: 'none', 'low', 'medium', and 'high'.",
  };
  assert.equal(supportedEffortFrom(effortErr), "none");
  assert.equal(supportedEffortFrom({ status: 400, code: "other" }), undefined);
});
