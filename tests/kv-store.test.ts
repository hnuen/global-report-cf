import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { unwrapLegacy, kvMGet, kvMSet, kvListRange } from "../src/lib/kv.ts";

test("legacy {value, ex} wrappers written by the old Upstash SET calls are unwrapped", () => {
  assert.equal(unwrapLegacy(JSON.stringify({ value: "[1,2]", ex: 2592000 })), "[1,2]");
  assert.equal(unwrapLegacy(JSON.stringify({ value: "2026-11-30T00:00:00Z" })), "2026-11-30T00:00:00Z");
});

test("real JSON objects and plain values are left alone", () => {
  const override = JSON.stringify({ value: "x", programId: "iran" });
  assert.equal(unwrapLegacy(override), override);
  assert.equal(unwrapLegacy(JSON.stringify({ value: 5, ex: 1 })), JSON.stringify({ value: 5, ex: 1 }));
  assert.equal(unwrapLegacy("[1,2,3]"), "[1,2,3]");
  assert.equal(unwrapLegacy("{not json"), "{not json");
  assert.equal(unwrapLegacy(null), null);
});

test("without D1, kv writes use the correct Upstash command shape (SET key value EX ttl)", async () => {
  const calls: unknown[] = [];
  const realFetch = globalThis.fetch;
  process.env.UPSTASH_REDIS_REST_URL = "https://upstash.example";
  process.env.UPSTASH_REDIS_REST_TOKEN = "t";
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push(body);
    return new Response(JSON.stringify(body.map(() => ({ result: JSON.stringify({ value: "[\"a\"]", ex: 9 }) }))));
  }) as typeof fetch;
  try {
    await kvMSet([{ key: "k", value: "v" }], { ttlSeconds: 60 });
    assert.deepEqual(calls[0], [["SET", "k", "v", "EX", 60]]);
    const [value] = await kvMGet(["app:penalties-extra:v1"]);
    assert.equal(value, "[\"a\"]");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});

test("kv list range is safe with no storage configured", async () => {
  assert.deepEqual(await kvListRange("ofac-history-v1:iran"), []);
});

test("app data modules no longer talk to Upstash directly", () => {
  for (const file of [
    "src/lib/article-library.ts",
    "src/lib/article-cache.ts",
    "src/lib/fincen-fetcher.ts",
    "src/lib/penalties-fetcher.ts",
    "src/lib/news-link-resolver.ts",
    "app/api/ofac-update/route.ts",
    "app/api/admin/purge-library/route.ts",
  ]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /UPSTASH_REDIS_REST|KV_REST_API/, file);
    assert.match(source, /(\.\/|lib\/)kv(\.ts)?"/, file);
  }
});
