// Runtime settings, passed in as environment variables by the StartOS wrapper
// (startos/main.ts). Every value has a safe default so the gateway can run
// before the user has connected Gitea.

import path from "node:path";
import { getPublicKey, nip19 } from "nostr-tools";

const list = (v) =>
  (v || "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

function hexToBytes(hex) {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("NF_SECRET_KEY must be 64 hex characters");
  return Uint8Array.from(hex.match(/../g).map((b) => parseInt(b, 16)));
}

/** Accepts npub1… or 64-hex and returns hex, or null for anything else. */
export function toHexPubkey(v) {
  if (/^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase();
  try {
    const d = nip19.decode(v);
    if (d.type === "npub") return d.data;
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * The http(s) origin of an onion URL, or null for anything that is not an
 * onion address. The interface is a `ws` binding, so StartOS may hand us
 * ws:// or wss://; downloads need http:// or https://.
 */
export function onionBase(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith(".onion")) return null;
    const scheme = { "ws:": "http:", "wss:": "https:", "http:": "http:", "https:": "https:" }[u.protocol];
    if (!scheme) return null;
    return `${scheme}//${u.host}`;
  } catch {
    return null;
  }
}

/** "host:port" (as StartOS gives bridge addresses) -> "http://host:port". */
export function withScheme(url) {
  const u = (url || "").trim().replace(/\/+$/, "");
  if (!u) return null;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : `http://${u}`;
}

export function loadEnv(env = process.env) {
  const dataDir = env.DATA_DIR || "/data";
  const secretKey = hexToBytes(env.NF_SECRET_KEY || "");
  const pubkey = getPublicKey(secretKey);
  return {
    dataDir,
    stateDir: path.join(dataDir, "state"),
    stagingDir: path.join(dataDir, "staging"),
    torrentDir: path.join(dataDir, "torrents"),
    secretKey,
    pubkey,
    npub: nip19.npubEncode(pubkey),

    // Only ever an onion origin: the address put into every listing.
    publicBase: onionBase(env.NF_PUBLIC_URL),

    gatewayPort: Number(env.GATEWAY_PORT || 8080),
    internalRelay: env.INTERNAL_RELAY || "ws://127.0.0.1:7284",
    internalRelayHttp: (env.INTERNAL_RELAY || "ws://127.0.0.1:7284").replace(/^ws/, "http"),

    relayName: env.RELAY_NAME || "NostrFace Relay",
    relayDescription: env.RELAY_DESCRIPTION || "Open-weight models and datasets, relayed over Tor.",
    writePolicy: env.WRITE_POLICY === "open" ? "open" : "owner",
    extraWriters: list(env.EXTRA_WRITERS).map(toHexPubkey).filter(Boolean),

    profileName: env.PROFILE_NAME || "",
    profileAbout: env.PROFILE_ABOUT || "",
    profileLud16: (env.PROFILE_LUD16 || "").trim(),

    giteaUrl: withScheme(env.GITEA_URL),
    giteaToken: (env.GITEA_TOKEN || "").trim(),
    /** Gitea's LFS object store, mounted read-only (null when not available). */
    lfsDir: env.GITEA_LFS_DIR || null,
    topicReleases: (env.TOPIC_RELEASES || "nostrface").toLowerCase(),
    topicRepo: (env.TOPIC_REPO || "nostrface-repo").toLowerCase(),
    topicNotes: (env.TOPIC_NOTES || "nostrface-notes").toLowerCase(),
    publishReleases: env.PUBLISH_RELEASES !== "0",
    publishRepoFiles: env.PUBLISH_REPO_FILES !== "0",
    publishPrivate: env.PUBLISH_PRIVATE === "1",
    publishNotes: env.PUBLISH_NOTES !== "0",
    announceListings: env.ANNOUNCE_LISTINGS !== "0",
    pollMs: Math.max(1, Number(env.POLL_MINUTES || 10)) * 60_000,

    mirrorEnabled: env.MIRROR_ENABLED === "1",
    mirrorRelays: list(env.MIRROR_RELAYS),
    torSocks: env.TOR_SOCKS || "",
  };
}
