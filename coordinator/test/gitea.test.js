import assert from "node:assert/strict";
import test from "node:test";

import { Gitea } from "../src/gitea.js";

const oid = "ab".repeat(32);

test("parseLfsPointer reads a valid SHA-256 pointer", () => {
  const pointer = Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 12345\n`);
  assert.deepEqual(Gitea.parseLfsPointer(pointer), { oid, size: 12345 });
});

test("parseLfsPointer rejects ordinary files and invalid pointers", () => {
  assert.equal(Gitea.parseLfsPointer(Buffer.from("ordinary model card")), null);
  assert.equal(
    Gitea.parseLfsPointer(Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize -1\n`)),
    null,
  );
});

test("LFS objects use Gitea's sharded content-addressed path", () => {
  assert.equal(Gitea.lfsObjectPath(oid), `ab/ab/${"ab".repeat(30)}`);
});

test("media and attachment paths preserve path separators but encode file names", () => {
  const sha = "cd".repeat(20);
  assert.equal(
    Gitea.mediaPath("alice", "model files", sha, "dir/a b#c.gguf"),
    `/api/v1/repos/alice/model%20files/media/dir/a%20b%23c.gguf?ref=${sha}`,
  );
  assert.equal(
    Gitea.attachmentPath("alice", "models", "v1.0", "./a b.gguf"),
    "/alice/models/releases/download/v1.0/.%2Fa%20b.gguf",
  );
});
