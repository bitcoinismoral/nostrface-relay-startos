// Sends signed events to relays. The local relay is dialled directly; every
// public mirror relay is dialled only through Tor's SOCKS proxy, so the public
// relays never see this server's IP address. With no Tor proxy configured,
// mirroring waits rather than falling back to a direct connection.

import WebSocket from "ws";
import { SocksProxyAgent } from "socks-proxy-agent";

import { readJson, writeJson } from "./state.js";

/** Publish events over one connection; resolves { [eventId]: {ok, message} }. */
export function sendEvents(url, events, { agent, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve) => {
    const results = {};
    const pending = new Set(events.map((e) => e.id));
    let ws;
    const finish = () => {
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      for (const id of pending) results[id] ??= { ok: false, message: "timeout" };
      resolve(results);
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      ws = new WebSocket(url, { agent, handshakeTimeout: timeoutMs });
    } catch (err) {
      for (const e of events) results[e.id] = { ok: false, message: String(err.message || err) };
      clearTimeout(timer);
      return resolve(results);
    }
    ws.on("open", () => {
      for (const e of events) ws.send(JSON.stringify(["EVENT", e]));
      if (events.length === 0) finish();
    });
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg[0] === "OK" && pending.has(msg[1])) {
        // a duplicate is as good as accepted
        const ok = msg[2] === true || /duplicate/i.test(String(msg[3] || ""));
        results[msg[1]] = { ok, message: msg[3] || "" };
        pending.delete(msg[1]);
        if (pending.size === 0) finish();
      }
    });
    ws.on("error", (err) => {
      for (const id of pending) results[id] = { ok: false, message: String(err.message || err) };
      pending.clear();
      finish();
    });
    ws.on("close", () => finish());
  });
}

/** All stored events by `author` from a relay (paged backwards by `until`). */
export function queryAuthor(url, author, { timeoutMs = 20_000 } = {}) {
  return new Promise((resolve) => {
    const out = new Map();
    const ws = new WebSocket(url);
    let until;
    const timer = setTimeout(() => done(), timeoutMs);
    const done = () => {
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      resolve([...out.values()]);
    };
    let got = 0;
    const req = () => {
      got = 0;
      const filter = { authors: [author], limit: 500 };
      if (until !== undefined) filter.until = until;
      ws.send(JSON.stringify(["REQ", "all", filter]));
    };
    ws.on("open", req);
    ws.on("error", done);
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg[0] === "EVENT" && msg[2] && !out.has(msg[2].id)) {
        out.set(msg[2].id, msg[2]);
        got++;
        until = Math.min(until ?? Infinity, msg[2].created_at - 1);
      } else if (msg[0] === "EOSE") {
        ws.send(JSON.stringify(["CLOSE", "all"]));
        if (got >= 500) req();
        else done();
      }
    });
  });
}

export class Publisher {
  constructor(env, outboxFile, log = console) {
    this.env = env;
    this.outboxFile = outboxFile;
    this.log = log;
    this.agent = env.torSocks ? new SocksProxyAgent(`socks5h://${env.torSocks}`) : null;
  }

  pendingFor(item) {
    return this.env.mirrorRelays.filter((r) => !item.done.includes(r));
  }

  enqueue(events) {
    if (!this.env.mirrorEnabled || !this.env.mirrorRelays.length) return;
    const outbox = readJson(this.outboxFile, []);
    const have = new Set(outbox.map((i) => i.event.id));
    for (const e of events) if (!have.has(e.id)) outbox.push({ event: e, done: [], tries: 0 });
    writeJson(this.outboxFile, outbox);
  }

  /** Store on the local relay (required) and queue for the mirrors. */
  async publish(events) {
    const res = await sendEvents(this.env.internalRelay, events, { timeoutMs: 15_000 });
    const failed = events.filter((e) => !res[e.id]?.ok);
    if (failed.length) {
      throw new Error(`local relay rejected ${failed.length} event(s): ${res[failed[0].id]?.message}`);
    }
    this.enqueue(events);
  }

  /** Queue every event you have ever published (used when the mirror list changes). */
  async requeueAll() {
    const events = await queryAuthor(this.env.internalRelay, this.env.pubkey);
    this.enqueue(events.sort((a, b) => a.created_at - b.created_at));
    return events.length;
  }

  /** Retry everything waiting for the mirrors. Returns how many are left. */
  async flushMirrors() {
    let outbox = readJson(this.outboxFile, []).map((i) => ({ ...i, done: i.done ?? [] }));
    if (!outbox.length) return 0;
    if (!this.env.mirrorEnabled || !this.env.mirrorRelays.length) return 0;
    if (!this.agent) {
      this.log.warn("mirror: waiting for the Tor proxy (no direct connections are made)");
      return outbox.length;
    }
    for (const relay of this.env.mirrorRelays) {
      const items = outbox.filter((i) => !i.done.includes(relay));
      // batches, so one big backlog doesn't time out
      for (let i = 0; i < items.length; i += 50) {
        const batch = items.slice(i, i + 50);
        const res = await sendEvents(relay, batch.map((b) => b.event), { agent: this.agent, timeoutMs: 90_000 });
        let ok = 0;
        for (const item of batch) {
          const r = res[item.event.id];
          if (r?.ok) {
            item.done.push(relay);
            ok++;
          } else if (r && /^(blocked|invalid|restricted|pow)/i.test(r.message)) {
            // a permanent refusal: don't keep retrying this relay for this event
            this.log.warn(`mirror: ${relay} refused ${item.event.id.slice(0, 8)}: ${r.message}`);
            item.done.push(relay);
          }
        }
        this.log.info(`mirror: ${relay} accepted ${ok}/${batch.length}`);
        if (ok === 0) break; // relay unreachable right now; try again next cycle
      }
    }
    for (const item of outbox) item.tries++;
    // give up on an event after ~a week of 10-minute retries
    outbox = outbox.filter((i) => this.pendingFor(i).length > 0 && i.tries < 1000);
    writeJson(this.outboxFile, outbox);
    return outbox.length;
  }
}
