// Minimal Gitea API client. It talks to Gitea over the StartOS bridge
// (container to container, never the internet) using the user's access token.

import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** The real reason behind Node's generic "fetch failed". */
export function describe(err) {
  const c = err?.cause;
  return [c?.code, c?.message || err?.message].filter(Boolean).join(" ") || String(err);
}

const enc = (p) => p.split("/").map(encodeURIComponent).join("/");

export class Gitea {
  constructor(baseUrl, token) {
    this.base = baseUrl;
    this.token = token;
  }

  headers(extra = {}) {
    const h = { Accept: "application/json", ...extra };
    if (this.token) h.Authorization = `token ${this.token}`;
    return h;
  }

  async api(p, { allow404 = false } = {}) {
    let res;
    try {
      res = await fetch(`${this.base}/api/v1${p}`, { headers: this.headers() });
    } catch (err) {
      throw new Error(`Cannot reach Gitea at ${this.base}: ${describe(err)}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`Gitea refused the access token (HTTP ${res.status}). Check that it has Read access to Repository, Issue and User.`);
    }
    if (allow404 && res.status === 404) return null;
    if (!res.ok) throw new Error(`Gitea ${p}: HTTP ${res.status}`);
    return res.json();
  }

  /** Every page of a list endpoint. */
  async all(p, limit = 50) {
    const out = [];
    for (let page = 1; page < 200; page++) {
      const sep = p.includes("?") ? "&" : "?";
      const batch = await this.api(`${p}${sep}limit=${limit}&page=${page}`);
      const items = Array.isArray(batch) ? batch : batch?.data ?? [];
      out.push(...items);
      if (items.length < limit) break;
    }
    return out;
  }

  me() {
    return this.api("/user");
  }

  /** Repos visible to the token that carry `topic` (exact match). */
  async reposWithTopic(topic) {
    const repos = await this.all(`/repos/search?q=${encodeURIComponent(topic)}&topic=true`);
    return repos.filter((r) => (r.topics || []).map((t) => t.toLowerCase()).includes(topic));
  }

  releases(owner, repo) {
    return this.all(`/repos/${enc(owner)}/${enc(repo)}/releases?draft=false`);
  }

  async tagCommit(owner, repo, tag) {
    const t = await this.api(`/repos/${enc(owner)}/${enc(repo)}/tags/${enc(tag)}`, { allow404: true });
    return t?.commit?.sha ?? t?.id ?? null;
  }

  async branchCommit(owner, repo, branch) {
    const b = await this.api(`/repos/${enc(owner)}/${enc(repo)}/branches/${enc(branch)}`);
    return b?.commit?.id ?? null;
  }

  async tree(owner, repo, sha) {
    const entries = [];
    for (let page = 1; page < 200; page++) {
      const t = await this.api(
        `/repos/${enc(owner)}/${enc(repo)}/git/trees/${sha}?recursive=true&per_page=1000&page=${page}`,
      );
      entries.push(...(t.tree || []));
      if (!t.truncated) break;
    }
    return entries.filter((e) => e.type === "blob");
  }

  /** Raw bytes of a git blob (for an LFS file: its small pointer file). */
  async blob(owner, repo, sha) {
    const b = await this.api(`/repos/${enc(owner)}/${enc(repo)}/git/blobs/${sha}`);
    return Buffer.from(b?.content || "", b?.encoding === "base64" ? "base64" : "utf8");
  }

  /** { oid, size } if `buf` is a Git LFS pointer file, else null. */
  static parseLfsPointer(buf) {
    if (!buf || buf.length > 1024) return null;
    const t = buf.toString("utf8");
    if (!t.startsWith("version https://git-lfs.github.com/spec/")) return null;
    const oid = /^oid sha256:([0-9a-f]{64})$/m.exec(t)?.[1];
    const size = Number(/^size (\d+)$/m.exec(t)?.[1]);
    return oid && Number.isSafeInteger(size) ? { oid, size } : null;
  }

  /** Where Gitea keeps an LFS object on disk (relative to its LFS folder). */
  static lfsObjectPath(oid) {
    return `${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid.slice(4)}`;
  }

  /** Optional nostrface.json in the repo root at `ref`. */
  async listingMeta(owner, repo, ref) {
    const f = await this.api(
      `/repos/${enc(owner)}/${enc(repo)}/contents/nostrface.json?ref=${encodeURIComponent(ref)}`,
      { allow404: true },
    );
    if (!f?.content) return {};
    try {
      return JSON.parse(Buffer.from(f.content, "base64").toString("utf8"));
    } catch {
      return {};
    }
  }

  issues(owner, repo, createdBy) {
    return this.all(
      `/repos/${enc(owner)}/${enc(repo)}/issues?state=all&type=issues&created_by=${encodeURIComponent(createdBy)}`,
    );
  }

  /** Gitea path (relative to base) that serves a repo file, LFS resolved. */
  static mediaPath(owner, repo, sha, filePath) {
    return `/api/v1/repos/${enc(owner)}/${enc(repo)}/media/${enc(filePath)}?ref=${sha}`;
  }

  /** Gitea path that serves a release attachment. */
  static attachmentPath(owner, repo, tag, name) {
    return `/${enc(owner)}/${enc(repo)}/releases/download/${enc(tag)}/${encodeURIComponent(name)}`;
  }

  /** Stream a Gitea path (from mediaPath/attachmentPath), optionally a byte range. */
  fetchRaw(giteaPath, { range, signal } = {}) {
    const headers = this.headers({ Accept: "*/*" });
    if (range) headers.Range = range;
    return fetch(`${this.base}${giteaPath}`, { headers, signal, redirect: "follow" });
  }

  async download(giteaPath, dest) {
    const res = await this.fetchRaw(giteaPath);
    if (!res.ok || !res.body) throw new Error(`download ${giteaPath}: HTTP ${res.status}`);
    await mkdir(path.dirname(dest), { recursive: true });
    await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
  }
}
