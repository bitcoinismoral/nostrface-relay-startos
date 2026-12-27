import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { cachedJson, readJson, writeJson } from "../src/state.js";
import { DownloadStats } from "../src/stats.js";

test("JSON state writes are readable and cached values refresh after replacement", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "nostrface-state-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "nested", "state.json");
  writeJson(file, { value: 1 });
  const cached = cachedJson(file, {});
  assert.deepEqual(cached(), { value: 1 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  writeJson(file, { value: 2 });
  assert.deepEqual(cached(), { value: 2 });
  assert.deepEqual(readJson(file, {}), { value: 2 });
});

test("download statistics store aggregate totals, not request metadata", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "nostrface-stats-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "stats.json");
  const stats = new DownloadStats(file);
  stats.addBytes("listing-key", 1234);
  stats.addTorrent("listing-key");
  stats.flush();

  const saved = readJson(file, {});
  const entry = saved.listings["listing-key"];
  assert.equal(entry.bytes, 1234);
  assert.equal(entry.torrents, 1);
  assert.equal(Object.values(entry.days).reduce((sum, n) => sum + n, 0), 1234);
  assert.deepEqual(Object.keys(entry).sort(), ["bytes", "days", "last", "torrents"]);
});
