// Public front door, the only port this app exposes. It serves:
//   ws://<onion>/                       the Nostr relay (reads open to all,
//                                       writes limited to you unless set to open)
//   GET / (Accept: application/nostr+json)  NIP-11 relay info
//   GET /                               a small page explaining how to connect
//   GET /files/<key>/<path>             flat web seed, streamed from Gitea
//   GET /bep19/<key>/<name>/<path>      BEP-19 web seed, streamed from Gitea
//   GET /torrent/<key>.torrent          the listing's .torrent file
// Only files that a published listing names are ever served, so the rest of
// Gitea stays private. Client IP addresses are never logged.

import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

import WebSocket, { WebSocketServer } from "ws";

import { loadEnv } from "./env.js";
import { Gitea } from "./gitea.js";
import { DownloadStats } from "./stats.js";
import { cachedJson, files as stateFiles } from "./state.js";

const env = loadEnv();
const f = stateFiles(env.stateDir);
const listings = cachedJson(f.listings, {});
const stats = new DownloadStats(f.stats);
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    stats.flush();
    process.exit(0);
  });
}
const status = cachedJson(f.status, {});
const gitea = env.giteaUrl ? new Gitea(env.giteaUrl, env.giteaToken) : null;
const writers = new Set([env.pubkey, ...env.extraWriters]);

const log = (...a) => console.log(new Date().toISOString(), "[gateway]", ...a);

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function nip11() {
  return {
    name: env.relayName,
    description: env.relayDescription,
    pubkey: env.pubkey,
    supported_nips: [1, 9, 11, 35],
    software: "https://github.com/nostrface/nostrface (StartOS coordinator)",
    version: "0.1.0",
    limitation: {
      restricted_writes: env.writePolicy !== "open",
      auth_required: false,
      payment_required: false,
    },
  };
}

