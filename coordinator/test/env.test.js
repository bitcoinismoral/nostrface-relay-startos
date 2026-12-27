import assert from "node:assert/strict";
import test from "node:test";

import { loadEnv, onionBase, withScheme } from "../src/env.js";

const secret = "01".repeat(32);

test("onionBase accepts only onion origins and maps WebSocket schemes", () => {
  assert.equal(onionBase("ws://example.onion"), "http://example.onion");
  assert.equal(onionBase("wss://example.onion:8080"), "https://example.onion:8080");
  assert.equal(onionBase("http://example.onion/path"), "http://example.onion");
  assert.equal(onionBase("https://example.com"), null);
  assert.equal(onionBase("http://example.onion.evil.com"), null);
  assert.equal(onionBase("file://example.onion/tmp/key"), null);
  assert.equal(onionBase("not a URL"), null);
});

test("withScheme adds only the missing HTTP scheme", () => {
  assert.equal(withScheme("gitea:3000/"), "http://gitea:3000");
  assert.equal(withScheme("http://gitea:3000"), "http://gitea:3000");
  assert.equal(withScheme(""), null);
});

test("loadEnv withholds listings for a non-onion public URL and trims the token", () => {
  const env = loadEnv({
    NF_SECRET_KEY: secret,
    NF_PUBLIC_URL: "https://example.com",
    GITEA_URL: "gitea:3000",
    GITEA_TOKEN: "  test-token  ",
  });
  assert.equal(env.publicBase, null);
  assert.equal(env.giteaUrl, "http://gitea:3000");
  assert.equal(env.giteaToken, "test-token");
});
