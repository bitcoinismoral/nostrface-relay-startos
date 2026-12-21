// Small JSON files in /data/state shared by the sync and the gateway.
// Writes are atomic (write to a temp file, then rename) so the gateway never
// reads a half-written file.

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
}

/** Re-reads a JSON file only when its mtime changes. */
export function cachedJson(file, fallback) {
  let mtime = -1;
  let value = fallback;
  return () => {
    try {
      const m = statSync(file).mtimeMs;
      if (m !== mtime) {
        value = JSON.parse(readFileSync(file, "utf8"));
        mtime = m;
      }
    } catch {
      /* keep the last good value */
    }
    return value;
  };
}

export const files = (stateDir) => ({
  /** what has been published: releases, repo snapshots, notes */
  sync: path.join(stateDir, "sync.json"),
  /** listing key -> { title, id, infohash, gitea paths } (read by the gateway) */
  listings: path.join(stateDir, "listings.json"),
  /** events still waiting to reach the public mirror relays */
  outbox: path.join(stateDir, "outbox.json"),
  /** last sync result (read by the health check) */
  status: path.join(stateDir, "status.json"),
  /** anonymous download totals per listing (written by the gateway) */
  stats: path.join(stateDir, "stats.json"),
  /** touched by the "Sync now" action */
  trigger: path.join(stateDir, "trigger.json"),
});
