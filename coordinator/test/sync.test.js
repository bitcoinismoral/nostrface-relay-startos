import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Sync } from "../src/sync.js";
import { readJson } from "../src/state.js";

const repo = (id, name, { owner = "alice", isPrivate = false } = {}) => ({
  id,
  name,
  full_name: `${owner}/${name}`,
  owner: { login: owner },
  private: isPrivate,
  default_branch: "main",
  topics: [],
});

const bareSync = () => {
  const sync = Object.create(Sync.prototype);
  sync.state = { releases: {}, repos: {}, notes: {}, mirrorSet: "" };
  sync.listings = {};
  sync.me = { login: "alice" };
  sync.save = () => {};
  sync.setBusy = () => {};
  return sync;
};

test("repository discovery excludes other owners and private repositories by default", async () => {
  const sync = bareSync();
  sync.env = { publishPrivate: false };
  sync.gitea = {
    reposWithTopic: async () => [
      repo(1, "own-public"),
      repo(2, "own-private", { isPrivate: true }),
      repo(3, "other-public", { owner: "mallory" }),
      repo(4, "other-private", { owner: "mallory", isPrivate: true }),
      { ...repo(5, "unknown-visibility"), private: undefined },
    ],
  };
  const repos = await sync.reposForTopic("nostrface");
  assert.deepEqual(repos.map((r) => r.id), [1]);
});

test("private opt-in admits only the token user's own private repositories", async () => {
  const sync = bareSync();
  sync.me = { login: "ALICE" };
  sync.env = { publishPrivate: true };
  sync.gitea = {
    reposWithTopic: async () => [
      repo(1, "own-public"),
      repo(2, "own-private", { isPrivate: true }),
      repo(3, "other-private", { owner: "mallory", isPrivate: true }),
    ],
  };
  const repos = await sync.reposForTopic("nostrface");
  assert.deepEqual(repos.map((r) => r.id), [1, 2]);
});

test("a failed release is reported without blocking the next release", async () => {
  const sync = bareSync();
  const source = repo(1, "models");
  sync.env = { topicReleases: "nostrface" };
  sync.gitea = {
    reposWithTopic: async () => [source],
    releases: async () => [
      { id: 2, tag_name: "v2", name: "good", assets: [{ id: 2, size: 2, name: "good.gguf" }] },
      { id: 1, tag_name: "v1", name: "bad", assets: [{ id: 1, size: 1, name: "bad.gguf" }] },
    ],
    tagCommit: async () => "ab".repeat(20),
    listingMeta: async () => ({}),
  };
  const published = [];
  sync.publishListing = async ({ title }) => {
    if (title === "bad") throw new Error("damaged LFS object");
    published.push(title);
  };

  const errors = [];
  await sync.syncReleases(errors);
  assert.deepEqual(published, ["good"]);
  assert.equal(sync.state.releases["release:1:2"], "2:2");
  assert.equal(sync.state.releases["release:1:1"], undefined);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /v1.*damaged LFS object/);
});

test("a failed repository is reported without blocking the next repository", async () => {
  const sync = bareSync();
  const bad = repo(1, "bad");
  const good = repo(2, "good");
  const commit = "cd".repeat(20);
  sync.env = { topicRepo: "nostrface-repo" };
  sync.gitea = {
    reposWithTopic: async () => [bad, good],
    branchCommit: async (_owner, name) => {
      if (name === "bad") throw new Error("missing branch");
      return commit;
    },
    listingMeta: async () => ({}),
    tree: async () => [{ type: "blob", path: "README.md", size: 5, sha: "ef".repeat(20) }],
    blob: async () => Buffer.from("hello"),
  };
  const published = [];
  sync.publishListing = async ({ title }) => published.push(title);

  const errors = [];
  await sync.syncRepoFiles(errors);
  assert.deepEqual(published, ["alice/good"]);
  assert.equal(sync.state.repos["repo:2"], commit);
  assert.equal(sync.state.repos["repo:1"], undefined);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /alice\/bad.*missing branch/);
});

async function cycleWith(t, { itemErrors = [], mirrorError = null }) {
  const dir = await mkdtemp(path.join(tmpdir(), "nostrface-sync-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const statusFile = path.join(dir, "status.json");
  const sync = bareSync();
  sync.f = { status: statusFile };
  sync.env = {
    publicBase: "http://example.onion",
    publishReleases: true,
    publishRepoFiles: true,
    publishNotes: false,
    mirrorEnabled: false,
    mirrorRelays: [],
  };
  sync.publishProfile = async () => {};
  sync.gitea = { me: async () => ({ login: "alice" }) };
  sync.syncReleases = async (errors) => errors.push(...itemErrors);
  sync.syncRepoFiles = async () => {};
  sync.publisher = {
    flushMirrors: async () => {
      if (mirrorError) throw new Error(mirrorError);
      return 0;
    },
  };
  const status = await sync.cycle();
  assert.deepEqual(readJson(statusFile, {}), status);
  return status;
}

test("per-item failures make the cycle unhealthy while preserving completed counts", async (t) => {
  const status = await cycleWith(t, { itemErrors: ["alice/bad: missing file"] });
  assert.equal(status.ok, false);
  assert.deepEqual(status.messages, ["alice/bad: missing file"]);
  assert.equal(status.mirrorPending, 0);
});

test("mirror exceptions produce a visible health failure", async (t) => {
  const status = await cycleWith(t, { mirrorError: "Tor state unavailable" });
  assert.equal(status.ok, false);
  assert.equal(status.mirrorPending, -1);
  assert.deepEqual(status.messages, ["Public relay mirroring failed: Tor state unavailable"]);
});
