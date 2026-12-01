import { test } from "node:test";
import assert from "node:assert/strict";
import { reciprocalRankFusion } from "./rrf.js";

const list = (name: string, ids: string[]) => ({ name, results: ids.map((id) => ({ id, item: id })) });

test("doc found by many lists beats a doc that is #1 in only one", () => {
  const fused = reciprocalRankFusion([
    list("a", ["solo", "common"]),
    list("b", ["x", "common"]),
    list("c", ["y", "common"]),
  ]);
  assert.equal(fused[0].id, "common");
  assert.equal(fused[0].foundBy.length, 3);
});

test("scores follow 1/(k+rank) and duplicates are merged", () => {
  const fused = reciprocalRankFusion([list("a", ["d1", "d2"]), list("b", ["d2"])], 60);
  const d2 = fused.find((f) => f.id === "d2")!;
  assert.ok(Math.abs(d2.rrfScore - (1 / 62 + 1 / 61)) < 1e-12);
  assert.equal(fused.length, 2);
});