function landing(req) {
  const host = req.headers.host || "";
  const isOnion = host.endsWith(".onion");
  const relay = env.publicBase ? env.publicBase.replace(/^http/, "ws") : isOnion ? `ws://${host}` : "(choose an onion address in StartOS)";
  const items = Object.entries(listings())
    .sort((a, b) => b[1].createdAt - a[1].createdAt)
    .slice(0, 200)
    .map(
      ([key, l]) => `<li><strong>${esc(l.title)}</strong> <span class="muted">${esc(l.type)} · ${(l.size / 1e9).toFixed(2)} GB · ${esc(
        String(l.revision).slice(0, 12),
      )}</span><br><code>ALL_PROXY=socks5h://127.0.0.1:9050 nf download ${esc(l.modelId)} --relay ${esc(relay)}</code> · <a href="/torrent/${key}.torrent">.torrent</a></li>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(env.relayName)}</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d1d1f;background:#fafaf7}
code{background:#eeede8;padding:.1em .35em;border-radius:4px;font-size:.88em;word-break:break-all}
.muted{color:#6b6b66}li{margin:.9rem 0}h1{font-size:1.6rem;margin-bottom:.2rem}
@media(prefers-color-scheme:dark){body{background:#151514;color:#ecebe6}code{background:#2a2a28}.muted{color:#9a9993}}
</style></head><body>
<h1>${esc(env.relayName)}</h1><p class="muted">${esc(env.relayDescription)}</p>
<p>Nostr relay: <code>${esc(relay)}</code><br>Publisher: <code>${esc(env.npub)}</code></p>
<p>This relay is only reachable over Tor. Add it in a Nostr client that supports Tor, or use the
<a href="https://nostrface.co/cli">nf CLI</a> with Tor running and <code>ALL_PROXY=socks5h://127.0.0.1:9050</code> set (port 9150 if you use Tor Browser's Tor). Every file is checked against
the SHA-256 hashes signed in its listing.</p>
<h2>Listings</h2>${items ? `<ul>${items}</ul>` : `<p class="muted">Nothing published yet.</p>`}
</body></html>`;
}

/** Serve a file from disk, honouring a single `Range: bytes=a-b`. */
function serveLocal(req, res, key, file, size) {
  const headers = { "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=3600" };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  let start = 0;
  let end = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(m[2]));
    }
    if (start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${size}` });
  } else {
    res.writeHead(200, { ...headers, "Content-Length": size });
  }
  if (req.method === "HEAD" || size === 0) return res.end();
  stats.count(key, createReadStream(file, { start, end })).on("error", () => res.destroy()).pipe(res);
}

/** Serve one listed file: from Gitea's LFS storage if mounted, else streamed from Gitea. */
async function serveFile(req, res, key, rel) {
  const entry = listings()[key]?.files?.[rel];
  const giteaPath = typeof entry === "string" ? entry : entry?.gitea;
  if (entry?.lfs && env.lfsDir) {
    const p = path.join(env.lfsDir, Gitea.lfsObjectPath(entry.lfs));
    try {
      const st = statSync(p);
      if (st.size === entry.size) return serveLocal(req, res, key, p, st.size);
    } catch {
      /* fall back to Gitea */
    }
  }
  if (!gitea || !giteaPath) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("not found");
  }
  const ac = new AbortController();
  res.on("close", () => ac.abort());
  let up;
  try {
    up = await gitea.fetchRaw(giteaPath, { range: req.headers.range, signal: ac.signal });
  } catch {
    res.writeHead(502, { "Content-Type": "text/plain" });
    return res.end("source unavailable");
  }
  if (!up.ok && up.status !== 206) {
    res.writeHead(up.status === 416 ? 416 : 502, { "Content-Type": "text/plain" });
    return res.end("source unavailable");
  }
  // Pass through only what a download needs; drop Gitea's cookies and headers.
  const headers = { "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=3600" };
  for (const h of ["content-length", "content-range", "etag", "last-modified"]) {
    const v = up.headers.get(h);
    if (v) headers[h.replace(/(^|-)\w/g, (c) => c.toUpperCase())] = v;
  }
  res.writeHead(up.status, headers);
  if (req.method === "HEAD" || !up.body) return res.end();
  stats
    .count(key, Readable.fromWeb(up.body))
    .on("error", () => res.destroy())
    .pipe(res);
}

function decodePath(parts) {
  try {
    return parts.map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

async function handleRequest(req, res) {
  const rawUrl = req.url || "/";
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//")) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("bad request");
  }
  let url;
  try {
    url = new URL(rawUrl, "http://relay.invalid");
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("bad request");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS", "Access-Control-Allow-Headers": "Accept, Range" });
    return res.end();
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405);
    return res.end();
  }
  if (url.pathname === "/" && (req.headers.accept || "").includes("application/nostr+json")) {
    res.writeHead(200, { "Content-Type": "application/nostr+json" });
    return res.end(JSON.stringify(nip11()));
  }
  if (url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(landing(req));
  }
  if (url.pathname === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, sync: status() }));
  }
  if (parts[0] === "files" && parts.length >= 3) {
    const rel = decodePath(parts.slice(2));
    return rel ? serveFile(req, res, parts[1], rel) : (res.writeHead(400), res.end());
  }
  if (parts[0] === "bep19" && parts.length >= 4) {
    const l = listings()[parts[1]];
    const name = decodePath([parts[2]]);
    const rel = decodePath(parts.slice(3));
    if (!l || name !== l.name || !rel) {
      res.writeHead(404);
      return res.end();
    }
    return serveFile(req, res, parts[1], rel);
  }
  if (parts[0] === "torrent" && parts.length === 2 && /^[0-9a-f]{16}\.torrent$/.test(parts[1])) {
    const p = path.join(env.torrentDir, parts[1]);
    if (existsSync(p)) {
      res.writeHead(200, { "Content-Type": "application/x-bittorrent" });
      stats.addTorrent(parts[1].slice(0, 16));
      return createReadStream(p).pipe(res);
    }
  }
  // NostrFace relay JSON views (stats, snapshot, model lookups)
  if (["/stats.json", "/snapshot.json"].includes(url.pathname) || /^\/model\/[^/]+\.json$/.test(url.pathname)) {
    try {
      const up = await fetch(env.internalRelayHttp + url.pathname);
      res.writeHead(up.status, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(Buffer.from(await up.arrayBuffer()));
    } catch {
      res.writeHead(502);
      return res.end();
    }
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    log("request failed:", err?.message || String(err));
    if (res.headersSent) return res.destroy();
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("internal error");
  });
});

// ---- WebSocket relay proxy with the write policy --------------------------

const wss = new WebSocketServer({ server, maxPayload: 2 * 1024 * 1024 });
wss.on("connection", (client) => {
  const upstream = new WebSocket(env.internalRelay, { maxPayload: 64 * 1024 * 1024 });
  const queue = [];
  const toUpstream = (data) => (upstream.readyState === WebSocket.OPEN ? upstream.send(data) : queue.push(data));

  upstream.on("open", () => {
    for (const m of queue.splice(0)) upstream.send(m);
  });
  upstream.on("message", (data, isBinary) => {
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
  });
  const closeBoth = () => {
    try {
      client.close();
    } catch {}
    try {
      upstream.close();
    } catch {}
  };
  upstream.on("close", closeBoth);
  upstream.on("error", closeBoth);
  client.on("close", closeBoth);
  client.on("error", closeBoth);

  client.on("message", (data) => {
    const text = data.toString();
    if (env.writePolicy !== "open") {
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (Array.isArray(msg) && msg[0] === "EVENT") {
        const ev = msg[1];
        if (!ev || !writers.has(ev.pubkey)) {
          client.send(JSON.stringify(["OK", ev?.id ?? "", false, "restricted: this relay only accepts events from its owner"]));
          return;
        }
      }
    }
    toUpstream(text);
  });
});

server.listen(env.gatewayPort, "0.0.0.0", () => {
  log(`listening on :${env.gatewayPort}; writes: ${env.writePolicy === "open" ? "anyone" : `${writers.size} key(s)`}; onion: ${env.publicBase ?? "not chosen"}`);
});
