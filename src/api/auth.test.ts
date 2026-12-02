import { test } from "node:test";
import assert from "node:assert/strict";
import { hashKey, parseApiKeys } from "./auth.js";

const K1 = "k_aaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const K2 = "k_bbbbbbbbbbbbbbbbbbbbbbbbbbbb";

test("parses key:tenant entries and stores only hashes", () => {
  const keys = parseApiKeys(` ${K1}:acme , ${K2}:globex `);
  assert.equal(keys.size, 2);
  assert.deepEqual(keys.get(hashKey(K1)), { keyId: hashKey(K1).slice(0, 12), tenant: "acme", isPublic: false });
  assert.equal(keys.get(hashKey(K2))?.tenant, "globex");
  assert.ok(![...keys.keys()].includes(K1)); // raw key is not a map key
});

test("still accepts the old key:tenant:admin format", () => {
  assert.equal(parseApiKeys(`${K1}:acme:admin`).get(hashKey(K1))?.tenant, "acme");
});

test("empty or missing API_KEYS gives no keys", () => {
  assert.equal(parseApiKeys(undefined).size, 0);
  assert.equal(parseApiKeys(" , ").size, 0);
});

test("rejects malformed entries at startup", () => {
  assert.throws(() => parseApiKeys("short:acme"), /at least 24/);
  assert.throws(() => parseApiKeys(K1), /key:tenant/);
  assert.throws(() => parseApiKeys(`${K1}:acme:reader`), /roles were removed/); // would silently gain upload rights
  assert.throws(() => parseApiKeys(`${K1}:acme:admin:x`), /key:tenant/);
  assert.throws(() => parseApiKeys(`${K1}:ac me`), /tenant may only/);
  assert.throws(() => parseApiKeys(`${K1}:acme,${K1}:other`), /duplicate/);
});
