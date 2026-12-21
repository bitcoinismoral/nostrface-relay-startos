// Private, anonymous download counter.
//
// Counts only how many bytes of each listing were sent, as daily totals, and
// how many times its .torrent was fetched. Nothing about who downloaded is
// recorded: no addresses, no per-request times, no user agents.
// Saved to /data/state/stats.json about once a minute.

import { readJson, writeJson } from "./state.js";

const KEEP_DAYS = 400;
const today = () => new Date().toISOString().slice(0, 10);

export class DownloadStats {
  constructor(file) {
    this.file = file;
    this.data = readJson(file, { since: today(), listings: {} });
    this.data.listings ??= {};
    this.dirty = false;
    this.timer = setInterval(() => this.flush(), 60_000);
    this.timer.unref?.();
  }

  entry(key) {
    return (this.data.listings[key] ??= { bytes: 0, torrents: 0, days: {}, last: null });
  }

  addBytes(key, n) {
    if (!n) return;
    const e = this.entry(key);
    const d = today();
    e.bytes += n;
    e.days[d] = (e.days[d] || 0) + n;
    e.last = d;
    this.dirty = true;
  }

  addTorrent(key) {
    const e = this.entry(key);
    e.torrents += 1;
    e.last = today();
    this.dirty = true;
  }

  /** Wrap a readable stream so every chunk it sends is counted for `key`. */
  count(key, stream) {
    return stream.on("data", (chunk) => this.addBytes(key, chunk.length));
  }

  flush() {
    if (!this.dirty) return;
    // drop day totals older than KEEP_DAYS (all-time totals are kept)
    const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
    for (const e of Object.values(this.data.listings)) {
      for (const d of Object.keys(e.days)) if (d < cutoff) delete e.days[d];
    }
    writeJson(this.file, this.data);
    this.dirty = false;
  }
}
