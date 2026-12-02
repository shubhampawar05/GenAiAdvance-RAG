import { test } from "node:test";
import assert from "node:assert/strict";
import { hashKey, parseApiKeys } from "./auth.js";

const K1 = "k_aaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const K2 = "k_bbbbbbbbbbbbbbbbbbbbbbbbbbbb";

test("parses key:tenant:role entries and stores only hashes", () => {
  const keys = parseApiKeys(` ${K1}:acme:admin , ${K2}:globex:reader `);
  assert.equal(keys.size, 2);
  assert.deepEqual(keys.get(hashKey(K1)), { keyId: hashKey(K1).slice(0, 12), tenant: "acme", role: "admin", isPublic: false });
  assert.equal(keys.get(hashKey(K2))?.role, "reader");
  assert.ok(![...keys.keys()].includes(K1)); // raw key is not a map key
});

test("empty or missing API_KEYS gives no keys", () => {
  assert.equal(parseApiKeys(undefined).size, 0);
  assert.equal(parseApiKeys(" , ").size, 0);
});

test("rejects malformed entries at startup", () => {
  assert.throws(() => parseApiKeys("short:acme:admin"), /at least 24/);
  assert.throws(() => parseApiKeys(`${K1}:acme`), /key:tenant:role/);
  assert.throws(() => parseApiKeys(`${K1}:acme:owner`), /role must be/);
  assert.throws(() => parseApiKeys(`${K1}:ac me:admin`), /tenant may only/);
  assert.throws(() => parseApiKeys(`${K1}:acme:admin,${K1}:other:reader`), /duplicate/);
});
