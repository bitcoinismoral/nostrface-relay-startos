// Gitea -> Nostr sync. Each cycle:
//   1. repos tagged `nostrface`        -> one kind-2003 listing per release (its attachments)
//   2. repos tagged `nostrface-repo`   -> one kind-2003 listing per new default-branch commit
//   3. repos tagged `nostrface-notes`  -> one kind-1 note per issue you opened
// Files are hashed here (BEP-52 hybrid torrent + per-file SHA-256), then deleted:
// downloaders fetch them through this app's onion address, which streams them
// from Gitea. No trackers, no DHT and no seeding, so no peer ever learns this
// server's IP address.

import { createHash } from "node:crypto";
import { mkdirSync, statSync, statfsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { finalizeEvent } from "nostr-tools";
import {
  createHybridTorrent,
  createModelEvent,
  detectFormats,
  packingNameV11,
  pirateFacePieceLength,
} from "@nostrface/core/node";

import { loadEnv } from "./env.js";
import { Gitea, describe } from "./gitea.js";
import { Publisher } from "./publisher.js";
import { files as stateFiles, readJson, writeJson } from "./state.js";

const log = {
  info: (...a) => console.log(new Date().toISOString(), "[sync]", ...a),
  warn: (...a) => console.warn(new Date().toISOString(), "[sync]", ...a),
};

const sha = (s) => createHash("sha256").update(s).digest("hex");
const isCommit = (s) => /^[0-9a-f]{40}$/i.test(s || "");
const now = () => Math.floor(Date.now() / 1000);
const errorText = (err) =>
  err?.message === "fetch failed" ? describe(err) : String(err?.message || err);

/** Files never published from a repo snapshot. */
function skipRepoFile(p) {
  return p.split("/").some((seg) => seg.startsWith(".")) || p === "nostrface.json";
}

function freeBytes(dir) {
  try {
    const s = statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Infinity;
  }
}

export class Sync {
  constructor(env = loadEnv()) {
    this.env = env;
    this.f = stateFiles(env.stateDir);
    for (const d of [env.stateDir, env.stagingDir, env.torrentDir]) mkdirSync(d, { recursive: true });
    this.publisher = new Publisher(env, this.f.outbox, log);
    this.gitea = env.giteaUrl ? new Gitea(env.giteaUrl, env.giteaToken) : null;
    if (this.gitea) log.info(`Gitea at ${env.giteaUrl}`);
    this.state = readJson(this.f.sync, { releases: {}, repos: {}, notes: {}, profile: null });
    this.listings = readJson(this.f.listings, {});
  }

  get relayWs() {
    return this.env.publicBase ? this.env.publicBase.replace(/^http/, "ws") : null;
  }

  save() {
    writeJson(this.f.sync, this.state);
    writeJson(this.f.listings, this.listings);
  }

  /** Record an item failure without blocking later repositories or releases. */
  async tryStep(errors, label, fn) {
    try {
      await fn();
    } catch (err) {
      const message = `${label}: ${errorText(err)}`;
      errors.push(message);
      log.warn(`sync item failed: ${message}`);
    }
  }

  /** Only the token user's own repositories; private ones require explicit opt-in. */
  async reposForTopic(topic) {
    const repos = await this.gitea.reposWithTopic(topic);
    const owner = this.me?.login?.toLowerCase();
    if (!owner) return [];
    return repos.filter(
      (repo) =>
        repo.owner?.login?.toLowerCase() === owner &&
        (this.env.publishPrivate || repo.private === false),
    );
  }

  /** Show what the sync is doing right now in the Gitea Sync health check. */
  setBusy(message) {
    const s = readJson(this.f.status, {});
    writeJson(this.f.status, { ...s, busy: message || undefined });
  }

  /** Path of an LFS object in Gitea's own storage, if it is mounted and present. */
  lfsLocal(oid, size) {
    if (!this.env.lfsDir || !oid) return null;
    const p = path.join(this.env.lfsDir, Gitea.lfsObjectPath(oid));
    try {
      return statSync(p).size === size ? p : null;
    } catch {
      return null;
    }
  }

  sign(kind, content, tags = [], createdAt = now()) {
    return finalizeEvent({ kind, content, tags, created_at: createdAt }, this.env.secretKey);
  }

  /** kind 0 profile + kind 10002 relay list, republished only when they change. */
  async publishProfile() {
    const profile = {
      name: this.env.profileName || undefined,
      about: this.env.profileAbout || undefined,
      // NIP-57: where zaps are paid
      lud16: this.env.profileLud16 || undefined,
    };
    const fingerprint = sha(JSON.stringify([profile, this.relayWs]));
    if (this.state.profile === fingerprint) return;
    const events = [];
    if (profile.name || profile.about || profile.lud16) events.push(this.sign(0, JSON.stringify(profile)));
    if (this.relayWs) events.push(this.sign(10002, "", [["r", this.relayWs]]));
    if (events.length) await this.publisher.publish(events);
    this.state.profile = fingerprint;
    this.save();
    log.info("profile published");
  }

  /**
   * Download files from Gitea, build the hybrid torrent, sign and publish the
   * kind-2003 listing, then delete the downloaded copies.
   */
  async publishListing({ stateKey, modelId, title, type, revision, description, meta, files }) {
    const key = sha(stateKey).slice(0, 16);
    const base = this.env.publicBase;
    const totalSize = files.reduce((s, f) => s + (f.size || 0), 0);
    // Only files that aren't read in place from Gitea's storage need disk space.
    const toCopy = files.filter((f) => !f.localPath && !f.data).reduce((s, f) => s + (f.size || 0), 0);
    if (toCopy && freeBytes(this.env.dataDir) < toCopy * 1.05 + 1e9) {
      throw new Error(`not enough free disk to hash ${modelId}: ${(toCopy / 1e9).toFixed(1)} GB must be copied from Gitea first`);
    }

    const name = isCommit(revision)
      ? packingNameV11(modelId, revision)
      : `${modelId.replace(/\//g, "--")}@${String(revision).replace(/[^A-Za-z0-9._-]/g, "_")}`;
    const stage = path.join(this.env.stagingDir, key);
    await rm(stage, { recursive: true, force: true });
    const gb = (totalSize / 1e9).toFixed(1);
    try {
      const sources = [];
      let i = 0;
      for (const f of files) {
        i++;
        if (f.localPath) {
          sources.push({ path: f.rel, source: f.localPath });
          continue;
        }
        const dest = path.join(stage, f.rel);
        if (f.data) {
          await mkdir(path.dirname(dest), { recursive: true });
          await writeFile(dest, f.data);
        } else {
          this.setBusy(`Copying ${f.rel} from Gitea (${i}/${files.length})`);
          await this.gitea.download(f.giteaPath, dest);
        }
        sources.push({ path: f.rel, source: dest });
      }
      log.info(`hashing ${modelId} @ ${revision} (${files.length} file(s), ${gb} GB)`);
      const started = Date.now();
      const flat = `${base}/files/${key}/`;
      const bep19 = `${base}/bep19/${key}/`;
      const torrent = await createHybridTorrent({
        name,
        pieceLength: pirateFacePieceLength(totalSize || 1),
        files: sources,
        trackers: [], // no trackers: nobody learns who serves this
        urlList: [bep19],
        comment: `NostrFace listing ${modelId}`,
        createdBy: "nostrface-relay-startos",
        padStyle: "indexed",
        forceMultiFile: true,
        padLastFile: files.length > 1,
        sha256: true,
        onProgress: (done, total) => {
          const t = total || totalSize || 1;
          if (Date.now() - (this._lastBusy || 0) < 5000) return;
          this._lastBusy = Date.now();
          this.setBusy(`Hashing ${modelId}: ${Math.floor((done / t) * 100)}% of ${gb} GB`);
        },
      });
      log.info(`hashed ${modelId} in ${Math.round((Date.now() - started) / 1000)}s`);

      // An LFS object's name is its SHA-256: a mismatch means a damaged file.
      for (const tf of torrent.files) {
        const f = files.find((x) => x.rel === tf.path);
        if (f?.oid && f.oid !== tf.sha256) throw new Error(`${tf.path} does not match its Git LFS checksum`);
      }

      const event = createModelEvent(
        {
          title,
          modelId,
          infoHashHex: torrent.infoHashV1,
          infoHashV2Hex: torrent.infoHashV2,
          type,
          revision: isCommit(revision) ? revision : undefined,
          formats: detectFormats(torrent.files.map((f) => f.path), type),
          totalSize: torrent.totalLength,
          trackers: [],
          license: meta.license,
          architecture: meta.architecture,
          quantization: meta.quantization,
          params: meta.params,
          baseModel: meta.baseModel,
          categories: Array.isArray(meta.categories) ? meta.categories : undefined,
          description,
          files: torrent.files.map((f) => ({
            name: f.path,
            size: f.length,
            sha256: f.sha256,
            piecesRoot: f.piecesRoot,
          })),
          webSeeds: [bep19],
          flatWebSeeds: [flat],
        },
        this.env.secretKey,
      );
      await writeFile(path.join(this.env.torrentDir, `${key}.torrent`), torrent.torrent);

      // The gateway serves only files listed here: from Gitea's LFS storage
      // when it can, otherwise streamed from these fixed Gitea paths.
      const listing = {
        modelId,
        title,
        type,
        revision,
        name,
        infohash: torrent.infoHashV1,
        size: torrent.totalLength,
        eventId: event.id,
        createdAt: event.created_at,
        files: Object.fromEntries(
          files.map((f) => [f.rel, f.oid ? { gitea: f.giteaPath, lfs: f.oid, size: f.size } : f.giteaPath]),
        ),
      };
      const events = [event];
      if (this.env.announceListings) {
        const lines = [`New ${type} on NostrFace: ${title}`];
        if (description) lines.push("", description.slice(0, 500));
        lines.push("", `Get it over Tor:`, `ALL_PROXY=socks5h://127.0.0.1:9050 nf download ${modelId} --relay ${this.relayWs}`);
        events.push(
          this.sign(1, lines.join("\n"), [
            ["e", event.id],
            ["t", "nostrface"],
            ["t", type],
          ]),
        );
      }
      await this.publisher.publish(events);
      this.listings[key] = listing;
      this.save();
      log.info(`published ${modelId} @ ${revision} -> ${torrent.infoHashV1}`);
      return key;
    } finally {
      this.setBusy(null);
      await rm(stage, { recursive: true, force: true });
    }
  }

  async syncReleases(errors) {
    const repos = await this.reposForTopic(this.env.topicReleases);
    for (const repo of repos) {
      const [owner, name] = [repo.owner.login, repo.name];
      const isDataset = (repo.topics || []).includes("dataset");
      let releases;
      try {
        releases = await this.gitea.releases(owner, name);
      } catch (err) {
        errors.push(`${repo.full_name}: ${errorText(err)}`);
        log.warn(`sync item failed: ${repo.full_name}: ${errorText(err)}`);
        continue;
      }
      for (const rel of releases.reverse()) {
        const assets = rel.assets || [];
        if (!assets.length) continue;
        const sig = assets.map((a) => `${a.id}:${a.size}`).sort().join(",");
        const sk = `release:${repo.id}:${rel.id}`;
        if (this.state.releases[sk] === sig) continue;
        await this.tryStep(errors, `${repo.full_name} release ${rel.tag_name}`, async () => {
          const commit = (await this.gitea.tagCommit(owner, name, rel.tag_name)) || rel.tag_name;
          const meta = await this.gitea.listingMeta(owner, name, rel.tag_name);
          await this.publishListing({
            stateKey: `${sk}:${sig}`,
            modelId: meta.id || `${owner}/${name}`,
            title: meta.title || rel.name || `${name} ${rel.tag_name}`,
            type: meta.type === "dataset" || isDataset ? "dataset" : "model",
            revision: commit,
            description: meta.description || rel.body || repo.description || "",
            meta,
            files: assets.map((a) => ({
              rel: a.name,
              size: a.size,
              giteaPath: Gitea.attachmentPath(owner, name, rel.tag_name, a.name),
            })),
          });
          this.state.releases[sk] = sig;
          this.save();
        });
      }
    }
  }

  async syncRepoFiles(errors) {
    const repos = await this.reposForTopic(this.env.topicRepo);
    for (const repo of repos) {
      await this.tryStep(errors, repo.full_name, async () => {
        const [owner, name] = [repo.owner.login, repo.name];
        if (repo.empty) return;
        const commit = await this.gitea.branchCommit(owner, name, repo.default_branch);
        const sk = `repo:${repo.id}`;
        if (!commit || this.state.repos[sk] === commit) return;
        this.setBusy(`Reading ${repo.full_name}`);
        const meta = await this.gitea.listingMeta(owner, name, commit);
        const tree = (await this.gitea.tree(owner, name, commit)).filter((e) => !skipRepoFile(e.path));
        if (!tree.length) return;

        // Small blobs are fetched whole: they are either Git LFS pointers (then
        // the object is read straight from Gitea's storage) or small files.
        const files = [];
        let inPlace = 0;
        for (const e of tree) {
          const giteaPath = Gitea.mediaPath(owner, name, commit, e.path);
          if (e.size <= 1024) {
            const data = await this.gitea.blob(owner, name, e.sha);
            const ptr = Gitea.parseLfsPointer(data);
            if (ptr) {
              const localPath = this.lfsLocal(ptr.oid, ptr.size);
              if (localPath) inPlace++;
              files.push({ rel: e.path, size: ptr.size, oid: ptr.oid, localPath, giteaPath });
            } else {
              files.push({ rel: e.path, size: data.length, data, giteaPath });
            }
          } else {
            files.push({ rel: e.path, size: e.size, giteaPath });
          }
        }
        if (inPlace) log.info(`${repo.full_name}: reading ${inPlace} LFS file(s) in place from Gitea's storage`);

        await this.publishListing({
          stateKey: `${sk}@${commit}`,
          modelId: meta.id || `${owner}/${name}`,
          title: meta.title || repo.full_name,
          type: meta.type === "dataset" || (repo.topics || []).includes("dataset") ? "dataset" : "model",
          revision: commit,
          description: meta.description || repo.description || "",
          meta,
          files,
        });
        this.state.repos[sk] = commit;
        this.save();
      });
    }
  }

  async syncNotes(errors) {
    const me = this.me.login;
    const repos = await this.reposForTopic(this.env.topicNotes);
    const fresh = [];
    for (const repo of repos) {
      await this.tryStep(errors, `${repo.full_name} notes`, async () => {
        const issues = await this.gitea.issues(repo.owner.login, repo.name, me);
        for (const issue of issues) {
          const sk = `issue:${repo.id}:${issue.number}`;
          if (this.state.notes[sk]) continue;
          if (issue.user?.login !== me) continue;
          const content = [issue.title, issue.body].filter(Boolean).join("\n\n").trim();
          const tags = (issue.labels || []).map((l) => ["t", String(l.name).toLowerCase()]);
          const created = Math.min(now(), Math.floor(Date.parse(issue.created_at) / 1000) || now());
          const ev = this.sign(1, content, tags, created);
          fresh.push({ sk, ev });
        }
      });
    }
    if (!fresh.length) return;
    await this.publisher.publish(fresh.map((x) => x.ev));
    for (const { sk, ev } of fresh) this.state.notes[sk] = ev.id;
    this.save();
    log.info(`published ${fresh.length} note(s)`);
  }

  async cycle() {
    const status = { at: new Date().toISOString(), ok: true, messages: [] };
    const itemErrors = [];
    this.setBusy("Checking Gitea");
    try {
      await this.publishProfile();
      if (!this.gitea) {
        status.messages.push("Gitea is not connected yet. Run the Connect Gitea action.");
      } else {
        this.me = await this.gitea.me();
        const listingsAllowed = Boolean(this.env.publicBase);
        if (!listingsAllowed && (this.env.publishReleases || this.env.publishRepoFiles)) {
          status.messages.push("No onion address chosen, so model and dataset listings are on hold.");
        }
        if (listingsAllowed && this.env.publishReleases) await this.syncReleases(itemErrors);
        if (listingsAllowed && this.env.publishRepoFiles) await this.syncRepoFiles(itemErrors);
        if (this.env.publishNotes) await this.syncNotes(itemErrors);
      }
    } catch (err) {
      status.ok = false;
      const msg = errorText(err);
      status.messages.push(msg);
      log.warn("cycle failed:", msg);
    }
    if (itemErrors.length) {
      status.ok = false;
      status.messages.push(...itemErrors);
    }
    try {
      // A changed mirror list gets your whole history, not just new events.
      const mirrorSet = this.env.mirrorEnabled ? [...this.env.mirrorRelays].sort().join(",") : "";
      if (mirrorSet && this.state.mirrorSet !== mirrorSet) {
        const n = await this.publisher.requeueAll();
        log.info(`mirror list changed: queued ${n} event(s) for ${mirrorSet}`);
      }
      this.state.mirrorSet = mirrorSet;
      this.save();
      status.mirrorPending = await this.publisher.flushMirrors();
    } catch (err) {
      const msg = errorText(err);
      status.ok = false;
      status.mirrorPending = -1;
      status.messages.push(`Public relay mirroring failed: ${msg}`);
      log.warn("mirror failed:", msg);
    }
    status.listings = Object.keys(this.listings).length;
    status.notes = Object.keys(this.state.notes).length;
    writeJson(this.f.status, status);
    return status;
  }

  async run() {
    log.info(`publishing as ${this.env.npub}`);
    let lastTrigger = readJson(this.f.trigger, {}).at || null;
    for (;;) {
      const s = await this.cycle();
      log.info(`cycle done: ok=${s.ok} listings=${s.listings} notes=${s.notes} mirror-pending=${s.mirrorPending}`);
      const until = Date.now() + this.env.pollMs;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, 10_000));
        const t = readJson(this.f.trigger, {}).at || null;
        if (t && t !== lastTrigger) {
          lastTrigger = t;
          log.info("sync requested");
          break;
        }
      }
    }
  }
}

