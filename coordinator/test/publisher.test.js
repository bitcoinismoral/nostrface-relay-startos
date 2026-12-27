import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Publisher } from "../src/publisher.js";
import { readJson, writeJson } from "../src/state.js";

test("mirroring waits without a Tor proxy and never falls back to a direct socket", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "nostrface-publisher-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "outbox.json");
  const event = { id: "ab".repeat(32), pubkey: "cd".repeat(32), kind: 1, content: "test", tags: [] };
  writeJson(file, [{ event, done: [], tries: 0 }]);

  const warnings = [];
  const publisher = new Publisher(
    {
      mirrorEnabled: true,
      mirrorRelays: ["wss://relay.example.com"],
      torSocks: "",
    },
    file,
    { warn: (message) => warnings.push(message) },
  );

  assert.equal(publisher.agent, null);
  assert.equal(await publisher.flushMirrors(), 1);
  assert.match(warnings.join("\n"), /waiting for the Tor proxy/);
  assert.deepEqual(readJson(file, []), [{ event, done: [], tries: 0 }]);
});
